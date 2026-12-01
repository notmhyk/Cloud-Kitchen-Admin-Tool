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

def parse_color(color_name: str) -> tuple:
    """Returns RGBA/RGB color tuple based on color option string."""
    color_map = {
        "White": (255, 255, 255, 255),
        "Black": (0, 0, 0, 255),
        "Transparent": (255, 255, 255, 0),
        "Light Gray": (240, 240, 240, 255),
        "Dark Gray": (50, 50, 50, 255),
    }
    return color_map.get(color_name, (255, 255, 255, 255))

def resize_image_to_pixels(
    img_bytes: bytes,
    filename: str,
    target_w: int = 540,
    target_h: int = 540,
    fit_mode: str = "Pad to Canvas (540x540)",
    pad_color_name: str = "White",
    target_format: str = "PNG",
    max_bytes: int = 10 * 1024 * 1024
) -> tuple[bytes, str, int, tuple[int, int]]:
    """
    Resizes image bytes to target dimensions (default 540x540 px) with specified fit_mode.
    Handles any input format (JFIF, HEIC, AVIF, GIF, etc.), auto-orients via EXIF, and normalizes modes.
    Returns: (output_bytes, file_extension, output_byte_length, (final_width, final_height))
    """
    target_format = target_format.upper()
    format_ext_map = {
        "PNG": ".png",
        "JPEG": ".jpg",
        "WEBP": ".webp",
        "BMP": ".bmp",
        "TIFF": ".tiff"
    }
    ext = format_ext_map.get(target_format, ".png")
    pil_format = "JPEG" if target_format in ("JPEG", "JPG") else target_format

    try:
        with Image.open(io.BytesIO(img_bytes)) as orig_img:
            # Correct orientation from EXIF tags if present
            img = ImageOps.exif_transpose(orig_img)

            # Seek to first frame for multi-frame images (GIF, animated WEBP, etc.)
            try:
                img.seek(0)
            except Exception:
                pass
            
            # Normalize CMYK
            if img.mode == "CMYK":
                img = img.convert("RGB")
            
            orig_w, orig_h = img.size

            if fit_mode.startswith("Pad to Canvas"):
                # Preserves aspect ratio, fits inside target_w x target_h, pads remaining space
                img.thumbnail((target_w, target_h), Image.Resampling.LANCZOS)
                new_w, new_h = img.size

                bg_color = parse_color(pad_color_name)

                # Create canvas
                if target_format in ("JPEG", "JPG", "BMP") or bg_color[3] == 255:
                    # Opaque canvas
                    canvas = Image.new("RGB", (target_w, target_h), bg_color[:3])
                    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                        img_rgba = img.convert("RGBA")
                        paste_x = (target_w - new_w) // 2
                        paste_y = (target_h - new_h) // 2
                        canvas.paste(img_rgba, (paste_x, paste_y), mask=img_rgba.split()[3])
                    else:
                        img_rgb = img.convert("RGB")
                        paste_x = (target_w - new_w) // 2
                        paste_y = (target_h - new_h) // 2
                        canvas.paste(img_rgb, (paste_x, paste_y))
                else:
                    # Transparent canvas (PNG/WEBP/TIFF)
                    canvas = Image.new("RGBA", (target_w, target_h), bg_color)
                    img_rgba = img.convert("RGBA")
                    paste_x = (target_w - new_w) // 2
                    paste_y = (target_h - new_h) // 2
                    canvas.paste(img_rgba, (paste_x, paste_y), mask=img_rgba.split()[3])

                final_img = canvas

            elif fit_mode.startswith("Center Crop"):
                # Center crop to target aspect ratio, then resize
                target_ratio = target_w / target_h
                orig_ratio = orig_w / orig_h

                if orig_ratio > target_ratio:
                    # Image is wider: crop sides
                    crop_w = int(orig_h * target_ratio)
                    crop_h = orig_h
                    left = (orig_w - crop_w) // 2
                    top = 0
                    right = left + crop_w
                    bottom = crop_h
                else:
                    # Image is taller: crop top/bottom
                    crop_w = orig_w
                    crop_h = int(orig_w / target_ratio)
                    left = 0
                    top = (orig_h - crop_h) // 2
                    right = crop_w
                    bottom = top + crop_h

                cropped = img.crop((left, top, right, bottom))
                final_img = cropped.resize((target_w, target_h), Image.Resampling.LANCZOS)

            elif fit_mode.startswith("Stretch"):
                # Direct resize (may distort aspect ratio)
                final_img = img.resize((target_w, target_h), Image.Resampling.LANCZOS)

            elif fit_mode.startswith("Proportional"):
                # Resize proportional so longest side is max target_w/target_h (no padding)
                img.thumbnail((target_w, target_h), Image.Resampling.LANCZOS)
                final_img = img

            else:
                final_img = img.resize((target_w, target_h), Image.Resampling.LANCZOS)

            # Ensure proper mode before saving
            if target_format in ("JPEG", "JPG", "BMP"):
                if final_img.mode in ("RGBA", "LA") or (final_img.mode == "P" and "transparency" in final_img.info):
                    background = Image.new("RGB", final_img.size, (255, 255, 255))
                    img_rgba = final_img.convert("RGBA")
                    background.paste(img_rgba, mask=img_rgba.split()[3])
                    save_img = background
                elif final_img.mode not in ("RGB", "L"):
                    save_img = final_img.convert("RGB")
                else:
                    save_img = final_img
            else:
                # PNG, WEBP, TIFF
                if final_img.mode not in ("RGB", "RGBA", "L", "LA"):
                    save_img = final_img.convert("RGBA" if "transparency" in final_img.info else "RGB")
                else:
                    save_img = final_img

            out_buffer = io.BytesIO()
            quality = 95
            
            if target_format in ("JPEG", "JPG", "WEBP"):
                save_img.save(out_buffer, format=pil_format, quality=quality, optimize=True)
                while len(out_buffer.getvalue()) > max_bytes and quality > 20:
                    quality -= 5
                    out_buffer = io.BytesIO()
                    save_img.save(out_buffer, format=pil_format, quality=quality, optimize=True)
            else:
                save_kwargs = {"optimize": True} if target_format == "PNG" else {}
                save_img.save(out_buffer, format=pil_format, **save_kwargs)

            output_data = out_buffer.getvalue()
            return output_data, ext, len(output_data), save_img.size

    except Exception as e:
        raise RuntimeError(f"Error processing image '{filename}': {e}") from e

def image_pixel_converter_page():
    st.title("Image Converter (540x540 Pixels)")
    st.markdown(
        """
        Convert and resize your images to exact pixel dimensions (default **540 x 540 pixels**). 
        Supports **all image formats** including **JFIF**, **JPEG**, **PNG**, **WEBP**, **HEIC** (iPhone), **AVIF**, **BMP**, **TIFF**, **GIF**, and more!
        """
    )

    uploaded_files = st.file_uploader(
        "Upload Images to Resize (Any format: JFIF, JPG, PNG, WEBP, HEIC, AVIF, TIFF, BMP, GIF, etc.)",
        type=SUPPORTED_IMAGE_EXTENSIONS,
        accept_multiple_files=True,
        help="Select or drag-and-drop one or multiple images to convert to 540x540 pixels."
    )

    st.subheader("Dimension & Resizing Settings")
    c1, c2, c3 = st.columns(3)

    with c1:
        target_w = st.number_input(
            "Target Width (px):",
            min_value=10,
            max_value=4096,
            value=540,
            step=10,
            help="Desired output width in pixels."
        )

    with c2:
        target_h = st.number_input(
            "Target Height (px):",
            min_value=10,
            max_value=4096,
            value=540,
            step=10,
            help="Desired output height in pixels."
        )

    with c3:
        fit_mode = st.selectbox(
            "Resizing Mode:",
            options=[
                f"Pad to Canvas ({target_w}x{target_h})",
                f"Center Crop ({target_w}x{target_h})",
                f"Stretch Fit ({target_w}x{target_h})",
                f"Proportional Scale (Max {target_w}x{target_h})"
            ],
            index=0,
            help="Choose how the original image is fitted into the target dimensions."
        )

    c4, c5, c6 = st.columns(3)

    with c4:
        pad_color_name = st.selectbox(
            "Canvas Padding Color (for Pad mode):",
            options=["White", "Black", "Transparent", "Light Gray", "Dark Gray"],
            index=0,
            disabled=not fit_mode.startswith("Pad to Canvas"),
            help="Background color used when padding images to exact canvas dimensions."
        )

    with c5:
        target_format = st.selectbox(
            "Output Image Format:",
            options=["PNG", "JPEG", "WEBP", "BMP", "TIFF"],
            index=0,
            help="Choose output image file format."
        )

    with c6:
        max_mb = st.number_input(
            "Max Size per Image (MB):",
            min_value=0.1,
            max_value=50.0,
            value=5.0,
            step=0.5,
            help="Maximum allowed file size per output image."
        )

    max_bytes = int(max_mb * 1024 * 1024)

    # Detect if uploaded files changed to reset previous session results
    current_files_signature = [f"{f.name}_{f.size}" for f in uploaded_files] if uploaded_files else []
    if "img_px_conv_files_sig" not in st.session_state or st.session_state["img_px_conv_files_sig"] != current_files_signature:
        st.session_state["img_px_conv_files_sig"] = current_files_signature
        st.session_state.pop("img_px_conv_results", None)
        st.session_state.pop("img_px_conv_zip_data", None)

    if uploaded_files:
        st.markdown("---")
        btn_col1, btn_col2 = st.columns([4, 1])
        with btn_col1:
            start_btn = st.button("Start 540x540 Pixel Conversion", type="primary", use_container_width=True)
        with btn_col2:
            if "img_px_conv_results" in st.session_state:
                if st.button("Clear Results", use_container_width=True, key="btn_clear_px_results"):
                    st.session_state.pop("img_px_conv_results", None)
                    st.session_state.pop("img_px_conv_zip_data", None)
                    st.rerun()

        if start_btn:
            total_files = len(uploaded_files)
            progress_bar = st.progress(0)
            status_text = st.empty()

            converted_results = []
            zip_buffer = io.BytesIO()

            with zipfile.ZipFile(zip_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
                for idx, file in enumerate(uploaded_files):
                    status_text.text(f"Processing [{idx+1}/{total_files}]: {file.name}")
                    progress_bar.progress((idx + 1) / total_files)

                    file.seek(0)
                    raw_bytes = file.read()
                    orig_size_mb = len(raw_bytes) / (1024 * 1024)
                    base_name = os.path.splitext(file.name)[0]

                    try:
                        # Get original dimensions for summary comparison
                        with Image.open(io.BytesIO(raw_bytes)) as temp_img:
                            orig_dims = f"{temp_img.width}x{temp_img.height} px"

                        conv_bytes, ext, final_size_bytes, final_dims = resize_image_to_pixels(
                            img_bytes=raw_bytes,
                            filename=file.name,
                            target_w=int(target_w),
                            target_h=int(target_h),
                            fit_mode=fit_mode,
                            pad_color_name=pad_color_name,
                            target_format=target_format,
                            max_bytes=max_bytes
                        )
                        output_filename = f"{base_name}_{target_w}x{target_h}{ext}"
                        final_size_mb = final_size_bytes / (1024 * 1024)

                        # Save into zip
                        zf.writestr(output_filename, conv_bytes)

                        converted_results.append({
                            "Original Name": file.name,
                            "Converted Name": output_filename,
                            "Original Dims": orig_dims,
                            "Converted Dims": f"{final_dims[0]}x{final_dims[1]} px",
                            "Original Size": f"{orig_size_mb:.2f} MB",
                            "Final Size": f"{final_size_mb:.2f} MB",
                            "bytes": conv_bytes,
                            "ext": ext
                        })

                    except Exception as err:
                        st.error(f"Failed to process `{file.name}`: {err}")

            status_text.text("Pixel conversion complete!")
            progress_bar.progress(1.0)
            
            # Save into session state for persistent rendering across single-download clicks
            st.session_state["img_px_conv_results"] = converted_results
            st.session_state["img_px_conv_zip_data"] = zip_buffer.getvalue()
            st.session_state["img_px_conv_target_w"] = target_w
            st.session_state["img_px_conv_target_h"] = target_h
            st.session_state["img_px_conv_fit_mode"] = fit_mode
            st.session_state["img_px_conv_target_format"] = target_format
            st.session_state["img_px_conv_total_files"] = total_files
            st.rerun()

    # Persistently display converted results from session state (survives individual download clicks)
    if "img_px_conv_results" in st.session_state and st.session_state["img_px_conv_results"]:
        results = st.session_state["img_px_conv_results"]
        zip_data = st.session_state.get("img_px_conv_zip_data", b"")
        saved_w = st.session_state.get("img_px_conv_target_w", target_w)
        saved_h = st.session_state.get("img_px_conv_target_h", target_h)
        saved_mode = st.session_state.get("img_px_conv_fit_mode", fit_mode)
        saved_format = st.session_state.get("img_px_conv_target_format", target_format)
        saved_total = st.session_state.get("img_px_conv_total_files", len(results))

        st.success(f"Successfully converted {len(results)} of {saved_total} images to {saved_w}x{saved_h} pixels!")

        # Summary Metrics
        m1, m2, m3, m4 = st.columns(4)
        m1.metric("Total Images", saved_total)
        m2.metric("Target Resolution", f"{saved_w} x {saved_h} px")
        m3.metric("Resizing Mode", saved_mode.split(" (")[0])
        m4.metric("Output Format", saved_format)

        st.markdown("### Download Converted ZIP Package")
        st.download_button(
            label=f"Download All Resized Images ({saved_w}x{saved_h} px ZIP)",
            data=zip_data,
            file_name=f"Resized_Images_{saved_w}x{saved_h}_{saved_format}.zip",
            mime="application/zip",
            use_container_width=True,
            type="primary",
            key="btn_download_all_px_zip"
        )

        st.markdown("### Converted Files Summary Table")
        summary_df = pd.DataFrame([
            {
                "Original File": r["Original Name"],
                "Converted File": r["Converted Name"],
                "Original Dims": r["Original Dims"],
                "Converted Dims": r["Converted Dims"],
                "Original Size": r["Original Size"],
                "Final Size": r["Final Size"]
            }
            for r in results
        ])
        st.dataframe(summary_df, use_container_width=True)

        with st.expander("Individual Image Download & Previews", expanded=True):
            for res in results:
                c_left, c_right = st.columns([1, 3])
                with c_left:
                    try:
                        st.image(res["bytes"], caption=res["Converted Name"], use_container_width=True)
                    except Exception:
                        st.caption(res["Converted Name"])
                with c_right:
                    st.write(f"**{res['Converted Name']}**")
                    st.write(f"Dimensions: `{res['Original Dims']}` → `{res['Converted Dims']}`")
                    st.write(f"File Size: `{res['Final Size']}`")
                    st.download_button(
                        label=f"Download {res['Converted Name']}",
                        data=res["bytes"],
                        file_name=res["Converted Name"],
                        mime=f"image/{saved_format.lower()}",
                        key=f"dl_px_single_{res['Converted Name']}"
                    )
                st.markdown("---")

if __name__ == "__main__":
    image_pixel_converter_page()

