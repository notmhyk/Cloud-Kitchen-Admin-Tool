import streamlit as st
import pandas as pd
import csv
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

# Normalize string key for flexible header matching
def normalize_key(val):
    s = str(val).strip().lower()
    for char in ['*', '(', ')', 'optional', '_', ' ']:
        s = s.replace(char, '')
    return s

# Sanitize string to create valid Windows filename
def sanitize_filename(name):
    clean = re.sub(r'[<>:"/\\|?*]', '_', str(name)).strip().rstrip(". ")
    return clean or "untitled"

# Download image URL and save as PNG file
def download_and_save_image(url, output_path):
    try:
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        }
        res = requests.get(url, headers=headers, timeout=25)
        if res.status_code == 200:
            with Image.open(io.BytesIO(res.content)) as orig_img:
                img = ImageOps.exif_transpose(orig_img)
                try:
                    img.seek(0)
                except Exception:
                    pass
                if img.mode == "CMYK":
                    img = img.convert("RGB")
                if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                    png_img = img.convert("RGBA")
                else:
                    png_img = img.convert("RGB")
                os.makedirs(os.path.dirname(output_path), exist_ok=True)
                png_img.save(output_path, format="PNG", optimize=True)
                return True
    except Exception as e:
        print(f"Error downloading image {url}: {e}")
    return False

# Find best matching column from uploaded CSV for a template column
def find_best_matching_column(target_col, uploaded_cols):
    target_norm = normalize_key(target_col)
    
    # OptionGroup columns (OptionGroup1, OptionGroup2, etc.) must remain blank in data rows
    # while keeping Rows 1 & 2 intact.
    if 'optiongroup' in target_norm:
        return None

    # 1. Direct normalized match
    for col in uploaded_cols:
        if normalize_key(col) == target_norm:
            return col
            
    # 2. Known alias dictionary
    alias_map = {
        'categoryname': ['category', 'catname', 'categoryname', 'menucategory', 'category name'],
        'itemname': ['item', 'itemname', 'name', 'dishname', 'productname', 'item name'],
        'price': ['price', 'itemprice', 'amount', 'cost'],
        'availablestatus': ['status', 'availablestatus', 'availability', 'availabilitystatus', 'available'],
        'availabilityschedule': ['schedule', 'availabilityschedule', 'time', 'hours'],
        'description': ['description', 'desc', 'itemdescription', 'details'],
        'photo1': ['photo1', 'photo 1', 'image1', 'img1', 'url', 'image url', 'photo'],
        'photo2': ['photo2', 'photo 2', 'image2', 'img2'],
        'photo3': ['photo3', 'photo 3', 'image3', 'img3'],
        'photo4': ['photo4', 'photo 4', 'image4', 'img4'],
    }
    
    aliases = alias_map.get(target_norm, [])
    for col in uploaded_cols:
        col_norm = normalize_key(col)
        if col_norm in aliases:
            return col
            
    # 3. Partial substring match
    for col in uploaded_cols:
        col_norm = normalize_key(col)
        if target_norm in col_norm or col_norm in target_norm:
            return col
            
    return None

# Helper to create a zip file with contents directly at root level (no extra enclosing folder)
def create_newmenu_zip_bytes():
    newmenu_dir = "newmenu"
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for root, dirs, files in os.walk(newmenu_dir):
            for file in files:
                file_path = os.path.join(root, file)
                # Compute relative arcname from newmenu_dir so contents sit directly at zip root level
                arcname = os.path.relpath(file_path, newmenu_dir)
                zf.write(file_path, arcname=arcname)
    zip_buffer.seek(0)
    return zip_buffer.getvalue()

# Erase images and reset temp.csv to Rows 1 & 2 only
def cleanup_newmenu_folder():
    template_path = os.path.join("newmenu", "temp.csv")
    images_dir = os.path.join("newmenu", "images")
    
    # 1. Reset temp.csv to keep ONLY Row 1 & Row 2
    if os.path.exists(template_path):
        try:
            with open(template_path, 'r', encoding='utf-8-sig') as f:
                reader = list(csv.reader(f))
            if len(reader) >= 2:
                row1_and_2 = reader[:2]
                with open(template_path, 'w', encoding='utf-8-sig', newline='') as f_out:
                    writer = csv.writer(f_out, quoting=csv.QUOTE_MINIMAL)
                    writer.writerows(row1_and_2)
        except Exception as e:
            print(f"Error resetting temp.csv: {e}")
            
    # 2. Delete all image files inside newmenu/images/
    if os.path.exists(images_dir):
        for f in os.listdir(images_dir):
            f_path = os.path.join(images_dir, f)
            if os.path.isfile(f_path):
                try:
                    os.remove(f_path)
                except Exception as e:
                    print(f"Error deleting image {f_path}: {e}")

# Process existing menu CSV and combine with template temp.csv preserving Rows 1 & 2
def process_create_new_menu(uploaded_file):
    # ERASE PREVIOUS DATA AND IMAGES FIRST TO ENSURE FRESH START
    cleanup_newmenu_folder()
    
    # Clear previous session state entries
    for k in ["created_menu_zip", "created_menu_mapping", "created_menu_rows", "downloaded_count"]:
        if k in st.session_state:
            del st.session_state[k]

    template_path = os.path.join("newmenu", "temp.csv")
    if not os.path.exists(template_path):
        st.error("Template file `newmenu/temp.csv` not found in project directory!")
        return None, None, None, 0
        
    # Read temp.csv using csv.reader to preserve exact Row 1 (Headers) and Row 2 (Instructions)
    with open(template_path, 'r', encoding='utf-8-sig') as f:
        reader = list(csv.reader(f))
        
    if len(reader) < 2:
        st.error("Invalid template file in `newmenu/temp.csv`. Must have at least 2 rows!")
        return None, None, None, 0
        
    temp_headers = reader[0]       # Row 1: Column Names
    temp_instructions = reader[1]  # Row 2: Instruction Descriptions
    
    # Read uploaded existing menu CSV
    try:
        uploaded_df = pd.read_csv(uploaded_file)
    except Exception as e:
        st.error(f"Error reading uploaded CSV: {e}")
        return None, None, None, 0
        
    uploaded_cols = list(uploaded_df.columns)
    
    # Build column mapping dictionary
    column_mapping = {}
    mapping_info = []
    
    for t_col in temp_headers:
        matched_col = find_best_matching_column(t_col, uploaded_cols)
        column_mapping[t_col] = matched_col
        mapping_info.append({
            "Template Column (temp.csv)": t_col,
            "Matched Uploaded Column": matched_col if matched_col else "(Left Blank for Data Rows)"
        })
        
    # Skip Row 2 of the uploaded CSV (index 0 of uploaded_df, since Row 1 is header)
    if len(uploaded_df) > 1:
        data_df = uploaded_df.iloc[1:].copy()
    else:
        data_df = pd.DataFrame(columns=uploaded_cols)

    # Ensure images directory exists under newmenu
    images_dir = os.path.join("newmenu", "images")
    os.makedirs(images_dir, exist_ok=True)

    # Identify ItemName and Photo1 columns from mapping
    item_name_col = None
    for t_c in temp_headers:
        if normalize_key(t_c) in ['itemname', 'itemname']:
            item_name_col = column_mapping[t_c]
            break
    if not item_name_col:
        for u_c in uploaded_cols:
            if normalize_key(u_c) in ['itemname', 'itemname', 'name', 'dishname']:
                item_name_col = u_c
                break

    photo1_col = None
    for t_c in temp_headers:
        if normalize_key(t_c) == 'photo1':
            photo1_col = column_mapping[t_c]
            break
    if not photo1_col:
        for u_c in uploaded_cols:
            if normalize_key(u_c) in ['photo1', 'photo1', 'image1', 'url', 'imageurl']:
                photo1_col = u_c
                break

    progress_bar = st.progress(0)
    status_text = st.empty()
    total_items = len(data_df)
    downloaded_count = 0

    # Map data rows starting from Row 3 of uploaded CSV, preserving Row 1 and Row 2 of temp.csv
    output_rows = []
    output_rows.append(temp_headers)
    output_rows.append(temp_instructions)
    
    for idx, (_, row) in enumerate(data_df.iterrows(), start=1):
        if total_items > 0:
            status_text.text(f"Processing item {idx} of {total_items} (Downloading images to newmenu/images/)...")
            progress_bar.progress(idx / total_items)
            
        item_name_val = str(row[item_name_col]).strip() if (item_name_col and item_name_col in row and pd.notna(row[item_name_col])) else f"item_{idx}"
        photo1_val = str(row[photo1_col]).strip() if (photo1_col and photo1_col in row and pd.notna(row[photo1_col])) else ""
        
        final_photo1_text = ""
        
        if photo1_val and photo1_val.lower() not in ['nan', 'none', '']:
            if photo1_val.lower().startswith("http://") or photo1_val.lower().startswith("https://"):
                clean_item_name = sanitize_filename(item_name_val)
                image_filename = f"{clean_item_name}.png"
                save_path = os.path.join(images_dir, image_filename)
                
                success = download_and_save_image(photo1_val, save_path)
                if success:
                    final_photo1_text = image_filename
                    downloaded_count += 1
                else:
                    final_photo1_text = ""
            else:
                final_photo1_text = photo1_val

        new_row = []
        for t_col in temp_headers:
            t_norm = normalize_key(t_col)
            if t_norm == 'photo1':
                new_row.append(final_photo1_text)
            else:
                m_col = column_mapping[t_col]
                if m_col and m_col in row and pd.notna(row[m_col]):
                    val = str(row[m_col]).strip()
                    new_row.append(val)
                else:
                    new_row.append("")
        output_rows.append(new_row)
        
    status_text.empty()
    progress_bar.empty()

    # Save populated menu CSV file into newmenu/temp.csv
    with open(template_path, 'w', encoding='utf-8-sig', newline='') as f_out:
        writer = csv.writer(f_out, quoting=csv.QUOTE_MINIMAL)
        for r in output_rows:
            writer.writerow(r)

    # Generate ZIP bytes containing contents directly at root level
    zip_bytes = create_newmenu_zip_bytes()
    
    return zip_bytes, pd.DataFrame(mapping_info), output_rows, downloaded_count

def add_new_menu_page():
    st.title("Add New Menu")
    st.markdown("Upload your existing menu CSV file to download image URLs as `.png` files into `newmenu/images/` and generate a complete **newmenu** ZIP package.")
    st.divider()
    
    col_main, col_side = st.columns([2, 1])
    
    with col_main:
        uploaded_menu_file = st.file_uploader(
            "Upload Existing Menu CSV File",
            type="csv",
            help="Upload your existing menu CSV file to process images and create newmenu ZIP package",
            key="existing_menu_uploader"
        )
        
        if uploaded_menu_file is not None:
            st.success(f"Existing menu file uploaded: **{uploaded_menu_file.name}**")
            
            try:
                preview_df = pd.read_csv(uploaded_menu_file)
                
                m1, m2, m3 = st.columns(3)
                with m1:
                    st.metric("Total Items (Rows)", max(0, len(preview_df) - 1))
                with m2:
                    st.metric("Total Columns", len(preview_df.columns))
                with m3:
                    st.metric("File Size", f"{uploaded_menu_file.size / 1024:.1f} KB")
                    
                st.divider()
                st.subheader("Uploaded Existing Menu Preview")
                st.dataframe(preview_df, use_container_width=True, hide_index=True)
                
                st.divider()
                
                # Action Button: Create New Menu
                if st.button("Create New Menu", type="primary", use_container_width=True, key="btn_create_menu"):
                    uploaded_menu_file.seek(0)
                    zip_bytes, df_mapping, output_rows, downloaded_count = process_create_new_menu(uploaded_menu_file)
                    
                    if zip_bytes is not None:
                        st.session_state["created_menu_zip"] = zip_bytes
                        st.session_state["created_menu_mapping"] = df_mapping
                        st.session_state["created_menu_rows"] = output_rows
                        st.session_state["downloaded_count"] = downloaded_count
                        st.success(f"New Menu created successfully! Downloaded **{downloaded_count}** image(s) to `newmenu/images/`.")
            except Exception as e:
                st.error(f"Error previewing uploaded file: {e}")
                
        # Display Created Menu Result if present in session state
        if "created_menu_zip" in st.session_state:
            st.divider()
            st.subheader("Column Mapping Summary")
            st.dataframe(st.session_state["created_menu_mapping"], use_container_width=True, hide_index=True)
            
            st.divider()
            st.subheader("Image Download Status")
            st.success(f"Downloaded **{st.session_state.get('downloaded_count', 0)}** `.png` image file(s) into `images/`!")
            
            st.divider()
            st.subheader("Generated Menu Preview (`temp.csv` structure)")
            st.info("Rows 1 and 2 of `temp.csv` are strictly preserved. Photo 1 column now contains `[Itemname].png` filename text.")
            
            output_rows = st.session_state["created_menu_rows"]
            headers = output_rows[0]
            data_rows = output_rows[1:]
            df_preview_result = pd.DataFrame(data_rows, columns=headers)
            st.dataframe(df_preview_result, use_container_width=True, hide_index=True)
            
            st.divider()
            st.subheader("Download Complete New Menu Package")
            st.download_button(
                label="Download New Menu Package (.zip)",
                data=st.session_state["created_menu_zip"],
                file_name="new_menu_package.zip",
                mime="application/zip",
                type="primary",
                on_click=cleanup_newmenu_folder,
                key="btn_dl_new_menu_zip"
            )
            
    with col_side:
        st.subheader("Instructions & Rules")
        st.info("""
        **Rules & Package Downloads:**
        1. **Pre-Clean Slate**: Clicking 'Create New Menu' automatically purges all old images and resets `temp.csv` to Rows 1 & 2 first.
        2. **Template Structure**: Uses `newmenu/temp.csv` as target structure.
        3. **Preserve Rows 1 & 2**: Row 1 (Headers) and Row 2 (Instructions) of `temp.csv` are strictly untouched.
        4. **Image Download**: Downloads image URLs from Photo 1 column, converts to `.png`, and saves to `images/[Itemname].png`.
        5. **ZIP Package Download**: Downloads the fresh `newmenu` contents directly at root level.
        """)

if __name__ == "__main__":
    st.set_page_config(
        page_title="Add New Menu - CloudKitchen Admin Tool",
        page_icon=None,
        layout="wide"
    )
    add_new_menu_page()
