import streamlit as st
import pandas as pd
import os
import io
import re

import unicodedata

def normalize_name(val):
    if val is None or pd.isna(val):
        return ""
    s = str(val)
    s = s.replace('\ufeff', '').replace('Â', '').replace('\xa0', ' ')
    s = unicodedata.normalize('NFKD', s)
    s = re.sub(r'[\u2013\u2014\u2015\u2212]', '-', s)
    s = s.lower().strip()
    return re.sub(r'\s+', ' ', s)


# Load Grab branch mappings from mapping/mapping proj.csv (VLOOKUP source)
def load_grab_branch_mappings():
    mapping_file = os.path.join("mapping", "mapping proj.csv")
    if not os.path.exists(mapping_file):
        mapping_file = os.path.join("mapping", "mapping proj.sample.csv")
    grab_map = {}
    panda_map = {}
    
    if os.path.exists(mapping_file):
        try:
            df_map = pd.read_csv(mapping_file)
            if 'GRAB MERCHANT' in df_map.columns and 'GRAB BRANCH' in df_map.columns:
                for m, b in zip(df_map['GRAB MERCHANT'], df_map['GRAB BRANCH']):
                    if pd.notna(m) and pd.notna(b):
                        grab_map[normalize_name(m)] = str(b).strip()
                        
            if 'PANDA OUTLET NAME' in df_map.columns and 'PANDA BRANCH' in df_map.columns:
                for o, b in zip(df_map['PANDA OUTLET NAME'], df_map['PANDA BRANCH']):
                    if pd.notna(o) and pd.notna(b):
                        panda_map[normalize_name(o)] = str(b).strip()
        except Exception as e:
            st.warning(f"Note: Could not load mapping file: {e}")
            
    return grab_map, panda_map

# VLOOKUP Store Name -> GRAB MERCHANT -> GRAB BRANCH
def vlookup_grab_branch(store_name, grab_map, panda_map):
    if not store_name or pd.isna(store_name):
        return "Unmapped"
        
    raw_str = str(store_name).strip()
    norm = normalize_name(raw_str)
    
    if not norm:
        return "Unmapped"
        
    # 1. Direct VLOOKUP match in Grab Merchant mapping
    if norm in grab_map:
        return grab_map[norm]
        
    # 2. VLOOKUP match in Panda Outlet mapping
    if norm in panda_map:
        return panda_map[norm]

    # 3. Substring VLOOKUP match
    for m_norm, branch in grab_map.items():
        if m_norm in norm or norm in m_norm:
            return branch
    for o_norm, branch in panda_map.items():
        if o_norm in norm or norm in o_norm:
            return branch

    # 4. Keyword location fallback
    if "caloocan" in norm:
        return "Caloocan City"
    if any(k in norm for k in ["balibago", "angeles", "mabalacat", "jumbo jenra"]):
        return "Angeles City"
    if any(k in norm for k in ["san fernando", "fernando"]):
        return "San Fernando City"
    if any(k in norm for k in ["quezon city", "quezon", "qc"]):
        return "Quezon City"

    return "Unmapped"

# Detect Store / Merchant Name column from uploaded CSV
def detect_store_column(columns):
    candidates = [
        "merchant name", "grab merchant", "store name", "merchant", 
        "panda outlet name", "outlet name", "outlet", "store", "vendor", "restaurant"
    ]
    for c in columns:
        cl = str(c).strip().lower()
        if cl in candidates:
            return c
    for c in columns:
        cl = str(c).strip().lower()
        if any(k in cl for k in ["merchant", "outlet", "store", "restaurant", "vendor"]):
            return c
    return columns[0] if len(columns) > 0 else None

# Auto-detect Net Sales column from uploaded CSV
def find_net_sales_column(columns):
    net_candidates = [
        "net sales", "net amount", "merchant net payout", "net payout", "net", "total payout", "payout", "net total", "merchant payout"
    ]
    
    for c in columns:
        cl = str(c).strip().lower()
        if cl in net_candidates:
            return c
            
    for c in columns:
        cl = str(c).strip().lower()
        if "net" in cl or "payout" in cl:
            return c
            
    # Fallback to gross sales if net sales is not present
    for c in columns:
        cl = str(c).strip().lower()
        if "gross" in cl or "sales" in cl or "amount" in cl or "total" in cl:
            return c
            
    return None

# Parse numeric values and sum sales
def parse_currency_sum(series):
    if series is None or series.empty:
        return 0.0
    s_clean = series.astype(str).str.replace(r"[^\d.-]", "", regex=True)
    nums = pd.to_numeric(s_clean, errors="coerce").fillna(0.0)
    return float(nums.sum())

def view_csv_data_page():
    st.title("View CSV Data")
    st.markdown("Upload your raw CSV file to perform **VLOOKUP Grab Branch** mapping, filter by Branch, and automatically view **Total Net Sales**.")
    
    uploaded_file = st.file_uploader("Upload CSV File", type=["csv", "xlsx", "xls"])
    
    if uploaded_file is None:
        st.info("Please upload a CSV or Excel file to get started.")
        return
        
    try:
        filename = uploaded_file.name.lower()
        if filename.endswith(".csv"):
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
            
        st.success(f"Successfully loaded `{uploaded_file.name}` ({len(df):,} total rows)")
        
    except Exception as e:
        st.error(f"Error reading file: {e}")
        return

    # Load Grab branch mappings
    grab_map, panda_map = load_grab_branch_mappings()
    
    cols = list(df.columns)
    detected_store_col = detect_store_column(cols)
    detected_net_col = find_net_sales_column(cols)
    
    st.subheader("Store & Net Sales Column Configuration")
    c1, c2 = st.columns(2)
    with c1:
        store_col = st.selectbox(
            "Select Store / Merchant Column:",
            options=cols,
            index=cols.index(detected_store_col) if detected_store_col in cols else 0,
            help="Column containing store/merchant names for VLOOKUP mapping"
        )
    with c2:
        net_sales_col = st.selectbox(
            "Select Net Sales Column:",
            options=cols,
            index=cols.index(detected_net_col) if detected_net_col in cols else 0,
            help="Column containing net sales or payout values"
        )

    # Perform VLOOKUP Branch Mapping
    mapped_df = df.copy()
    mapped_df["Branch"] = mapped_df[store_col].apply(lambda s: vlookup_grab_branch(s, grab_map, panda_map))
    
    # Get List of Detected Branches
    branch_counts = mapped_df["Branch"].value_counts()
    detected_branches = sorted(branch_counts.index.tolist())
    branch_options = ["All"] + detected_branches
    
    st.markdown("---")
    
    # Branch Filter
    st.subheader("Branch Filter")
    selected_branch = st.selectbox(
        "Select Branch to Filter:",
        options=branch_options,
        index=0,
        help="Filter data by mapped Branch"
    )
        
    # Apply Branch filter
    if selected_branch == "All":
        branch_filtered_df = mapped_df
    else:
        branch_filtered_df = mapped_df[mapped_df["Branch"] == selected_branch]

    # Calculate Total Net Sales for the selected branch
    total_net_sales = parse_currency_sum(branch_filtered_df[net_sales_col])

    st.markdown("---")
    st.subheader("Summary Metrics")
    
    m1, m2, m3 = st.columns(3)
    m1.metric(
        label="Selected Branch",
        value=str(selected_branch)
    )
    m2.metric(
        label="Total Rows",
        value=f"{len(branch_filtered_df):,}"
    )
    m3.metric(
        label="Total Net Sales",
        value=f"₱{total_net_sales:,.2f}",
        delta=f"Column: {net_sales_col}"
    )

    st.markdown("---")
    st.subheader("Data Table Preview")
    st.dataframe(branch_filtered_df, use_container_width=True, height=450)
    
    # Download Button
    csv_buffer = io.StringIO()
    branch_filtered_df.to_csv(csv_buffer, index=False)
    
    st.download_button(
        label="Download Filtered CSV",
        data=csv_buffer.getvalue().encode("utf-8"),
        file_name=f"View_CSV_Export_{selected_branch}.csv",
        mime="text/csv",
        type="primary",
        use_container_width=True
    )

if __name__ == "__main__":
    view_csv_data_page()
