import streamlit as st
import pandas as pd
import io
import os
import zipfile
from PIL import Image, ImageOps

# Register HEIC/HEIF decoders if available
try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError:
    pass

# Comprehensive list of supported image extensions
SUPPORTED_IMAGE_EXTENSIONS = [
    "png", "jpg", "jpeg", "jfif", "pjpeg", "pjp", 
    "webp", "bmp", "dib", "tiff", "tif", "gif", 
    "heic", "heif", "avif", "ico", "cur", "eps", 
    "psd", "tga", "dds", "pcx", "icns", "ppm", 
    "pgm", "pbm", "pnm", "qoi"
]

def convert_and_compress_image(img_bytes: bytes, filename: str, target_format: str, max_bytes: int) -> tuple[bytes, str, int, tuple[int, int]]:
    """
    Converts image bytes to target_format (PNG, JPEG, WEBP, BMP, TIFF) 
    and compresses/scales down if size exceeds max_bytes.
    Handles any input format (JFIF, HEIC, AVIF, GIF, PNG, JPEG, etc.),
    auto-orients via EXIF, and normalizes color modes (CMYK, RGBA, Palette).
    """
    target_format = target_format.upper()
    format_ext_map = {
        "PNG": ".png",
        "JPEG": ".jpg",
        "WEBP": ".webp",
        "BMP": ".bmp",
        "TIFF": ".tiff"
    }
    ext = format_ext_map.get(target_format, ".jpg")
    pil_format = "JPEG" if target_format in ("JPEG", "JPG") else target_format

    try:
        with Image.open(io.BytesIO(img_bytes)) as orig_img:
            # Auto-orient using EXIF orientation metadata
            img = ImageOps.exif_transpose(orig_img)

            # Seek to first frame for multi-frame images (GIF, multi-page TIFF, etc.)
            try:
                img.seek(0)
            except Exception:
                pass

            # Handle color modes and transparency based on target format
            if target_format in ("JPEG", "JPG", "BMP"):
                # Opaque formats: blend alpha channels over a clean white background
                if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                    background = Image.new("RGB", img.size, (255, 255, 255))
                    img_rgba = img.convert("RGBA")
                    background.paste(img_rgba, mask=img_rgba.split()[3])
                    work_img = background
                elif img.mode == "CMYK":
                    work_img = img.convert("RGB")
                elif img.mode not in ("RGB", "L"):
                    work_img = img.convert("RGB")
                else:
                    work_img = img.copy()
            else:
                # Transparent-capable formats (PNG, WEBP, TIFF)
                if img.mode == "CMYK":
                    work_img = img.convert("RGB")
                elif img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                    work_img = img.convert("RGBA")
                elif img.mode not in ("RGB", "RGBA", "L", "LA"):
                    work_img = img.convert("RGB")
                else:
                    work_img = img.copy()

            curr_img = work_img.copy()

            # Compression & Scaling logic
            if target_format in ("JPEG", "JPG", "WEBP"):
                quality = 95
                out_buffer = io.BytesIO()
                curr_img.save(out_buffer, format=pil_format, quality=quality, optimize=True)
                
                # First pass: reduce quality
                while len(out_buffer.getvalue()) > max_bytes and quality > 15:
                    quality -= 5
                    out_buffer = io.BytesIO()
                    curr_img.save(out_buffer, format=pil_format, quality=quality, optimize=True)

                # Second pass: scale down image dimensions if quality reduction wasn't enough
                scale = 0.9
                while len(out_buffer.getvalue()) > max_bytes and curr_img.width > 100 and curr_img.height > 100:
                    new_w = max(int(curr_img.width * scale), 100)
                    new_h = max(int(curr_img.height * scale), 100)
                    curr_img = curr_img.resize((new_w, new_h), Image.Resampling.LANCZOS)
                    out_buffer = io.BytesIO()
                    curr_img.save(out_buffer, format=pil_format, quality=quality, optimize=True)

                return out_buffer.getvalue(), ext, len(out_buffer.getvalue()), curr_img.size

            else:
                # PNG, BMP, TIFF
                out_buffer = io.BytesIO()
                save_kwargs = {"optimize": True} if target_format == "PNG" else {}
                curr_img.save(out_buffer, format=pil_format, **save_kwargs)

                # Scale down image dimensions iteratively to fit max_bytes
                scale = 0.9
                while len(out_buffer.getvalue()) > max_bytes and curr_img.width > 100 and curr_img.height > 100:
                    new_w = max(int(curr_img.width * scale), 100)
                    new_h = max(int(curr_img.height * scale), 100)
                    curr_img = curr_img.resize((new_w, new_h), Image.Resampling.LANCZOS)
                    out_buffer = io.BytesIO()
                    curr_img.save(out_buffer, format=pil_format, **save_kwargs)

                return out_buffer.getvalue(), ext, len(out_buffer.getvalue()), curr_img.size

    except Exception as e:
        raise RuntimeError(f"Error processing image '{filename}': {e}") from e

def image_converter_page():
    st.title("Image Converter")
    st.markdown(
        """
        Upload your images to batch convert them to **PNG**, **JPEG**, **WEBP**, **BMP**, or **TIFF** formats. 
        Supports **all image formats** including **JFIF**, **JPEG**, **PNG**, **WEBP**, **HEIC** (iPhone), **AVIF**, **BMP**, **TIFF**, **GIF**, **ICO**, and more!
        """
    )

    uploaded_files = st.file_uploader(
        "Upload Images (Any format supported: JFIF, JPG, PNG, WEBP, HEIC, AVIF, TIFF, BMP, GIF, etc.)",
        type=SUPPORTED_IMAGE_EXTENSIONS,
        accept_multiple_files=True,
        help="Select or drag-and-drop one or multiple images of any format."
    )

    st.subheader("Conversion Settings")
    c1, c2 = st.columns(2)

    with c1:
        target_format = st.selectbox(
            "Target Output Format:",
            options=["PNG", "JPEG", "WEBP", "BMP", "TIFF"],
            index=0,
            help="Choose the desired format for all output images."
        )

    with c2:
        max_mb = st.number_input(
            "Maximum Size per Image (MB):",
            min_value=0.1,
            max_value=50.0,
            value=2.0,
            step=0.1,
            help="Images exceeding this file size will be automatically compressed & scaled down."
        )

    max_bytes = int(max_mb * 1024 * 1024)

    # Detect if uploaded files changed to reset previous session results
    current_files_signature = [f"{f.name}_{f.size}" for f in uploaded_files] if uploaded_files else []
    if "img_conv_files_sig" not in st.session_state or st.session_state["img_conv_files_sig"] != current_files_signature:
        st.session_state["img_conv_files_sig"] = current_files_signature
        st.session_state.pop("img_conv_results", None)
        st.session_state.pop("img_conv_zip_data", None)

    if uploaded_files:
        st.markdown("---")
        btn_col1, btn_col2 = st.columns([4, 1])
        with btn_col1:
            start_btn = st.button("Start Image Conversion", type="primary", use_container_width=True)
        with btn_col2:
            if "img_conv_results" in st.session_state:
                if st.button("Clear Results", use_container_width=True):
                    st.session_state.pop("img_conv_results", None)
                    st.session_state.pop("img_conv_zip_data", None)
                    st.rerun()

        if start_btn:
            total_files = len(uploaded_files)
            progress_bar = st.progress(0)
            status_text = st.empty()

            converted_results = []
            zip_buffer = io.BytesIO()

            with zipfile.ZipFile(zip_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
                for idx, file in enumerate(uploaded_files):
                    status_text.text(f"Converting [{idx+1}/{total_files}]: {file.name}")
                    progress_bar.progress((idx + 1) / total_files)

                    file.seek(0)
                    raw_bytes = file.read()
                    orig_size_mb = len(raw_bytes) / (1024 * 1024)
                    base_name = os.path.splitext(file.name)[0]

                    try:
                        conv_bytes, ext, final_size_bytes, final_dims = convert_and_compress_image(
                            raw_bytes, file.name, target_format, max_bytes
                        )
                        output_filename = f"{base_name}{ext}"
                        final_size_mb = final_size_bytes / (1024 * 1024)

                        # Write to zip archive
                        zf.writestr(output_filename, conv_bytes)

                        converted_results.append({
                            "Original Name": file.name,
                            "Converted Name": output_filename,
                            "Original Size (MB)": f"{orig_size_mb:.2f} MB",
                            "Final Size (MB)": f"{final_size_mb:.2f} MB",
                            "Final Dimensions": f"{final_dims[0]}x{final_dims[1]} px",
                            "bytes": conv_bytes,
                            "ext": ext
                        })

                    except Exception as err:
                        st.error(f"Failed to convert `{file.name}`: {err}")

            status_text.text("Conversion complete!")
            progress_bar.progress(1.0)
            
            # Save into session state for persistent rendering across single-download clicks
            st.session_state["img_conv_results"] = converted_results
            st.session_state["img_conv_zip_data"] = zip_buffer.getvalue()
            st.session_state["img_conv_target_format"] = target_format
            st.session_state["img_conv_total_files"] = total_files
            st.session_state["img_conv_max_mb"] = max_mb
            st.rerun()

    # Persistently display converted results from session state (survives individual download clicks)
    if "img_conv_results" in st.session_state and st.session_state["img_conv_results"]:
        results = st.session_state["img_conv_results"]
        zip_data = st.session_state.get("img_conv_zip_data", b"")
        saved_format = st.session_state.get("img_conv_target_format", target_format)
        saved_total = st.session_state.get("img_conv_total_files", len(results))
        saved_max_mb = st.session_state.get("img_conv_max_mb", max_mb)

        st.success(f"Successfully converted {len(results)} of {saved_total} images!")

        # Summary Metrics
        m1, m2, m3, m4 = st.columns(4)
        m1.metric("Total Input Images", saved_total)
        m2.metric("Converted Images", len(results))
        m3.metric("Output Format", saved_format)
        m4.metric("Max MB Limit", f"{saved_max_mb:.1f} MB")

        st.markdown("### Download Converted Package")
        st.download_button(
            label=f"Download All Images as ZIP ({saved_format})",
            data=zip_data,
            file_name=f"Converted_Images_{saved_format}.zip",
            mime="application/zip",
            use_container_width=True,
            type="primary",
            key="btn_download_all_zip"
        )

        st.markdown("### Converted Files Summary")
        summary_df = pd.DataFrame([
            {
                "Original File": r["Original Name"],
                "Converted File": r["Converted Name"],
                "Original Size": r["Original Size (MB)"],
                "Final Size": r["Final Size (MB)"],
                "Dimensions": r["Final Dimensions"]
            }
            for r in results
        ])
        st.dataframe(summary_df, use_container_width=True)

        with st.expander("Individual Image Download & Previews", expanded=True):
            for res in results:
                c_left, c_right = st.columns([1, 3])
                with c_left:
                    # Show preview if supported format by streamlit
                    try:
                        st.image(res["bytes"], caption=res["Converted Name"], use_container_width=True)
                    except Exception:
                        st.caption(res["Converted Name"])
                with c_right:
                    st.write(f"**{res['Converted Name']}**")
                    st.write(f"Dimensions: `{res['Final Dimensions']}` | Size: `{res['Final Size (MB)']}`")
                    st.download_button(
                        label=f"Download {res['Converted Name']}",
                        data=res["bytes"],
                        file_name=res["Converted Name"],
                        mime=f"image/{saved_format.lower()}",
                        key=f"dl_single_{res['Converted Name']}"
                    )
                st.markdown("---")

if __name__ == "__main__":
    image_converter_page()

