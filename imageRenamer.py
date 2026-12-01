import streamlit as st
import pandas as pd
import io
import os
import re
import json
import zipfile
from PIL import Image, ImageOps

# Register HEIC/HEIF decoders if available
try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError:
    pass

SUPPORTED_IMAGE_EXTENSIONS = [
    "png", "jpg", "jpeg", "jfif", "pjpeg", "pjp", 
    "webp", "bmp", "dib", "tiff", "tif", "gif", 
    "heic", "heif", "avif", "ico", "cur", "eps", 
    "psd", "tga", "dds", "pcx", "icns", "ppm", 
    "pgm", "pbm", "pnm", "qoi", "zip"
]

def clean_text_spacing(text: str) -> str:
    """Cleans up double spaces, isolated dashes, and leading/trailing punctuation."""
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'(\s*-\s*)+', ' - ', text)
    text = re.sub(r'\s*-\s*$', '', text)
    text = re.sub(r'^\s*-\s*', '', text)
    return text.strip(' -_')

def extract_base_filename(filename: str) -> tuple[str, str]:
    """
    Extracts the exact base filename without the format extension.
    Example: 'Beef Nilaga - Sharing.png' -> ('Beef Nilaga - Sharing', '.png')
             'Crispy Pata.v2.jpg'       -> ('Crispy Pata.v2', '.jpg')
    """
    base, ext = os.path.splitext(filename)
    return base, ext

def parse_dish_filename(filename: str) -> tuple[str, str | None, str]:
    """
    Parses a filename into (base_name, detected_variant, extension).
    Examples:
      'Beef Nilaga - Sharing.png'   -> ('Beef Nilaga', 'Sharing', '.png')
      'Beef Nilaga - Solo.jpg'      -> ('Beef Nilaga', 'Solo', '.jpg')
      'Pork Sinigang (Sharing).png' -> ('Pork Sinigang', 'Sharing', '.png')
      'Bulalo.jfif'                 -> ('Bulalo', None, '.jfif')
    """
    root, ext = os.path.splitext(filename)
    match = re.search(r'^(.*?)([\s_-]*[\(\[]?(sharing|solo)[\)\]]?)$', root, flags=re.IGNORECASE)
    if match:
        base = match.group(1).strip(' -_')
        variant_tag = match.group(3).capitalize()
        return base or root.strip(), variant_tag, ext
    else:
        return root.strip(), None, ext

def compute_new_filename(base_name: str, choice: str, custom_suffix: str, manual_override: str, detected_variant: str | None, ext: str) -> str:
    """Computes the target filename based on user choice and cleaned base name."""
    if manual_override.strip():
        val = manual_override.strip()
        return val if val.lower().endswith(ext.lower()) else f"{val}{ext}"
    
    clean_base = clean_text_spacing(base_name)
    
    if choice == "Solo":
        return f"{clean_base} - Solo{ext}"
    elif choice == "Sharing":
        return f"{clean_base} - Sharing{ext}"
    elif choice == "No Suffix":
        return f"{clean_base}{ext}"
    elif choice == "Custom" and custom_suffix.strip():
        suffix = custom_suffix.strip()
        if not suffix.startswith((" -", "_", " ")):
            suffix = f" - {suffix}"
        return f"{clean_base}{suffix}{ext}"
    elif choice == "Keep Original":
        if detected_variant:
            return f"{clean_base} - {detected_variant}{ext}"
        else:
            return f"{clean_base}{ext}"
    else:
        return f"{clean_base}{ext}"

def render_filename_extractor_tab():
    st.markdown(
        """
        Upload your dish images or a ZIP archive to automatically extract the **exact file names** 
        (with format extensions like `.png`, `.jpg`, `.webp`, `.jfif` removed).
        """
    )

    uploaded_files = st.file_uploader(
        "Upload Images or a ZIP Folder of Images to Extract File Names",
        type=SUPPORTED_IMAGE_EXTENSIONS,
        accept_multiple_files=True,
        help="Upload multiple images (PNG, JPG, JFIF, WEBP, HEIC, etc.) or a ZIP file.",
        key="uploader_extractor"
    )

    # Process uploaded files
    extracted_items = []
    if uploaded_files:
        for f in uploaded_files:
            f.seek(0)
            file_bytes = f.read()
            filename_lower = f.name.lower()

            if filename_lower.endswith(".zip"):
                try:
                    with zipfile.ZipFile(io.BytesIO(file_bytes), "r") as zf:
                        for info in zf.infolist():
                            if not info.is_dir():
                                base_fn = os.path.basename(info.filename)
                                if base_fn.startswith((".", "__MACOSX")):
                                    continue
                                ext_lower = os.path.splitext(base_fn)[1].lower().strip(".")
                                if ext_lower in SUPPORTED_IMAGE_EXTENSIONS or ext_lower in ("jpg", "jpeg", "png", "webp", "jfif"):
                                    img_b = zf.read(info.filename)
                                    exact_stem, ext = extract_base_filename(base_fn)
                                    extracted_items.append({
                                        "orig_filename": base_fn,
                                        "exact_stem": exact_stem,
                                        "ext": ext,
                                        "size_bytes": len(img_b),
                                        "bytes": img_b
                                    })
                except Exception as err:
                    st.error(f"Error reading ZIP file '{f.name}': {err}")
            else:
                exact_stem, ext = extract_base_filename(f.name)
                extracted_items.append({
                    "orig_filename": f.name,
                    "exact_stem": exact_stem,
                    "ext": ext,
                    "size_bytes": len(file_bytes),
                    "bytes": file_bytes
                })

    if not extracted_items:
        st.info("Upload your image files or a ZIP archive above to extract exact file names.")
        return

    st.divider()

    # Extraction Options Bar
    st.subheader("Extraction & Formatting Options")
    
    col_opt1, col_opt2, col_opt3, col_opt4 = st.columns(4)
    
    with col_opt1:
        sort_order = st.selectbox(
            "Sort Names:",
            options=["Original Upload Order", "Alphabetical (A → Z)", "Alphabetical (Z → A)"],
            index=0,
            key="ext_sort_order"
        )

    with col_opt2:
        case_transform = st.selectbox(
            "Text Case:",
            options=["Exact Original Case", "Title Case", "UPPERCASE", "lowercase"],
            index=0,
            key="ext_case_transform"
        )

    with col_opt3:
        deduplicate = st.checkbox(
            "Unique Names Only (De-duplicate)",
            value=False,
            help="Remove duplicate extracted names from the exported list.",
            key="ext_deduplicate"
        )

    with col_opt4:
        strip_variants = st.checkbox(
            "Strip Variant Suffixes",
            value=False,
            help="Removes '- Solo', '- Sharing', '(Solo)', '(Sharing)' if you want clean base dish names only.",
            key="ext_strip_variants"
        )

    # Process names based on options
    processed_records = []
    for idx, item in enumerate(extracted_items):
        name = item["exact_stem"]

        if strip_variants:
            base_parsed, _, _ = parse_dish_filename(item["orig_filename"])
            name = base_parsed

        if case_transform == "Title Case":
            name = name.title()
        elif case_transform == "UPPERCASE":
            name = name.upper()
        elif case_transform == "lowercase":
            name = name.lower()

        processed_records.append({
            "index": idx + 1,
            "extracted_name": name,
            "orig_filename": item["orig_filename"],
            "extension": item["ext"],
            "size_kb": f"{item['size_bytes'] / 1024:.1f} KB",
            "bytes": item["bytes"]
        })

    # Apply Sorting
    if sort_order == "Alphabetical (A → Z)":
        processed_records = sorted(processed_records, key=lambda x: x["extracted_name"].lower())
    elif sort_order == "Alphabetical (Z → A)":
        processed_records = sorted(processed_records, key=lambda x: x["extracted_name"].lower(), reverse=True)

    # Prepare final list of names
    all_extracted_names = [r["extracted_name"] for r in processed_records]
    if deduplicate:
        # Preserve order while deduplicating
        seen = set()
        final_names_list = []
        for n in all_extracted_names:
            if n not in seen:
                seen.add(n)
                final_names_list.append(n)
    else:
        final_names_list = all_extracted_names

    names_multiline_text = "\n".join(final_names_list)

    # Summary Metrics
    m1, m2, m3, m4 = st.columns(4)
    m1.metric("Total Images Uploaded", len(extracted_items))
    m2.metric("Extracted Names", len(final_names_list))
    m3.metric("Unique Names", len(set(all_extracted_names)))
    extensions_found = sorted(list(set(item["ext"].lower() for item in extracted_items)))
    m4.metric("File Formats Found", ", ".join(extensions_found) if extensions_found else "None")

    st.divider()

    # Section 1: 1-Click Copy & Text Area
    st.subheader("1-Click Copy Extracted Names")
    st.caption("Use the copy button in the top right corner of the box below, or select and copy the text directly:")

    st.code(names_multiline_text, language=None)

    with st.expander("View / Edit Extracted Names in Text Area", expanded=False):
        st.text_area(
            "Extracted Names (1 per line):",
            value=names_multiline_text,
            height=200,
            key="txt_area_extracted_names"
        )

    st.divider()

    # Section 2: Download Options
    st.subheader("Download Extracted Names")
    
    col_dl1, col_dl2, col_dl3, col_dl4 = st.columns(4)

    # 1. Plain Text (.txt)
    with col_dl1:
        st.download_button(
            label="Download as TXT (.txt)",
            data=names_multiline_text,
            file_name="Extracted_File_Names.txt",
            mime="text/plain",
            use_container_width=True,
            type="primary",
            key="dl_txt_names"
        )

    # 2. CSV Spreadsheet (.csv)
    with col_dl2:
        if deduplicate:
            export_df = pd.DataFrame({
                "Extracted File Name": final_names_list
            })
        else:
            export_df = pd.DataFrame([
                {
                    "#": r["index"],
                    "Extracted File Name": r["extracted_name"],
                    "Original Filename": r["orig_filename"],
                    "Format": r["extension"],
                    "File Size": r["size_kb"]
                }
                for r in processed_records
            ])

        csv_buffer = io.StringIO()
        export_df.to_csv(csv_buffer, index=False)
        st.download_button(
            label="Download as CSV (.csv)",
            data=csv_buffer.getvalue(),
            file_name="Extracted_File_Names.csv",
            mime="text/csv",
            use_container_width=True,
            key="dl_csv_names"
        )

    # 3. Excel Spreadsheet (.xlsx)
    with col_dl3:
        excel_buffer = io.BytesIO()
        with pd.ExcelWriter(excel_buffer, engine="openpyxl") as writer:
            export_df.to_excel(writer, index=False, sheet_name="Extracted Names")
        excel_buffer.seek(0)
        st.download_button(
            label="Download as Excel (.xlsx)",
            data=excel_buffer.getvalue(),
            file_name="Extracted_File_Names.xlsx",
            mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            use_container_width=True,
            key="dl_xlsx_names"
        )

    # 4. JSON (.json)
    with col_dl4:
        json_str = json.dumps(final_names_list, indent=2, ensure_ascii=False)
        st.download_button(
            label="Download as JSON (.json)",
            data=json_str,
            file_name="Extracted_File_Names.json",
            mime="application/json",
            use_container_width=True,
            key="dl_json_names"
        )

    st.divider()

    # Section 3: Interactive Table & Gallery
    st.subheader("Extracted Names Table & Image Previews")

    tab_table, tab_gallery = st.tabs(["Interactive Data Table", "Visual Image Gallery"])

    with tab_table:
        table_df = pd.DataFrame([
            {
                "#": idx + 1,
                "Extracted Name (No Ext)": r["extracted_name"],
                "Original Filename": r["orig_filename"],
                "Format": r["extension"],
                "File Size": r["size_kb"]
            }
            for idx, r in enumerate(processed_records)
        ])
        st.dataframe(table_df, use_container_width=True, height=350)

    with tab_gallery:
        cols_per_row = 3
        for i in range(0, len(processed_records), cols_per_row):
            g_cols = st.columns(cols_per_row)
            for j in range(cols_per_row):
                idx = i + j
                if idx < len(processed_records):
                    rec = processed_records[idx]
                    with g_cols[j]:
                        with st.container():
                            try:
                                st.image(rec["bytes"], use_container_width=True)
                            except Exception:
                                st.caption("Preview unavailable")
                            
                            st.markdown(f"**Extracted:**")
                            st.success(f"`{rec['extracted_name']}`")
                            st.caption(f"Original: `{rec['orig_filename']}` ({rec['size_kb']})")
                            st.markdown("---")

def render_image_renamer_tab():
    st.markdown(
        """
        Easily batch rename dish images, switch suffixes (e.g. **`- Sharing`** ↔ **`- Solo`**), 
        or **remove common words** (like *"tray"*, *"platter"*, etc.) across all image names at once.
        """
    )

    uploaded_files = st.file_uploader(
        "Upload Images or a ZIP Folder of Images to Rename",
        type=SUPPORTED_IMAGE_EXTENSIONS,
        accept_multiple_files=True,
        help="Upload multiple images (JFIF, PNG, JPG, WEBP, HEIC, etc.) or a ZIP file containing images.",
        key="uploader_renamer"
    )

    # Reset or initialize items when uploaded files change
    current_files_signature = [f"{f.name}_{f.size}" for f in uploaded_files] if uploaded_files else []
    if "renamer_files_sig" not in st.session_state or st.session_state["renamer_files_sig"] != current_files_signature:
        st.session_state["renamer_files_sig"] = current_files_signature
        
        parsed_items = []
        if uploaded_files:
            for f in uploaded_files:
                f.seek(0)
                file_bytes = f.read()
                filename_lower = f.name.lower()

                if filename_lower.endswith(".zip"):
                    try:
                        with zipfile.ZipFile(io.BytesIO(file_bytes), "r") as zf:
                            for info in zf.infolist():
                                if not info.is_dir():
                                    base_fn = os.path.basename(info.filename)
                                    if base_fn.startswith((".", "__MACOSX")):
                                        continue
                                    ext_lower = os.path.splitext(base_fn)[1].lower().strip(".")
                                    if ext_lower in SUPPORTED_IMAGE_EXTENSIONS or ext_lower in ("jpg", "jpeg", "png", "webp", "jfif"):
                                        img_b = zf.read(info.filename)
                                        base, variant, ext = parse_dish_filename(base_fn)
                                        parsed_items.append({
                                            "orig_filename": base_fn,
                                            "orig_base_name": base,
                                            "base_name": base,
                                            "detected_variant": variant,
                                            "choice": variant if variant in ("Solo", "Sharing") else "Keep Original",
                                            "custom_suffix": "",
                                            "manual_override": "",
                                            "ext": ext,
                                            "bytes": img_b
                                        })
                    except Exception as err:
                        st.error(f"Error reading ZIP file '{f.name}': {err}")
                else:
                    base, variant, ext = parse_dish_filename(f.name)
                    parsed_items.append({
                        "orig_filename": f.name,
                        "orig_base_name": base,
                        "base_name": base,
                        "detected_variant": variant,
                        "choice": variant if variant in ("Solo", "Sharing") else "Keep Original",
                        "custom_suffix": "",
                        "manual_override": "",
                        "ext": ext,
                        "bytes": file_bytes
                    })

        st.session_state["renamer_items"] = parsed_items

    items = st.session_state.get("renamer_items", [])

    if not items:
        st.info("Upload your image files or a ZIP archive above to begin reviewing and renaming.")
        return

    st.divider()

    # Bulk Quick Actions Toolbar
    st.subheader("Bulk Quick Suffix Actions")
    st.caption("Apply standard suffix changes across all loaded images at once:")

    b1, b2, b3, b4, b5 = st.columns(5)
    
    with b1:
        if st.button("Set All to **- Solo**", use_container_width=True, key="btn_all_solo"):
            for item in items:
                item["choice"] = "Solo"
                item["manual_override"] = ""
            st.rerun()

    with b2:
        if st.button("Set All to **- Sharing**", use_container_width=True, key="btn_all_sharing"):
            for item in items:
                item["choice"] = "Sharing"
                item["manual_override"] = ""
            st.rerun()

    with b3:
        if st.button("Swap **Sharing ↔ Solo**", use_container_width=True, help="Inverts variants: Sharing becomes Solo, and Solo becomes Sharing", key="btn_swap_solo_sharing"):
            for item in items:
                curr = item["choice"]
                if curr == "Sharing":
                    item["choice"] = "Solo"
                elif curr == "Solo":
                    item["choice"] = "Sharing"
                elif item["detected_variant"] == "Sharing":
                    item["choice"] = "Solo"
                elif item["detected_variant"] == "Solo":
                    item["choice"] = "Sharing"
                item["manual_override"] = ""
            st.rerun()

    with b4:
        if st.button("Remove All Suffixes", use_container_width=True, help="Removes - Solo / - Sharing and keeps base dish name only", key="btn_remove_suffixes"):
            for item in items:
                item["choice"] = "No Suffix"
                item["manual_override"] = ""
            st.rerun()

    with b5:
        if st.button("Reset to Original", use_container_width=True, help="Restores all filenames to their original names", key="btn_reset_orig"):
            for item in items:
                item["base_name"] = item.get("orig_base_name", item["orig_filename"])
                item["choice"] = item["detected_variant"] if item["detected_variant"] in ("Solo", "Sharing") else "Keep Original"
                item["manual_override"] = ""
                item["custom_suffix"] = ""
            st.rerun()

    # Bulk Text Tools: Remove Word/Text + Find & Replace
    st.markdown("### Bulk Text Removal & Find / Replace")
    
    tab_remove, tab_replace = st.tabs(["Remove Word / Text from All Names", "Find & Replace Text"])

    with tab_remove:
        st.caption("Type in any specific word, phrase, or keyword (e.g. **`tray`**, **`Tray`**, **`Platter`**, **`Promo`**) to strip it out from all image names simultaneously.")
        
        col_rem_input, col_rem_opts, col_rem_btn = st.columns([3, 2, 1.5])
        
        with col_rem_input:
            text_to_remove = st.text_input(
                "Text to remove from all image names:", 
                placeholder="e.g. tray",
                key="input_bulk_remove_text"
            )
        
        with col_rem_opts:
            rem_case_insensitive = st.checkbox("Case-insensitive (removes tray, Tray, TRAY)", value=True, key="chk_rem_case")
            rem_whole_word = st.checkbox("Match whole word only", value=False, help="If checked, removes 'tray' but not 'portray'", key="chk_rem_word")
            rem_clean_spaces = st.checkbox("Clean extra spaces & hyphens", value=True, help="Prevents double spaces like 'Beef   - Solo'", key="chk_rem_spaces")

        with col_rem_btn:
            st.write("")
            st.write("")
            if st.button("Remove from All", type="primary", use_container_width=True, key="btn_apply_bulk_remove"):
                if text_to_remove.strip():
                    target_str = text_to_remove.strip()
                    for ext_test in [".png", ".jpg", ".jpeg", ".webp", ".jfif", ".gif", ".bmp"]:
                        if target_str.lower().endswith(ext_test):
                            target_str = target_str[:-len(ext_test)].strip()

                    pattern_flags = re.IGNORECASE if rem_case_insensitive else 0
                    if rem_whole_word:
                        pattern = re.compile(rf'\b{re.escape(target_str)}\b', flags=pattern_flags)
                    else:
                        pattern = re.compile(re.escape(target_str), flags=pattern_flags)
                    
                    modified_count = 0
                    for item in items:
                        orig_base = item["base_name"]
                        new_base = pattern.sub("", orig_base)
                        if rem_clean_spaces:
                            new_base = clean_text_spacing(new_base)
                        
                        if new_base != orig_base:
                            item["base_name"] = new_base
                            modified_count += 1
                        
                        if item["manual_override"]:
                            cleaned_override = pattern.sub("", item["manual_override"])
                            if rem_clean_spaces:
                                cleaned_override = clean_text_spacing(cleaned_override)
                            item["manual_override"] = cleaned_override

                    if modified_count > 0:
                        st.success(f"Successfully removed '{target_str}' from {modified_count} image name(s)!")
                    else:
                        st.warning(f"No image names contained '{target_str}'.")
                    st.rerun()
                else:
                    st.error("Please enter the text you want to remove.")

    with tab_replace:
        st.caption("Search for any text across all filenames and replace it with new text.")
        c_find, c_rep, c_rep_opts, c_btn = st.columns([2.5, 2.5, 2, 1.5])
        with c_find:
            find_text = st.text_input("Find text:", placeholder="e.g. - Sharing", key="input_find_text")
        with c_rep:
            rep_text = st.text_input("Replace with:", placeholder="e.g. - Solo", key="input_rep_text")
        with c_rep_opts:
            rep_case_insensitive = st.checkbox("Case-insensitive", value=True, key="chk_rep_case")
            rep_clean_spaces = st.checkbox("Auto-clean spaces", value=True, key="chk_rep_spaces")
        with c_btn:
            st.write("")
            st.write("")
            if st.button("Apply Replace", type="primary", use_container_width=True, key="btn_apply_find_replace"):
                if find_text:
                    flags = re.IGNORECASE if rep_case_insensitive else 0
                    pattern = re.compile(re.escape(find_text), flags=flags)
                    count = 0
                    for item in items:
                        orig_base = item["base_name"]
                        new_base = pattern.sub(rep_text, orig_base)
                        if rep_clean_spaces:
                            new_base = clean_text_spacing(new_base)
                        if new_base != orig_base:
                            item["base_name"] = new_base
                            count += 1
                        
                        if item["manual_override"]:
                            item["manual_override"] = pattern.sub(rep_text, item["manual_override"])
                            if rep_clean_spaces:
                                item["manual_override"] = clean_text_spacing(item["manual_override"])
                    st.success(f"Replaced '{find_text}' with '{rep_text}' across {count} item(s)!")
                    st.rerun()
                else:
                    st.error("Please enter the text to find.")

    st.divider()

    # Review & Individual Decision Section
    st.subheader(f"Review & Rename Images ({len(items)} Items)")

    v_col1, v_col2 = st.columns([3, 1])
    with v_col2:
        view_mode = st.radio("View Layout:", options=["Detailed List", "Compact Cards"], horizontal=True, key="renamer_view_mode")

    renamed_count = 0
    rename_list = []

    for idx, item in enumerate(items):
        target_name = compute_new_filename(
            item["base_name"], item["choice"], item["custom_suffix"], item["manual_override"], item.get("detected_variant"), item["ext"]
        )
        is_changed = (target_name != item["orig_filename"])
        if is_changed:
            renamed_count += 1
            
        rename_list.append({
            "index": idx,
            "orig_filename": item["orig_filename"],
            "new_filename": target_name,
            "is_changed": is_changed,
            "bytes": item["bytes"],
            "ext": item["ext"]
        })

    if view_mode == "Detailed List":
        for idx, item in enumerate(items):
            info = rename_list[idx]
            with st.container():
                col_img, col_controls, col_preview = st.columns([1.2, 2.5, 2.3])
                
                with col_img:
                    try:
                        st.image(item["bytes"], use_container_width=True)
                    except Exception:
                        st.caption("Preview unavailable")

                with col_controls:
                    st.markdown(f"**Original:** `{item['orig_filename']}`")
                    st.caption(f"Base Dish: **{item['base_name']}**")
                    
                    choice_options = ["Solo", "Sharing", "No Suffix", "Custom", "Keep Original"]
                    curr_choice = item["choice"]
                    choice_idx = choice_options.index(curr_choice) if curr_choice in choice_options else 0
                    
                    selected_choice = st.radio(
                        f"Select Variant for Item #{idx+1}:",
                        options=choice_options,
                        index=choice_idx,
                        key=f"choice_radio_{idx}",
                        horizontal=True,
                        label_visibility="collapsed"
                    )
                    item["choice"] = selected_choice

                    if selected_choice == "Custom":
                        item["custom_suffix"] = st.text_input(
                            "Custom Suffix:",
                            value=item["custom_suffix"],
                            placeholder="e.g. - Large, - Platter",
                            key=f"custom_suf_{idx}"
                        )

                with col_preview:
                    target_name = rename_list[idx]["new_filename"]
                    if info["is_changed"]:
                        st.markdown(f"**New Name:**")
                        st.success(f"**{target_name}**")
                    else:
                        st.markdown(f"**Name:**")
                        st.info(f"**{target_name}** (Unchanged)")

                    with st.expander("Manual Name Override", expanded=False):
                        item["manual_override"] = st.text_input(
                            "Exact Filename:",
                            value=item["manual_override"] or target_name,
                            key=f"manual_override_{idx}"
                        )

                    st.download_button(
                        label=f"Download {target_name}",
                        data=item["bytes"],
                        file_name=target_name,
                        key=f"dl_single_renamed_{idx}",
                        use_container_width=True
                    )

                st.markdown("---")

    else:
        for i in range(0, len(items), 2):
            cols = st.columns(2)
            for j in range(2):
                idx = i + j
                if idx < len(items):
                    item = items[idx]
                    info = rename_list[idx]
                    with cols[j]:
                        with st.container():
                            try:
                                st.image(item["bytes"], use_container_width=True)
                            except Exception:
                                st.caption("Preview unavailable")

                            st.write(f"**Original:** `{item['orig_filename']}`")
                            
                            choice_options = ["Solo", "Sharing", "No Suffix", "Custom", "Keep Original"]
                            curr_choice = item["choice"]
                            choice_idx = choice_options.index(curr_choice) if curr_choice in choice_options else 0

                            selected_choice = st.selectbox(
                                f"Variant (#{idx+1}):",
                                options=choice_options,
                                index=choice_idx,
                                key=f"choice_select_compact_{idx}"
                            )
                            item["choice"] = selected_choice

                            if selected_choice == "Custom":
                                item["custom_suffix"] = st.text_input(
                                    "Custom Suffix:",
                                    value=item["custom_suffix"],
                                    placeholder="e.g. - Large",
                                    key=f"custom_suf_compact_{idx}"
                                )

                            target_name = rename_list[idx]["new_filename"]
                            if info["is_changed"]:
                                st.success(f"-> `{target_name}`")
                            else:
                                st.info(f"-> `{target_name}`")

                            st.download_button(
                                label="Download",
                                data=item["bytes"],
                                file_name=target_name,
                                key=f"dl_single_compact_{idx}",
                                use_container_width=True
                            )
                            st.markdown("---")

    st.divider()

    # Summary Metrics & Export Package
    st.subheader("Export Renamed Image Package")

    m1, m2, m3 = st.columns(3)
    m1.metric("Total Images", len(items))
    m2.metric("Files Renamed / Modified", renamed_count)
    m3.metric("Unchanged Files", len(items) - renamed_count)

    # Build Zip in Memory
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for info in rename_list:
            zf.writestr(info["new_filename"], info["bytes"])

    zip_buffer.seek(0)

    # Build Mapping DataFrame
    mapping_df = pd.DataFrame([
        {
            "Original Filename": info["orig_filename"],
            "New Filename": info["new_filename"],
            "Status": "Renamed" if info["is_changed"] else "Kept Same",
            "File Size (KB)": f"{len(info['bytes']) / 1024:.1f} KB"
        }
        for info in rename_list
    ])

    c_dl1, c_dl2 = st.columns([3, 2])
    with c_dl1:
        st.download_button(
            label=f"Download All {len(items)} Renamed Images as ZIP",
            data=zip_buffer.getvalue(),
            file_name="Renamed_Images_Package.zip",
            mime="application/zip",
            use_container_width=True,
            type="primary",
            key="btn_download_renamed_zip"
        )

    with c_dl2:
        csv_buffer = io.StringIO()
        mapping_df.to_csv(csv_buffer, index=False)
        st.download_button(
            label="Download Rename Mapping (CSV)",
            data=csv_buffer.getvalue(),
            file_name="Rename_Mapping_Summary.csv",
            mime="text/csv",
            use_container_width=True,
            key="btn_download_mapping_csv"
        )

    with st.expander("View Complete Rename Mapping Table", expanded=False):
        st.dataframe(mapping_df, use_container_width=True)

def image_renamer_page():
    st.title("Image Filename Extractor & Renamer")
    
    tab_extractor, tab_renamer = st.tabs([
        "Filename Extractor (Exact Names)",
        "Batch Variant & Suffix Renamer"
    ])

    with tab_extractor:
        render_filename_extractor_tab()

    with tab_renamer:
        render_image_renamer_tab()

if __name__ == "__main__":
    image_renamer_page()
