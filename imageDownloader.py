import streamlit as st
import pandas as pd
import io
import os
import re
import requests
import zipfile
from PIL import Image, ImageOps

# Register HEIC/HEIF decoders if available
try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError:
    pass

# Sanitize string to create a valid, safe Windows/OS filename
def sanitize_filename(name: str) -> str:
    trimmed = str(name).strip().rstrip(". ")
    clean = re.sub(r'[<>:"/\\|?*]', '_', trimmed)
    return clean or "untitled"

# Download image URL and return image bytes
def download_image_bytes(url: str, timeout: int = 25) -> bytes | None:
    try:
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        }
        res = requests.get(url, headers=headers, timeout=timeout)
        if res.status_code == 200 and res.content:
            return res.content
    except Exception as e:
        print(f"Error downloading {url}: {e}")
    return None

# Convert raw image bytes to PNG format bytes
def convert_to_png_bytes(raw_bytes: bytes) -> bytes | None:
    try:
        with Image.open(io.BytesIO(raw_bytes)) as orig_img:
            img = ImageOps.exif_transpose(orig_img)
            try:
                img.seek(0)
            except Exception:
                pass
            if img.mode == "CMYK":
                img = img.convert("RGB")
            png_io = io.BytesIO()
            if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                png_img = img.convert("RGBA")
            else:
                png_img = img.convert("RGB")
            png_img.save(png_io, format="PNG", optimize=True)
            return png_io.getvalue()
    except Exception as e:
        print(f"Error converting image to PNG: {e}")
        return None

# Detect Itemname and Photo1 columns automatically
def auto_detect_columns(columns: list[str]) -> tuple[str | None, str | None]:
    name_col = None
    photo_col = None
    
    normalized = [str(col).strip().lower() for col in columns]
    
    for col, norm in zip(columns, normalized):
        clean = re.sub(r'[*()_\s]', '', norm)
        if clean in {"itemname", "item", "dishname", "productname", "name", "title"}:
            if name_col is None:
                name_col = col
        if clean in {"photo1", "photo", "url", "image", "imageurl", "photourl"}:
            if photo_col is None:
                photo_col = col

    return name_col, photo_col

def image_downloader_page():
    st.title("Image Downloader")
    st.markdown(
        """
        Upload your raw CSV file containing **Itemname** and **Photo1** (Image URL) columns. 
        This tool will download all photos, convert them to `.png` format, store them in a **`dwnldImg`** folder, 
        and generate a **`urlToImg.csv`** file packaged inside a downloadable **ZIP archive**.
        """
    )
    
    uploaded_file = st.file_uploader(
        "Upload Raw CSV or Excel File",
        type=["csv", "xlsx", "xls"],
        help="Make sure your file has 'Itemname' and 'Photo1' (URL) columns."
    )
    
    if uploaded_file is not None:
        try:
            filename = uploaded_file.name.lower()
            if filename.endswith(".csv"):
                # Try reading with utf-8-sig / utf-8, fallback to latin-1
                try:
                    df = pd.read_csv(uploaded_file, encoding="utf-8-sig")
                except UnicodeDecodeError:
                    uploaded_file.seek(0)
                    try:
                        df = pd.read_csv(uploaded_file, encoding="utf-8")
                    except UnicodeDecodeError:
                        uploaded_file.seek(0)
                        df = pd.read_csv(uploaded_file, encoding="latin-1")
            else:
                df = pd.read_excel(uploaded_file)
                
            st.success(f"Successfully loaded `{uploaded_file.name}` ({len(df)} rows)")
            
        except Exception as e:
            st.error(f"Failed to read file: {e}")
            return

        st.subheader("Column Mapping & Settings")
        cols = list(df.columns)
        
        detected_name_col, detected_photo_col = auto_detect_columns(cols)
        
        c1, c2 = st.columns(2)
        with c1:
            name_index = cols.index(detected_name_col) if detected_name_col in cols else 0
            selected_name_col = st.selectbox(
                "Select Itemname Column:",
                options=cols,
                index=name_index,
                help="Column containing the name of each item."
            )
        with c2:
            photo_index = cols.index(detected_photo_col) if detected_photo_col in cols else (1 if len(cols) > 1 else 0)
            selected_photo_col = st.selectbox(
                "Select Photo1 / URL Column:",
                options=cols,
                index=photo_index,
                help="Column containing the photo URL for each item."
            )

        # Toggle to ignore Row 2 (Grab Guide Row)
        skip_grab_guide = st.checkbox(
            "Ignore Row 2 (Grab's Guide Row)", 
            value=True,
            help="Raw Grab CSV templates contain instructions in Row 2. Checking this skips Row 2 during processing."
        )

        st.markdown("---")
        
        if st.button("Start Image Download", type="primary", use_container_width=True):
            output_rows = []
            seen_filenames: dict[str, int] = {}
            
            total_rows = len(df)
            downloaded_count = 0
            failed_count = 0
            skipped_count = 0
            
            progress_bar = st.progress(0)
            status_text = st.empty()
            
            # In-memory zip buffer
            zip_buffer = io.BytesIO()
            
            with zipfile.ZipFile(zip_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
                for idx, row in df.iterrows():
                    progress_val = (idx + 1) / total_rows
                    progress_bar.progress(progress_val)
                    
                    # Ignore Row 2 (CSV Row 2 is DataFrame index 0) if enabled
                    if skip_grab_guide and idx == 0:
                        skipped_count += 1
                        status_text.text("Skipped Row 2 (Grab Guide Row)")
                        continue

                    item_name_raw = str(row.get(selected_name_col, "")).strip()
                    photo_url_raw = str(row.get(selected_photo_col, "")).strip()
                    
                    if not item_name_raw or item_name_raw.lower() in {"nan", "none"}:
                        skipped_count += 1
                        continue
                        
                    if not photo_url_raw or photo_url_raw.lower() in {"nan", "none", ""}:
                        skipped_count += 1
                        output_rows.append({
                            "Itemname": item_name_raw,
                            "URL": photo_url_raw,
                            "Filename": "NO_URL"
                        })
                        continue

                    # Construct exact filename Itemname.png with unique collision handling
                    base_filename = sanitize_filename(item_name_raw)
                    if base_filename in seen_filenames:
                        seen_filenames[base_filename] += 1
                        unique_filename = f"{base_filename}_{seen_filenames[base_filename]}.png"
                    else:
                        seen_filenames[base_filename] = 0
                        unique_filename = f"{base_filename}.png"

                    status_text.text(f"Downloading [{idx+1}/{total_rows}]: {item_name_raw}")
                    
                    # Download image
                    raw_img = download_image_bytes(photo_url_raw)
                    if raw_img:
                        png_img = convert_to_png_bytes(raw_img)
                        if png_img:
                            # Save image to dwnldImg/ inside the zip archive
                            zip_path = f"dwnldImg/{unique_filename}"
                            zf.writestr(zip_path, png_img)
                            
                            downloaded_count += 1
                            output_rows.append({
                                "Itemname": item_name_raw,
                                "URL": photo_url_raw,
                                "Filename": unique_filename
                            })
                        else:
                            failed_count += 1
                            output_rows.append({
                                "Itemname": item_name_raw,
                                "URL": photo_url_raw,
                                "Filename": "FAILED_CONVERSION"
                            })
                    else:
                        failed_count += 1
                        output_rows.append({
                            "Itemname": item_name_raw,
                            "URL": photo_url_raw,
                            "Filename": "FAILED_DOWNLOAD"
                        })

                # Create output dataframe for urlToImg.csv
                out_df = pd.DataFrame(output_rows, columns=["Itemname", "URL", "Filename"])
                
                # Write urlToImg.csv into the zip root
                csv_buffer = io.StringIO()
                out_df.to_csv(csv_buffer, index=False)
                zf.writestr("urlToImg.csv", csv_buffer.getvalue().encode("utf-8"))

            status_text.text("Processing complete!")
            progress_bar.progress(1.0)
            
            zip_buffer.seek(0)
            
            st.success("All images downloaded and zip package created successfully!")
            
            # Display summary metrics
            m1, m2, m3 = st.columns(3)
            m1.metric("Downloaded Successfully", downloaded_count)
            m2.metric("Failed Downloads", failed_count)
            m3.metric("Skipped / Guide Rows", skipped_count)
            
            st.markdown("### Download Output ZIP Archive")
            st.download_button(
                label="Download ZIP Archive (Contains urlToImg.csv & dwnldImg/)",
                data=zip_buffer.getvalue(),
                file_name="ImageDownloader_Output.zip",
                mime="application/zip",
                use_container_width=True,
                type="primary"
            )

            st.markdown("### Summary CSV Preview (`urlToImg.csv`)")
            st.dataframe(out_df, use_container_width=True)

if __name__ == "__main__":
    image_downloader_page()
