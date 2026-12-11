import streamlit as st
import pandas as pd
import os
import io
import openpyxl
import base64
import json
import re
import unicodedata
from openpyxl.utils import get_column_letter

# Helper function to normalize strings for robust mapping
def normalize_name(val):
    if val is None or pd.isna(val):
        return ""
    s = str(val)
    # Remove BOM, 'Â', non-breaking spaces (\xa0, \u00a0, \xc2\xa0)
    s = s.replace('\ufeff', '').replace('Â', '').replace('\xa0', ' ')
    # Normalize unicode (NFKD)
    s = unicodedata.normalize('NFKD', s)
    # Replace en-dashes, em-dashes, and special dash characters with standard hyphen '-'
    s = re.sub(r'[\u2013\u2014\u2015\u2212]', '-', s)
    # Lowercase and strip
    s = s.lower().strip()
    # Collapse consecutive whitespace
    s = re.sub(r'\s+', ' ', s)
    return s

# Robust branch lookup with substring and keyword location fallback
def lookup_branch(store_name, branch_map):
    if not store_name or pd.isna(store_name):
        return "Unassigned"
    norm = normalize_name(store_name)
    if not norm:
        return "Unassigned"
        
    # 1. Direct match in mapping dictionary
    if norm in branch_map:
        return branch_map[norm]
        
    # 2. Substring match
    for key_norm, branch in branch_map.items():
        if key_norm and (key_norm in norm or norm in key_norm):
            return branch
            
    # 3. Keyword location fallback
    if "caloocan" in norm:
        return "Caloocan City"
    if any(k in norm for k in ["balibago", "angeles", "mabalacat", "jumbo jenra"]):
        return "Angeles City"
    if any(k in norm for k in ["san fernando", "fernando"]):
        return "San Fernando City"
    if any(k in norm for k in ["quezon city", "quezon", "qc"]):
        return "Quezon City"

    return "Unassigned"

# Helper function to convert image file to base64 data URI for standalone HTML embedding
def get_image_base64(img_path):
    if os.path.exists(img_path):
        try:
            with open(img_path, "rb") as f:
                encoded = base64.b64encode(f.read()).decode()
                ext = img_path.split('.')[-1].lower()
                mime = "image/png" if ext == "png" else "image/jpeg"
                return f"data:{mime};base64,{encoded}"
        except Exception:
            return ""
    return ""

# Robust date column detection for Grab and FoodPanda CSV files
def find_date_column(columns):
    # Priority 1: Exact / Primary order date column matches
    for c in columns:
        cl = c.lower().strip()
        if cl in ['order date', 'order_date', 'transaction date', 'transaction_date', 'date', 'created_at', 'created at', 'date_created']:
            return c
            
    # Priority 2: Contains order date or transaction date
    for c in columns:
        cl = c.lower().strip()
        if any(k in cl for k in ['order date', 'transaction date', 'date created', 'order_time']):
            return c
            
    # Priority 3: Contains 'date' but exclude payout/settlement/delivery/update/modified
    for c in columns:
        cl = c.lower().strip()
        if 'date' in cl and not any(k in cl for k in ['payout', 'settlement', 'delivery', 'update', 'modified', 'paid']):
            return c
            
    # Priority 4: Fallback any column with 'date'
    for c in columns:
        cl = c.lower().strip()
        if 'date' in cl:
            return c
            
    return None

# Smart date parser reliably detecting MM/DD/YYYY vs DD/MM/YYYY vs ISO format
def parse_date_series(series):
    if series is None or series.empty:
        return series
    s_clean = series.astype(str).str.strip()
    
    # 1. Inspect date string tokens to check for unambiguous numbers (> 12)
    sample_values = s_clean.dropna().head(100)
    has_day_first_clue = False
    has_month_first_clue = False
    
    for val in sample_values:
        match = re.match(r'^(\d{1,4})[/\-](\d{1,4})[/\-](\d{1,4})', str(val))
        if match:
            g1, g2 = int(match.group(1)), int(match.group(2))
            if g1 > 1000:
                break
            if g1 > 12:
                has_day_first_clue = True
                break
            if g2 > 12:
                has_month_first_clue = True
                break

    if has_day_first_clue:
        return pd.to_datetime(s_clean, dayfirst=True, format='mixed', errors='coerce')
    if has_month_first_clue:
        return pd.to_datetime(s_clean, dayfirst=False, format='mixed', errors='coerce')

    # 2. Compare candidate dayfirst vs monthfirst parsings when all numbers <= 12
    p_dayfirst = pd.to_datetime(s_clean, dayfirst=True, format='mixed', errors='coerce')
    p_monthfirst = pd.to_datetime(s_clean, dayfirst=False, format='mixed', errors='coerce')

    valid_df = p_dayfirst.dropna()
    valid_mf = p_monthfirst.dropna()

    if not valid_df.empty and not valid_mf.empty:
        months_df = valid_df.dt.month.nunique()
        months_mf = valid_mf.dt.month.nunique()
        days_df = valid_df.dt.day.nunique()
        days_mf = valid_mf.dt.day.nunique()

        # In realistic transactions exported for 1-2 months:
        # monthfirst falsely turns days 1..12 into 12 distinct months with only 1 day.
        if months_mf > months_df and days_df > days_mf:
            return p_dayfirst
        if months_df > months_mf and days_mf > days_df:
            return p_monthfirst

        # In the Philippines (Grab & Foodpanda CSVs), default standard is DD/MM/YYYY
        return p_dayfirst

    if p_dayfirst.notna().sum() >= p_monthfirst.notna().sum():
        return p_dayfirst
    return p_monthfirst

# Load branch mappings from mapping/mapping proj.csv if available
# Extract formatted Month Year string (e.g., "September 2026") from date value
def extract_month_key(dt_val):
    if dt_val is None or pd.isna(dt_val):
        return None
    try:
        month_names = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                      5: 'May', 6: 'June', 7: 'July', 8: 'August',
                      9: 'September', 10: 'October', 11: 'November', 12: 'December'}
        return f"{month_names[dt_val.month]} {dt_val.year}"
    except Exception:
        return None

# Get chronologically sorted list of unique months present in a dataframe
def get_available_months(df, date_col):
    if df is None or df.empty or date_col not in df.columns:
        return []
    try:
        valid_dates = pd.to_datetime(df[date_col].dropna(), errors='coerce').dropna()
        if valid_dates.empty:
            return []
        periods = sorted(valid_dates.dt.to_period('M').unique())
        month_names = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                      5: 'May', 6: 'June', 7: 'July', 8: 'August',
                      9: 'September', 10: 'October', 11: 'November', 12: 'December'}
        return [f"{month_names[p.month]} {p.year}" for p in periods]
    except Exception:
        return []

# Chronologically sort a list of formatted Month Year strings (e.g. ['July 2026', 'August 2026'])
def sort_month_keys_chronologically(month_keys):
    if not month_keys:
        return []
    def parse_key(m_str):
        try:
            return pd.to_datetime(m_str, format='%B %Y')
        except Exception:
            return pd.Timestamp.min
    unique_keys = list(dict.fromkeys(month_keys))
    return sorted(unique_keys, key=parse_key)


def load_branch_mappings():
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
            st.warning(f"Note: Could not load branch mapping file: {e}")
            
    return grab_map, panda_map

# Helper to process Grab uploaded CSV files
def process_grab_data(uploaded_files, grab_branch_map):
    if not uploaded_files:
        return None, None, None, None
        
    dfs = []
    for file in uploaded_files:
        try:
            temp_df = pd.read_csv(file)
            dfs.append(temp_df)
        except Exception:
            pass
    if not dfs:
        return None, None, None, None
        
    df = pd.concat(dfs, ignore_index=True)
    date_col = find_date_column(df.columns)
    merchant_col, net_sales_col = None, None
    
    for col in df.columns:
        col_lower = col.lower()
        if any(x in col_lower for x in ['merchant', 'restaurant', 'store']):
            merchant_col = col

    for c in df.columns:
        col_lower = c.lower()
        if 'net' in col_lower and 'sales' in col_lower:
            net_sales_col = c
            break
    if not net_sales_col:
        for c in df.columns:
            if 'net' in c.lower():
                net_sales_col = c
                break
    if not net_sales_col:
        for c in df.columns:
            if 'gross' in c.lower() and 'sales' in c.lower():
                net_sales_col = c
                break
    if not net_sales_col:
        for c in df.columns:
            if any(x in c.lower() for x in ['sales', 'amount', 'total sales', 'total']):
                net_sales_col = c
                break
            
    if date_col and merchant_col and net_sales_col:
        df[date_col] = parse_date_series(df[date_col])
        df[net_sales_col] = pd.to_numeric(df[net_sales_col], errors='coerce')
        
        def get_week(val):
            if pd.isna(val):
                return None
            try:
                day = val.day
                if day <= 7: return "Week 1"
                elif day <= 14: return "Week 2"
                elif day <= 21: return "Week 3"
                else: return "Week 4"
            except Exception:
                return None
            
        df['Week'] = df[date_col].apply(get_week)
        df['Month_Year'] = df[date_col].apply(extract_month_key)
        df['Branch'] = df[merchant_col].apply(lambda x: lookup_branch(x, grab_branch_map))
        return df, date_col, merchant_col, net_sales_col
        
    return None, None, None, None

# Helper to process FoodPanda uploaded CSV file
def process_panda_data(uploaded_file, panda_branch_map):
    if uploaded_file is None:
        return None, None, None, None, None
        
    try:
        if isinstance(uploaded_file, list):
            if len(uploaded_file) == 0: return None, None, None, None, None
            df_panda = pd.concat([pd.read_csv(f) for f in uploaded_file], ignore_index=True)
        else:
            df_panda = pd.read_csv(uploaded_file)
    except Exception:
        return None, None, None, None, None
        
    date_col_panda = find_date_column(df_panda.columns)
    outlet_col, sales_col_panda, orders_col = None, None, None
    
    for c in df_panda.columns:
        col_lower = c.lower()
        if any(x in col_lower for x in ['outlet', 'store', 'location']):
            outlet_col = c
            
    for c in df_panda.columns:
        col_lower = c.lower()
        if 'net' in col_lower and 'sales' in col_lower:
            sales_col_panda = c
            break
    if not sales_col_panda:
        for c in df_panda.columns:
            if 'net' in c.lower():
                sales_col_panda = c
                break
    if not sales_col_panda:
        for c in df_panda.columns:
            if 'gross' in c.lower() and 'sales' in c.lower():
                sales_col_panda = c
                break
    if not sales_col_panda:
        for c in df_panda.columns:
            if any(x in c.lower() for x in ['sales', 'amount', 'total sales']):
                sales_col_panda = c
                break

    for c in df_panda.columns:
        if 'orders' in c.lower() and 'count' in c.lower():
            orders_col = c
            break
    if not orders_col:
        for c in df_panda.columns:
            if 'orders' in c.lower():
                orders_col = c
                break
    if not orders_col:
        for c in df_panda.columns:
            if any(x in c.lower() for x in ['count', 'transactions']):
                orders_col = c
                break

    if date_col_panda and outlet_col and sales_col_panda and orders_col:
        df_panda[date_col_panda] = parse_date_series(df_panda[date_col_panda])
        df_panda[sales_col_panda] = pd.to_numeric(df_panda[sales_col_panda], errors='coerce')
        df_panda[orders_col] = pd.to_numeric(df_panda[orders_col], errors='coerce')
        
        def get_week(val):
            if pd.isna(val):
                return None
            try:
                day = val.day
                if day <= 7: return "Week 1"
                elif day <= 14: return "Week 2"
                elif day <= 21: return "Week 3"
                else: return "Week 4"
            except Exception:
                return None
            
        df_panda['Week'] = df_panda[date_col_panda].apply(get_week)
        df_panda['Month_Year'] = df_panda[date_col_panda].apply(extract_month_key)
        df_panda['Branch'] = df_panda[outlet_col].apply(lambda x: lookup_branch(x, panda_branch_map))
        return df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col
        
    return None, None, None, None, None

# Build raw store-level Grab summary dataframe with optional selected_month filter
def build_raw_grab_summary(df, date_col, merchant_col, net_sales_col, selected_month=None):
    if df is None or df.empty or date_col not in df.columns:
        return pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])

    df_work = df.copy()
    if 'Month_Year' not in df_work.columns:
        df_work['Month_Year'] = df_work[date_col].apply(extract_month_key)

    if selected_month and selected_month != "ALL" and selected_month != "All Months (Separate Tables per Month)":
        df_work = df_work[df_work['Month_Year'] == selected_month]

    if df_work.empty:
        return pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])

    month_names = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                  5: 'May', 6: 'June', 7: 'July', 8: 'August',
                  9: 'September', 10: 'October', 11: 'November', 12: 'December'}
    valid_months = df_work[date_col].dt.month.dropna()
    month_name = month_names[int(valid_months.mode()[0])] if not valid_months.empty else "Month"
    if selected_month and selected_month not in ["ALL", "All Months (Separate Tables per Month)"]:
        month_name = selected_month.split()[0]
    
    pivot_sales = df_work.pivot_table(index=[merchant_col, 'Branch'], columns='Week', values=net_sales_col, aggfunc='sum', fill_value=0)
    
    df_count = df_work.copy()
    df_count['trans_cnt'] = 1
    pivot_trans = df_count.pivot_table(index=[merchant_col, 'Branch'], columns='Week', values='trans_cnt', aggfunc='sum', fill_value=0)
    
    week_order = ['Week 1', 'Week 2', 'Week 3', 'Week 4']
    existing_weeks = [w for w in week_order if w in pivot_sales.columns]
    
    res = pd.DataFrame(index=pivot_sales.index)
    for w in existing_weeks:
        res[f"{month_name} {w}"] = pivot_sales[w]
        
    if existing_weeks:
        res['Total Net Sales'] = res[[f"{month_name} {w}" for w in existing_weeks]].sum(axis=1)
        res['Total Transactions'] = pivot_trans[[w for w in existing_weeks if w in pivot_trans.columns]].sum(axis=1).astype(int)
    else:
        res['Total Net Sales'] = 0
        res['Total Transactions'] = 0
        
    res = res.sort_values('Total Net Sales', ascending=False).reset_index()
    cols = ['Branch', merchant_col] + [f"{month_name} {w}" for w in existing_weeks] + ['Total Net Sales', 'Total Transactions']
    res = res[cols]
    res.rename(columns={merchant_col: 'Merchant'}, inplace=True)
    return res

# Build raw store-level FoodPanda summary dataframe with optional selected_month filter
def build_raw_panda_summary(df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col, selected_month=None):
    if df_panda is None or df_panda.empty or date_col_panda not in df_panda.columns:
        return pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])

    df_work = df_panda.copy()
    if 'Month_Year' not in df_work.columns:
        df_work['Month_Year'] = df_work[date_col_panda].apply(extract_month_key)

    if selected_month and selected_month != "ALL" and selected_month != "All Months (Separate Tables per Month)":
        df_work = df_work[df_work['Month_Year'] == selected_month]

    if df_work.empty:
        return pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])

    month_names = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                  5: 'May', 6: 'June', 7: 'July', 8: 'August',
                  9: 'September', 10: 'October', 11: 'November', 12: 'December'}
    valid_months = df_work[date_col_panda].dt.month.dropna()
    month_name = month_names[int(valid_months.mode()[0])] if not valid_months.empty else "Month"
    if selected_month and selected_month not in ["ALL", "All Months (Separate Tables per Month)"]:
        month_name = selected_month.split()[0]
    
    pivot_sales = df_work.pivot_table(index=[outlet_col, 'Branch'], columns='Week', values=sales_col_panda, aggfunc='sum', fill_value=0)
    pivot_orders = df_work.pivot_table(index=[outlet_col, 'Branch'], columns='Week', values=orders_col, aggfunc='sum', fill_value=0)
    
    week_order = ['Week 1', 'Week 2', 'Week 3', 'Week 4']
    existing_weeks = [w for w in week_order if w in pivot_sales.columns]
    
    res = pd.DataFrame(index=pivot_sales.index)
    for w in existing_weeks:
        res[f"{month_name} {w}"] = pivot_sales[w]
        
    if existing_weeks:
        res['Total Net Sales'] = res[[f"{month_name} {w}" for w in existing_weeks]].sum(axis=1)
        res['Total Transactions'] = pivot_orders[[w for w in existing_weeks if w in pivot_orders.columns]].sum(axis=1).astype(int)
    else:
        res['Total Net Sales'] = 0
        res['Total Transactions'] = 0
        
    res = res.sort_values('Total Net Sales', ascending=False).reset_index()
    cols = ['Branch', outlet_col] + [f"{month_name} {w}" for w in existing_weeks] + ['Total Net Sales', 'Total Transactions']
    res = res[cols]
    res.rename(columns={outlet_col: 'Outlet Name'}, inplace=True)
    return res

# Helper to build Grab summary table with Branch column, optional selected_month filter, and Overall Total row
def build_grab_summary_table(df, date_col, merchant_col, net_sales_col, selected_branch, selected_month=None):
    if df is None or df.empty:
        return pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])
        
    if selected_branch != "ALL":
        filtered = df[df['Branch'] == selected_branch]
    else:
        filtered = df.copy()
        
    if filtered.empty:
        return pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])
        
    res = build_raw_grab_summary(filtered, date_col, merchant_col, net_sales_col, selected_month=selected_month)
    
    if res.empty:
        return pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])

    total_row = {'Branch': 'Overall Total', 'Merchant': 'All Stores'}
    for c in res.columns:
        if c not in ['Branch', 'Merchant']:
            total_row[c] = res[c].sum()
            
    df_total_row = pd.DataFrame([total_row])
    final_table = pd.concat([res, df_total_row], ignore_index=True)
    return final_table

# Helper to build FoodPanda summary table with Branch column, optional selected_month filter, and Overall Total row
def build_panda_summary_table(df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col, selected_branch, selected_month=None):
    if df_panda is None or df_panda.empty:
        return pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])
        
    if selected_branch != "ALL":
        filtered = df_panda[df_panda['Branch'] == selected_branch]
    else:
        filtered = df_panda.copy()
        
    if filtered.empty:
        return pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])
        
    res = build_raw_panda_summary(filtered, date_col_panda, outlet_col, sales_col_panda, orders_col, selected_month=selected_month)
    
    if res.empty:
        return pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])

    total_row = {'Branch': 'Overall Total', 'Outlet Name': 'All Stores'}
    for c in res.columns:
        if c not in ['Branch', 'Outlet Name']:
            total_row[c] = res[c].sum()
            
    df_total_row = pd.DataFrame([total_row])
    final_table = pd.concat([res, df_total_row], ignore_index=True)
    return final_table

# Generate Single Sheet Combined Excel Workbook (.xlsx)
def generate_single_sheet_excel_bytes(grab_tbl, panda_tbl, selected_branch, sheet_title="Grab & FoodPanda Summary"):
    wb = openpyxl.Workbook()
    ws = wb.active
    clean_title = re.sub(r'[\\/*?:\[\]]', '', str(sheet_title))[:31].strip() or "Summary"
    ws.title = clean_title
    ws.views.sheetView[0].showGridLines = True
    
    header_font = openpyxl.styles.Font(bold=True, color="FFFFFF", size=11)
    tot_font = openpyxl.styles.Font(bold=True, size=11)
    center_align = openpyxl.styles.Alignment(horizontal="center", vertical="center")
    
    # 1. Write Grab Summary Table (Cols 1..N)
    g_cols = list(grab_tbl.columns) if grab_tbl is not None else ['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions']
    grab_header_fill = openpyxl.styles.PatternFill("solid", fgColor="008577") # Grab Teal theme
    g_tot_fill = openpyxl.styles.PatternFill("solid", fgColor="E0F2F1")
    
    for c_idx, col_name in enumerate(g_cols, start=1):
        cell = ws.cell(row=1, column=c_idx, value=col_name)
        cell.font = header_font
        cell.fill = grab_header_fill
        cell.alignment = center_align
        
    g_start_row = 2
    if grab_tbl is not None and not grab_tbl.empty:
        for r_idx, row_data in grab_tbl.iterrows():
            c_row = g_start_row + r_idx
            is_total_row = (row_data.get('Branch') == 'Overall Total')
            for c_idx, val in enumerate(row_data, start=1):
                cell = ws.cell(row=c_row, column=c_idx, value=val)
                cell.alignment = center_align
                if is_total_row:
                    cell.font = tot_font
                    cell.fill = g_tot_fill
                if c_idx >= 3:
                    cell.number_format = '#,##0'
                
    # 2. Write FoodPanda Summary Table (Col = len(g_cols) + 3, leaving 2 empty columns)
    p_cols = list(panda_tbl.columns) if panda_tbl is not None else ['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions']
    p_start_col = len(g_cols) + 3
    panda_header_fill = openpyxl.styles.PatternFill("solid", fgColor="D70F64") # Panda Pink theme
    p_tot_fill = openpyxl.styles.PatternFill("solid", fgColor="FCE4EC")
    
    for c_idx, col_name in enumerate(p_cols, start=p_start_col):
        cell = ws.cell(row=1, column=c_idx, value=col_name)
        cell.font = header_font
        cell.fill = panda_header_fill
        cell.alignment = center_align
        
    p_start_row = 2
    if panda_tbl is not None and not panda_tbl.empty:
        for r_idx, row_data in panda_tbl.iterrows():
            c_row = p_start_row + r_idx
            is_total_row = (row_data.get('Branch') == 'Overall Total')
            for c_idx, val in enumerate(row_data, start=p_start_col):
                cell = ws.cell(row=c_row, column=c_idx, value=val)
                cell.alignment = center_align
                if is_total_row:
                    cell.font = tot_font
                    cell.fill = p_tot_fill
                if c_idx >= p_start_col + 2:
                    cell.number_format = '#,##0'
                
    # Auto-adjust column widths
    for col in ws.columns:
        max_len = max(len(str(cell.value or '')) for cell in col)
        col_letter = get_column_letter(col[0].column)
        ws.column_dimensions[col_letter].width = max(max_len + 4, 14)
        
    excel_buffer = io.BytesIO()
    wb.save(excel_buffer)
    excel_buffer.seek(0)
    return excel_buffer.getvalue()

# Build a single combined side-by-side dataframe with clear MultiIndex headers for full-screen view
def build_combined_side_by_side_preview(grab_tbl, panda_tbl):
    g_formatted = grab_tbl.copy() if grab_tbl is not None and not grab_tbl.empty else pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])
    for c in g_formatted.columns:
        if c not in ['Branch', 'Merchant']:
            g_formatted[c] = g_formatted[c].apply(lambda x: f"{int(round(x)):,}" if pd.notna(x) and str(x) != '' else "")
            
    p_formatted = panda_tbl.copy() if panda_tbl is not None and not panda_tbl.empty else pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])
    for c in p_formatted.columns:
        if c not in ['Branch', 'Outlet Name']:
            p_formatted[c] = p_formatted[c].apply(lambda x: f"{int(round(x)):,}" if pd.notna(x) and str(x) != '' else "")

    max_len = max(len(g_formatted), len(p_formatted), 1)
    
    if len(g_formatted) < max_len:
        pad_g = pd.DataFrame({col: [''] * (max_len - len(g_formatted)) for col in g_formatted.columns})
        g_formatted = pd.concat([g_formatted, pad_g], ignore_index=True)
        
    if len(p_formatted) < max_len:
        pad_p = pd.DataFrame({col: [''] * (max_len - len(p_formatted)) for col in p_formatted.columns})
        p_formatted = pd.concat([p_formatted, pad_p], ignore_index=True)
        
    blank_cols = pd.DataFrame({'  ': [''] * max_len, '   ': [''] * max_len})
    
    # Create clear MultiIndex headers: "GRAB SUMMARY" vs "FOODPANDA SUMMARY"
    g_tuples = [("GRAB SUMMARY", col) for col in g_formatted.columns]
    b_tuples = [(" ", col) for col in blank_cols.columns]
    p_tuples = [("FOODPANDA SUMMARY", col) for col in p_formatted.columns]
    
    g_formatted.columns = pd.MultiIndex.from_tuples(g_tuples)
    blank_cols.columns = pd.MultiIndex.from_tuples(b_tuples)
    p_formatted.columns = pd.MultiIndex.from_tuples(p_tuples)
    
    combined_df = pd.concat([g_formatted, blank_cols, p_formatted], axis=1).fillna('')
    return combined_df

# Helper to generate CSV bytes for side-by-side single sheet report
def generate_combined_csv_bytes(grab_table, panda_table, selected_branch):
    g_formatted = grab_table.copy() if grab_table is not None and not grab_table.empty else pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])
    for c in g_formatted.columns:
        if c not in ['Branch', 'Merchant']:
            g_formatted[c] = g_formatted[c].apply(lambda x: f"{int(round(x)):,}" if pd.notna(x) and str(x) != '' else "")
            
    p_formatted = panda_table.copy() if panda_table is not None and not panda_table.empty else pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])
    for c in p_formatted.columns:
        if c not in ['Branch', 'Outlet Name']:
            p_formatted[c] = p_formatted[c].apply(lambda x: f"{int(round(x)):,}" if pd.notna(x) and str(x) != '' else "")
            
    max_len = max(len(g_formatted), len(p_formatted), 1)
    
    if len(g_formatted) < max_len:
        pad_g = pd.DataFrame({col: [''] * (max_len - len(g_formatted)) for col in g_formatted.columns})
        g_formatted = pd.concat([g_formatted, pad_g], ignore_index=True)
        
    if len(p_formatted) < max_len:
        pad_p = pd.DataFrame({col: [''] * (max_len - len(p_formatted)) for col in p_formatted.columns})
        p_formatted = pd.concat([p_formatted, pad_p], ignore_index=True)
        
    blank_cols = pd.DataFrame({' ': [''] * max_len, '  ': [''] * max_len})
    
    combined_df = pd.concat([g_formatted, blank_cols, p_formatted], axis=1).fillna('')
    
    csv_header = f"Filter by Branch: {selected_branch}\n\n"
    csv_body = combined_df.to_csv(index=False)
    return (csv_header + csv_body).encode('utf-8')

# Generate Executive Interactive HTML Web Page (.html) bytes
def generate_interactive_html_report_bytes(
    grab_raw_df=None,
    panda_raw_df=None,
    g_date='Date',
    p_date='Date',
    g_merch='Merchant',
    p_outlet='Outlet Name',
    g_sales='Net Sales',
    p_sales='Net Sales',
    p_orders='Orders',
    report_mode='COMBINED',
    initial_branch='ALL',
    initial_month='ALL'
):
    from createReport import get_image_base64, build_raw_grab_summary, build_raw_panda_summary, get_available_months

    def sort_month_keys_chronologically(month_keys):
        if not month_keys:
            return []
        def parse_key(m_str):
            try:
                return pd.to_datetime(m_str, format='%B %Y')
            except Exception:
                return pd.Timestamp.min
        unique_keys = list(dict.fromkeys(month_keys))
        return sorted(unique_keys, key=parse_key)

    g_months = get_available_months(grab_raw_df, g_date) if (report_mode in ['COMBINED', 'GRAB'] and grab_raw_df is not None) else []
    p_months = get_available_months(panda_raw_df, p_date) if (report_mode in ['COMBINED', 'PANDA'] and panda_raw_df is not None) else []
    all_months = sort_month_keys_chronologically(g_months + p_months)
    
    if not all_months:
        all_months = ["Summary"]
        
    months_data = {}
    all_branches_set = set()
    
    for m in all_months:
        m_filter = None if m == "Summary" else m
        g_sub = build_raw_grab_summary(grab_raw_df, g_date, g_merch, g_sales, selected_month=m_filter) if (report_mode in ['COMBINED', 'GRAB'] and grab_raw_df is not None) else pd.DataFrame()
        p_sub = build_raw_panda_summary(panda_raw_df, p_date, p_outlet, p_sales, p_orders, selected_month=m_filter) if (report_mode in ['COMBINED', 'PANDA'] and panda_raw_df is not None) else pd.DataFrame()
        
        if 'Branch' in g_sub.columns and not g_sub.empty:
            all_branches_set.update(g_sub['Branch'].dropna().unique())
        if 'Branch' in p_sub.columns and not p_sub.empty:
            all_branches_set.update(p_sub['Branch'].dropna().unique())
            
        months_data[m] = {
            'g_cols': list(g_sub.columns) if not g_sub.empty else [],
            'g_records': g_sub.to_dict(orient="records") if not g_sub.empty else [],
            'p_cols': list(p_sub.columns) if not p_sub.empty else [],
            'p_records': p_sub.to_dict(orient="records") if not p_sub.empty else []
        }
        
    all_branches = sorted(list(all_branches_set))
    if 'Unassigned' in all_branches:
        all_branches.remove('Unassigned')
        all_branches.append('Unassigned')
        
    logo_b64 = get_image_base64(os.path.join("images", "CloudKitchen.jpg"))
    grab_b64 = get_image_base64(os.path.join("images", "grab.jpg"))
    panda_b64 = get_image_base64(os.path.join("images", "foodpanda.jpg"))

    header_logo_html = f'<img src="{logo_b64}" class="logo-img" alt="CloudKitchen Admin Tool" />' if logo_b64 else '<span class="logo-text">CloudKitchen Admin Tool</span>'
    grab_logo_html = f'<img src="{grab_b64}" class="card-icon" alt="Grab" />' if grab_b64 else ''
    panda_logo_html = f'<img src="{panda_b64}" class="card-icon" alt="FoodPanda" />' if panda_b64 else ''

    grab_mini_logo_html = f'<img src="{grab_b64}" class="mini-icon" alt="Grab" />' if grab_b64 else ''
    panda_mini_logo_html = f'<img src="{panda_b64}" class="mini-icon" alt="FoodPanda" />' if panda_b64 else ''

    month_subtitle_suffix = f" • {initial_month}" if initial_month != "ALL" and initial_month != "All Months (Separate Tables per Month)" else ""

    if report_mode == 'GRAB':
        page_title = f"CloudKitchen Admin Tool - Grab Executive Sales Summary Report{month_subtitle_suffix}"
        header_title = "CloudKitchen Admin Tool - Grab Executive Summary Report"
        header_subtitle = f"Interactive Grab Branch & Merchant Sales Summary{month_subtitle_suffix}"
        badge_html = f'<span style="background: rgba(0, 133, 119, 0.2); color: #2dd4bf; border: 1px solid #008577; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; gap: 6px;">{grab_mini_logo_html} Grab Only</span>'
    elif report_mode == 'PANDA':
        page_title = f"CloudKitchen Admin Tool - FoodPanda Executive Sales Summary Report{month_subtitle_suffix}"
        header_title = "CloudKitchen Admin Tool - FoodPanda Executive Summary Report"
        header_subtitle = f"Interactive FoodPanda Branch & Outlet Sales Summary{month_subtitle_suffix}"
        badge_html = f'<span style="background: rgba(215, 15, 100, 0.2); color: #f472b6; border: 1px solid #d70f64; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; gap: 6px;">{panda_mini_logo_html} FoodPanda Only</span>'
    else:
        page_title = f"CloudKitchen Admin Tool - Executive Sales Summary Report{month_subtitle_suffix}"
        header_title = "CloudKitchen Admin Tool - Executive Summary Report"
        header_subtitle = f"Interactive Consolidated Grab & FoodPanda Branch Sales Summary{month_subtitle_suffix}"
        badge_html = '<span style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.4); padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; gap: 6px;">Consolidated Report</span>'

    branch_options_html = "".join([f'<option value="{b}"{" selected" if b == initial_branch else ""}>{b}</option>' for b in all_branches])
    all_selected = " selected" if (initial_branch == "ALL" or initial_branch not in all_branches) else ""

    month_options_html = "".join([f'<option value="{m}"{" selected" if m == initial_month else ""}>{m} Only</option>' for m in all_months])
    month_filter_html = f"""
            <div class="filter-group" style="background: rgba(56, 189, 248, 0.08); padding: 4px 10px; border-radius: 8px; border: 1px solid rgba(56, 189, 248, 0.3);">
                <label for="monthSelect" style="color: #38bdf8; font-weight: 700;">Month View:</label>
                <select id="monthSelect" class="filter-select" onchange="renderReport()">
                    <option value="ALL"{" selected" if initial_month in ["ALL", "All Months (Separate Tables per Month)"] or initial_month not in all_months else ""}>View All Months in 1 Display (Multi-Table)</option>
                    {month_options_html}
                </select>
            </div>
    """ if len(all_months) > 1 else ""

    view_filter_html = """
            <div class="filter-group">
                <label for="viewSelect">View:</label>
                <select id="viewSelect" class="filter-select" onchange="renderReport()">
                    <option value="BOTH">Both Tables (Default)</option>
                    <option value="GRAB">Grab Only</option>
                    <option value="PANDA">FoodPanda Only</option>
                </select>
            </div>
    """ if report_mode == "COMBINED" else ""

    months_data_json = json.dumps(months_data)
    all_months_json = json.dumps(all_months)

    html_content = f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{page_title}</title>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
    <style>
        :root {{
            --bg-color: #0f172a;
            --card-bg: #1e293b;
            --text-main: #f8fafc;
            --text-muted: #94a3b8;
            --grab-theme: #008577;
            --panda-theme: #d70f64;
            --border-color: #334155;
        }}
        * {{ box-sizing: border-box; margin: 0; padding: 0; }}
        body {{
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
            background-color: var(--bg-color);
            color: var(--text-main);
            padding: 28px;
            line-height: 1.5;
        }}
        .header {{
            background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
            border: 1px solid var(--border-color);
            border-radius: 14px;
            padding: 20px 26px;
            margin-bottom: 24px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-wrap: wrap;
            gap: 16px;
            box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.4);
        }}
        .header-left {{
            display: flex;
            align-items: center;
            gap: 16px;
        }}
        .logo-img {{
            height: 48px;
            width: auto;
            border-radius: 8px;
            object-fit: contain;
        }}
        .logo-text {{
            font-size: 32px;
        }}
        .header-title h1 {{
            font-size: 22px;
            font-weight: 800;
            color: #ffffff;
            letter-spacing: -0.5px;
        }}
        .header-title p {{
            font-size: 13px;
            color: var(--text-muted);
            margin-top: 2px;
        }}
        .controls-box {{
            display: flex;
            gap: 16px;
            align-items: center;
            flex-wrap: wrap;
        }}
        .filter-group {{
            display: flex;
            align-items: center;
            gap: 8px;
        }}
        .filter-group label {{
            font-size: 13px;
            font-weight: 600;
            color: var(--text-muted);
        }}
        .filter-select {{
            background-color: #0f172a;
            color: #ffffff;
            border: 1px solid var(--border-color);
            padding: 9px 16px;
            border-radius: 8px;
            font-size: 13px;
            font-weight: 600;
            outline: none;
            cursor: pointer;
            transition: all 0.2s ease;
        }}
        .filter-select:hover, .filter-select:focus {{
            border-color: #38bdf8;
            box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.2);
        }}

        /* GRAND CONSOLIDATED BANNER */
        .grand-banner {{
            background: linear-gradient(135deg, rgba(30, 41, 59, 0.9) 0%, rgba(15, 23, 42, 0.9) 100%);
            border: 1.5px solid rgba(56, 189, 248, 0.4);
            border-radius: 14px;
            padding: 20px 24px;
            margin-bottom: 28px;
            box-shadow: 0 10px 30px -5px rgba(0, 0, 0, 0.5);
        }}
        .grand-banner-header {{
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 16px;
            flex-wrap: wrap;
            gap: 10px;
        }}
        .grand-banner-title {{
            font-size: 16px;
            font-weight: 800;
            color: #38bdf8;
            display: flex;
            align-items: center;
            gap: 8px;
            text-transform: uppercase;
            letter-spacing: 0.5px;
        }}
        .grand-banner-badge {{
            background: rgba(56, 189, 248, 0.15);
            color: #38bdf8;
            border: 1px solid rgba(56, 189, 248, 0.3);
            padding: 3px 10px;
            border-radius: 12px;
            font-size: 12px;
            font-weight: 700;
        }}

        /* MONTH SECTION STYLES */
        .month-section {{
            margin-bottom: 36px;
            background: rgba(15, 23, 42, 0.5);
            border: 1px solid rgba(51, 65, 85, 0.8);
            border-radius: 16px;
            padding: 22px;
            box-shadow: 0 12px 30px -8px rgba(0, 0, 0, 0.5);
        }}
        .month-section-header {{
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding-bottom: 16px;
            margin-bottom: 18px;
            border-bottom: 1px solid var(--border-color);
            flex-wrap: wrap;
            gap: 10px;
        }}
        .month-title {{
            display: flex;
            align-items: center;
            gap: 10px;
        }}
        .month-title h2 {{
            font-size: 18px;
            font-weight: 800;
            color: #ffffff;
            letter-spacing: -0.3px;
        }}
        .month-badge {{
            background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);
            color: #ffffff;
            padding: 4px 14px;
            border-radius: 20px;
            font-size: 12px;
            font-weight: 700;
            letter-spacing: 0.5px;
            box-shadow: 0 2px 8px rgba(2, 132, 199, 0.4);
        }}

        /* SUMMARY METRICS SECTION */
        .summary-metrics-container {{
            margin-bottom: 20px;
        }}
        .primary-metrics {{
            display: grid;
            gap: 16px;
            margin-bottom: 16px;
        }}
        .metric-box {{
            background-color: var(--card-bg);
            border: 1px solid var(--border-color);
            border-radius: 12px;
            padding: 16px 20px;
            box-shadow: 0 4px 15px rgba(0, 0, 0, 0.2);
            transition: transform 0.2s ease, border-color 0.2s ease;
        }}
        .metric-box:hover {{
            transform: translateY(-2px);
            border-color: #475569;
        }}
        .metric-box label {{
            font-size: 12px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: var(--text-muted);
            display: flex;
            align-items: center;
            gap: 6px;
        }}
        .metric-box .val {{
            font-size: 24px;
            font-weight: 800;
            color: #38bdf8;
            margin-top: 6px;
        }}
        .grab-metric-box {{
            border-left: 4px solid #008577;
        }}
        .grab-val {{
            color: #2dd4bf !important;
        }}
        .panda-metric-box {{
            border-left: 4px solid #d70f64;
        }}
        .panda-val {{
            color: #f472b6 !important;
        }}

        .weekly-metrics-section-title {{
            font-size: 13px;
            font-weight: 700;
            color: var(--text-muted);
            text-transform: uppercase;
            letter-spacing: 0.5px;
            margin: 12px 0 10px 0;
            display: flex;
            align-items: center;
            gap: 6px;
        }}
        .weekly-metrics-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
            gap: 12px;
            margin-bottom: 8px;
        }}
        .weekly-metric-card {{
            background: linear-gradient(135deg, #1e293b 0%, #172033 100%);
            border: 1px solid var(--border-color);
            border-radius: 10px;
            padding: 12px 16px;
            box-shadow: 0 3px 10px rgba(0, 0, 0, 0.15);
        }}
        .wm-title {{
            font-size: 11px;
            font-weight: 700;
            color: #94a3b8;
            text-transform: uppercase;
            letter-spacing: 0.4px;
        }}
        .wm-value {{
            font-size: 18px;
            font-weight: 800;
            color: #f8fafc;
            margin: 4px 0 6px 0;
        }}
        .wm-sub {{
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 11px;
            font-weight: 600;
            flex-wrap: wrap;
        }}
        .wm-grab-tag {{
            color: #2dd4bf;
            background: rgba(0, 133, 119, 0.15);
            padding: 2px 6px;
            border-radius: 4px;
            display: inline-flex;
            align-items: center;
            gap: 4px;
        }}
        .wm-panda-tag {{
            color: #f472b6;
            background: rgba(215, 15, 100, 0.15);
            padding: 2px 6px;
            border-radius: 4px;
            display: inline-flex;
            align-items: center;
            gap: 4px;
        }}

        .tables-grid {{
            display: grid;
            gap: 20px;
            align-items: start;
            margin-top: 12px;
        }}
        .card {{
            background-color: var(--card-bg);
            border: 1px solid var(--border-color);
            border-radius: 12px;
            overflow: hidden;
            box-shadow: 0 4px 20px -2px rgba(0, 0, 0, 0.3);
        }}
        .card-header {{
            padding: 14px 20px;
            display: flex;
            align-items: center;
            justify-content: space-between;
        }}
        .card-header h2 {{
            font-size: 14px;
            font-weight: 800;
            letter-spacing: 0.5px;
            display: flex;
            align-items: center;
            gap: 8px;
            text-transform: uppercase;
        }}
        .grab-card .card-header {{
            background: linear-gradient(90deg, #008577 0%, #005c52 100%);
            color: #ffffff;
        }}
        .panda-card .card-header {{
            background: linear-gradient(90deg, #d70f64 0%, #990a46 100%);
            color: #ffffff;
        }}
        .card-icon {{
            height: 22px;
            width: auto;
            border-radius: 4px;
            vertical-align: middle;
        }}
        .mini-icon {{
            height: 16px;
            width: auto;
            border-radius: 3px;
            vertical-align: middle;
        }}
        .tag-icon {{
            height: 12px;
            width: auto;
            border-radius: 2px;
            vertical-align: middle;
        }}
        .table-responsive {{
            overflow-x: auto;
            max-height: 600px;
        }}
        .table-responsive::-webkit-scrollbar {{
            width: 8px;
            height: 8px;
        }}
        .table-responsive::-webkit-scrollbar-thumb {{
            background: #475569;
            border-radius: 4px;
        }}
        .table-responsive::-webkit-scrollbar-track {{
            background: #1e293b;
        }}
        table {{
            width: 100%;
            border-collapse: collapse;
            font-size: 12.5px;
            text-align: center;
            white-space: nowrap;
        }}
        thead th {{
            position: sticky;
            top: 0;
            z-index: 2;
            padding: 10px 12px;
            font-weight: 700;
            font-size: 11.5px;
            text-transform: uppercase;
            letter-spacing: 0.3px;
        }}
        .grab-card thead th {{
            background-color: #005c52;
            color: #ffffff;
            border-bottom: 2px solid #008577;
        }}
        .panda-card thead th {{
            background-color: #990a46;
            color: #ffffff;
            border-bottom: 2px solid #d70f64;
        }}
        tbody td {{
            padding: 9px 12px;
            border-bottom: 1px solid var(--border-color);
            color: #e2e8f0;
        }}
        tbody tr:nth-child(even) {{
            background-color: rgba(255, 255, 255, 0.02);
        }}
        tbody tr:hover {{
            background-color: rgba(255, 255, 255, 0.06);
        }}
        .total-row td {{
            font-weight: 800;
            border-top: 2px solid #475569;
        }}
        .grab-card .total-row td {{
            background-color: #003832 !important;
            color: #ffffff !important;
        }}
        .panda-card .total-row td {{
            background-color: #65092f !important;
            color: #ffffff !important;
        }}
    </style>
</head>
<body>
    <div class="header">
        <div class="header-left">
            {header_logo_html}
            <div class="header-title">
                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                    <h1>{header_title}</h1>
                    {badge_html}
                </div>
                <p>{header_subtitle}</p>
            </div>
        </div>
        <div class="controls-box">
            <div class="filter-group">
                <label for="branchSelect">Branch:</label>
                <select id="branchSelect" class="filter-select" onchange="renderReport()">
                    <option value="ALL"{all_selected}>ALL Branches</option>
                    {branch_options_html}
                </select>
            </div>
            {month_filter_html}
            {view_filter_html}
        </div>
    </div>

    <!-- GRAND CONSOLIDATED SUMMARY BANNER (Shown when multiple months are in view) -->
    <div class="grand-banner" id="grandConsolidatedBanner" style="display: none;">
        <div class="grand-banner-header">
            <div class="grand-banner-title">
                Multi-Month Consolidated Grand Performance
            </div>
            <span class="grand-banner-badge" id="overallMonthsCount">All Months</span>
        </div>
        <div class="primary-metrics" id="grandPrimaryMetrics" style="grid-template-columns: {('1fr 1fr' if report_mode in ['GRAB', 'PANDA'] else 'repeat(4, 1fr)')}; margin-bottom: 0;">
            <div class="metric-box">
                <label id="lblOverallGrandSales">{('Grab Grand Total Sales' if report_mode == 'GRAB' else ('FoodPanda Grand Total Sales' if report_mode == 'PANDA' else 'Grand Total Net Sales'))}</label>
                <div class="val" id="overallGrandSales">₱0</div>
            </div>
            <div class="metric-box">
                <label id="lblOverallGrandTrans">{('Grab Grand Total Trans' if report_mode == 'GRAB' else ('FoodPanda Grand Total Orders' if report_mode == 'PANDA' else 'Grand Total Orders / Transactions'))}</label>
                <div class="val" id="overallGrandTrans">0</div>
            </div>
            {f'''
            <div class="metric-box grab-metric-box" id="boxOverallGrab">
                <label>{grab_mini_logo_html} Grab Grand Sales</label>
                <div class="val grab-val" id="overallGrabSales">₱0</div>
            </div>
            <div class="metric-box panda-metric-box" id="boxOverallPanda">
                <label>{panda_mini_logo_html} Panda Grand Sales</label>
                <div class="val panda-val" id="overallPandaSales">₱0</div>
            </div>
            ''' if report_mode == 'COMBINED' else ''}
        </div>
    </div>

    <!-- CONTAINER FOR MONTH SECTION(S) -->
    <div id="monthsContainer"></div>

    <script>
        const reportMode = "{report_mode}";
        const monthsData = {months_data_json};
        const allMonths = {all_months_json};
        
        const grabB64 = "{grab_b64}";
        const pandaB64 = "{panda_b64}";

        const grabTagIcon = grabB64 ? '<img src="' + grabB64 + '" class="tag-icon" alt="Grab" />' : '';
        const pandaTagIcon = pandaB64 ? '<img src="' + pandaB64 + '" class="tag-icon" alt="Panda" />' : '';
        const grabMiniLogoHtml = grabB64 ? '<img src="' + grabB64 + '" class="mini-icon" alt="Grab" />' : '';
        const pandaMiniLogoHtml = pandaB64 ? '<img src="' + pandaB64 + '" class="mini-icon" alt="FoodPanda" />' : '';
        const grabLogoHtml = grabB64 ? '<img src="' + grabB64 + '" class="card-icon" alt="Grab" />' : '';
        const pandaLogoHtml = pandaB64 ? '<img src="' + pandaB64 + '" class="card-icon" alt="FoodPanda" />' : '';

        function formatNum(val) {{
            if (val === null || val === undefined || isNaN(val)) return "0";
            return Math.round(val).toLocaleString();
        }}

        // Sparkline Mini Trendline SVG Generator
        function generateSparklineSVG(values) {{
            if (!values || values.length === 0) return '-';
            const allZero = values.every(v => v === 0);
            if (allZero) {{
                return '<span style="color:#94a3b8; font-size:11px;">₱0</span>';
            }}
            
            const maxVal = Math.max(...values, 1);
            const minVal = Math.min(...values, 0);
            const range = (maxVal - minVal) === 0 ? 1 : (maxVal - minVal);
            
            const svgWidth = 85;
            const svgHeight = 26;
            const padding = 5;
            
            const stepX = values.length > 1 ? (svgWidth - 2 * padding) / (values.length - 1) : 0;
            
            const points = values.map((val, idx) => {{
                const x = padding + idx * stepX;
                const y = svgHeight - padding - ((val - minVal) / range) * (svgHeight - 2 * padding);
                return `${{x.toFixed(1)}},${{y.toFixed(1)}}`;
            }});
            
            const first = values[0];
            const last = values[values.length - 1];
            const isUp = last >= first;
            const strokeColor = isUp ? '#22c55e' : '#ef4444';
            const pointsString = points.join(' ');
            
            let circlesHtml = values.map((val, idx) => {{
                const [x, y] = points[idx].split(',');
                return `<circle cx="${{x}}" cy="${{y}}" r="2.2" fill="#38bdf8" />`;
            }}).join('');

            return `
                <div style="display:inline-flex; align-items:center; justify-content:center;">
                    <svg width="${{svgWidth}}" height="${{svgHeight}}" style="vertical-align:middle; overflow:visible;">
                        <polyline points="${{pointsString}}" fill="none" stroke="${{strokeColor}}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
                        ${{circlesHtml}}
                    </svg>
                </div>
            `;
        }}

        function renderReport() {{
            const branchSelect = document.getElementById('branchSelect');
            const selectedBranch = branchSelect ? branchSelect.value : "ALL";
            const monthSelect = document.getElementById('monthSelect');
            const selectedMonth = monthSelect ? monthSelect.value : "ALL";
            const viewSelect = document.getElementById('viewSelect');
            const selectedView = viewSelect ? viewSelect.value : (reportMode === 'GRAB' ? 'GRAB' : (reportMode === 'PANDA' ? 'PANDA' : 'BOTH'));

            const targetMonths = (selectedMonth === 'ALL') ? allMonths : [selectedMonth];
            
            let grandTotalSales = 0;
            let grandTotalTrans = 0;
            let grandGrabSales = 0;
            let grandPandaSales = 0;

            const monthsContainer = document.getElementById('monthsContainer');
            if (!monthsContainer) return;
            
            let sectionsHtml = '';

            targetMonths.forEach((mKey, mIdx) => {{
                const mData = monthsData[mKey] || {{ g_cols: [], g_records: [], p_cols: [], p_records: [] }};
                
                // Filter Grab by branch
                let fGrab = (reportMode === 'PANDA' || selectedView === 'PANDA') ? [] : (mData.g_records || []);
                if (selectedBranch !== "ALL" && fGrab.length > 0) {{
                    fGrab = fGrab.filter(r => r['Branch'] === selectedBranch);
                }}

                // Filter Panda by branch
                let fPanda = (reportMode === 'GRAB' || selectedView === 'GRAB') ? [] : (mData.p_records || []);
                if (selectedBranch !== "ALL" && fPanda.length > 0) {{
                    fPanda = fPanda.filter(r => r['Branch'] === selectedBranch);
                }}

                let mGrabSales = fGrab.reduce((sum, r) => sum + (Number(r['Total Net Sales']) || 0), 0);
                let mPandaSales = fPanda.reduce((sum, r) => sum + (Number(r['Total Net Sales']) || 0), 0);
                let mTotalSales = mGrabSales + mPandaSales;

                let mGrabTrans = fGrab.reduce((sum, r) => sum + (Number(r['Total Transactions']) || 0), 0);
                let mPandaTrans = fPanda.reduce((sum, r) => sum + (Number(r['Total Transactions']) || 0), 0);
                let mTotalTrans = mGrabTrans + mPandaTrans;

                grandTotalSales += mTotalSales;
                grandTotalTrans += mTotalTrans;
                grandGrabSales += mGrabSales;
                grandPandaSales += mPandaSales;

                const gWeekCols = (mData.g_cols || []).filter(c => c !== 'Branch' && c !== 'Merchant' && c !== 'Total Net Sales' && c !== 'Total Transactions');
                const pWeekCols = (mData.p_cols || []).filter(c => c !== 'Branch' && c !== 'Outlet Name' && c !== 'Total Net Sales' && c !== 'Total Transactions');
                const allWeekCols = Array.from(new Set([...gWeekCols, ...pWeekCols]));

                let weeklyCardsHtml = '';
                allWeekCols.forEach(wCol => {{
                    let wG = fGrab.reduce((sum, r) => sum + (Number(r[wCol]) || 0), 0);
                    let wP = fPanda.reduce((sum, r) => sum + (Number(r[wCol]) || 0), 0);
                    let wTot = wG + wP;

                    let subTag = '';
                    if (reportMode === 'COMBINED' && selectedView === 'BOTH') {{
                        subTag = `
                            <div class="wm-sub">
                                <span class="wm-grab-tag">${{grabTagIcon}} ₱${{formatNum(wG)}}</span>
                                <span class="wm-panda-tag">${{pandaTagIcon}} ₱${{formatNum(wP)}}</span>
                            </div>
                        `;
                    }} else if (reportMode === 'GRAB' || selectedView === 'GRAB') {{
                        subTag = `<div class="wm-sub"><span class="wm-grab-tag">${{grabTagIcon}} Grab Net Sales</span></div>`;
                    }} else if (reportMode === 'PANDA' || selectedView === 'PANDA') {{
                        subTag = `<div class="wm-sub"><span class="wm-panda-tag">${{pandaTagIcon}} FoodPanda Net Sales</span></div>`;
                    }}

                    weeklyCardsHtml += `
                        <div class="weekly-metric-card">
                            <div class="wm-title">${{wCol}} Net Sales</div>
                            <div class="wm-value">₱${{formatNum(wTot)}}</div>
                            ${{subTag}}
                        </div>
                    `;
                }});

                // Build Grab Table
                let grabCardHtml = '';
                if (reportMode !== 'PANDA' && selectedView !== 'PANDA' && mData.g_cols && mData.g_cols.length > 0) {{
                    let gHeaders = mData.g_cols.map(c => `<th>${{c}}</th>`).join('') + '<th>Trend Line</th>';
                    let gTotals = {{}};
                    mData.g_cols.forEach(c => gTotals[c] = 0);

                    let gRowsHtml = '';
                    fGrab.forEach(row => {{
                        let tds = mData.g_cols.map((col, idx) => {{
                            let val = row[col];
                            if (idx >= 2) {{
                                gTotals[col] += (Number(val) || 0);
                                return `<td>${{formatNum(val)}}</td>`;
                            }}
                            return `<td>${{val || ''}}</td>`;
                        }}).join('');

                        let rowWeekVals = gWeekCols.map(c => Number(row[c]) || 0);
                        tds += `<td>${{generateSparklineSVG(rowWeekVals)}}</td>`;
                        gRowsHtml += `<tr>${{tds}}</tr>`;
                    }});

                    if (fGrab.length > 0) {{
                        let totTds = mData.g_cols.map((col, idx) => {{
                            if (idx === 0) return '<td>Overall Total</td>';
                            if (idx === 1) return '<td>All Stores</td>';
                            return `<td>${{formatNum(gTotals[col])}}</td>`;
                        }}).join('');
                        let totWeekVals = gWeekCols.map(c => gTotals[c] || 0);
                        totTds += `<td>${{generateSparklineSVG(totWeekVals)}}</td>`;
                        gRowsHtml += `<tr class="total-row">${{totTds}}</tr>`;
                    }} else {{
                        gRowsHtml = `<tr><td colspan="${{mData.g_cols.length + 1}}" style="text-align:center; color:#94a3b8; padding:20px;">No Grab records found for ${{selectedBranch}}</td></tr>`;
                    }}

                    grabCardHtml = `
                        <div class="card grab-card">
                            <div class="card-header">
                                <h2>${{grabLogoHtml}} GRAB SUMMARY ${{mKey !== 'Summary' ? '• ' + mKey : ''}}</h2>
                            </div>
                            <div class="table-responsive">
                                <table>
                                    <thead><tr>${{gHeaders}}</tr></thead>
                                    <tbody>${{gRowsHtml}}</tbody>
                                </table>
                            </div>
                        </div>
                    `;
                }}

                // Build FoodPanda Table
                let pandaCardHtml = '';
                if (reportMode !== 'GRAB' && selectedView !== 'GRAB' && mData.p_cols && mData.p_cols.length > 0) {{
                    let pHeaders = mData.p_cols.map(c => `<th>${{c}}</th>`).join('') + '<th>Trend Line</th>';
                    let pTotals = {{}};
                    mData.p_cols.forEach(c => pTotals[c] = 0);

                    let pRowsHtml = '';
                    fPanda.forEach(row => {{
                        let tds = mData.p_cols.map((col, idx) => {{
                            let val = row[col];
                            if (idx >= 2) {{
                                pTotals[col] += (Number(val) || 0);
                                return `<td>${{formatNum(val)}}</td>`;
                            }}
                            return `<td>${{val || ''}}</td>`;
                        }}).join('');

                        let rowWeekVals = pWeekCols.map(c => Number(row[c]) || 0);
                        tds += `<td>${{generateSparklineSVG(rowWeekVals)}}</td>`;
                        pRowsHtml += `<tr>${{tds}}</tr>`;
                    }});

                    if (fPanda.length > 0) {{
                        let totTds = mData.p_cols.map((col, idx) => {{
                            if (idx === 0) return '<td>Overall Total</td>';
                            if (idx === 1) return '<td>All Stores</td>';
                            return `<td>${{formatNum(pTotals[col])}}</td>`;
                        }}).join('');
                        let totWeekVals = pWeekCols.map(c => pTotals[c] || 0);
                        totTds += `<td>${{generateSparklineSVG(totWeekVals)}}</td>`;
                        pRowsHtml += `<tr class="total-row">${{totTds}}</tr>`;
                    }} else {{
                        pRowsHtml = `<tr><td colspan="${{mData.p_cols.length + 1}}" style="text-align:center; color:#94a3b8; padding:20px;">No FoodPanda records found for ${{selectedBranch}}</td></tr>`;
                    }}

                    pandaCardHtml = `
                        <div class="card panda-card">
                            <div class="card-header">
                                <h2>${{pandaLogoHtml}} FOODPANDA SUMMARY ${{mKey !== 'Summary' ? '• ' + mKey : ''}}</h2>
                            </div>
                            <div class="table-responsive">
                                <table>
                                    <thead><tr>${{pHeaders}}</tr></thead>
                                    <tbody>${{pRowsHtml}}</tbody>
                                </table>
                            </div>
                        </div>
                    `;
                }}

                let isSingleTable = (reportMode === 'GRAB' || reportMode === 'PANDA' || selectedView === 'GRAB' || selectedView === 'PANDA');
                let tableGridCols = isSingleTable ? '1fr' : '1fr 1fr';
                let primaryMetricCols = isSingleTable ? '1fr 1fr' : 'repeat(4, 1fr)';

                let grandSalesLabel = (reportMode === 'GRAB' || selectedView === 'GRAB') ? `${{grabTagIcon}} Grab Total Net Sales` : ((reportMode === 'PANDA' || selectedView === 'PANDA') ? `${{pandaTagIcon}} FoodPanda Total Net Sales` : `${{mKey}} Total Net Sales`);
                let grandTransLabel = (reportMode === 'GRAB' || selectedView === 'GRAB') ? `${{grabTagIcon}} Grab Total Transactions` : ((reportMode === 'PANDA' || selectedView === 'PANDA') ? `${{pandaTagIcon}} FoodPanda Total Orders` : `Total Orders / Transactions`);

                let combinedSubBoxes = (reportMode === 'COMBINED' && selectedView === 'BOTH') ? `
                    <div class="metric-box grab-metric-box">
                        <label>${{grabMiniLogoHtml}} Total Grab Sales</label>
                        <div class="val grab-val">₱${{formatNum(mGrabSales)}}</div>
                    </div>
                    <div class="metric-box panda-metric-box">
                        <label>${{pandaMiniLogoHtml}} Total Panda Sales</label>
                        <div class="val panda-val">₱${{formatNum(mPandaSales)}}</div>
                    </div>
                ` : '';

                let monthTitle = (targetMonths.length > 1) ? `Table ${{mIdx + 1}}: ${{mKey}} Sales Summary` : `${{mKey}} Executive Sales Summary`;

                sectionsHtml += `
                    <div class="month-section" id="section-${{mIdx}}">
                        <div class="month-section-header">
                            <div class="month-title">
                                <h2>${{monthTitle}}</h2>
                            </div>
                            <span class="month-badge">${{mKey}}</span>
                        </div>

                        <div class="summary-metrics-container">
                            <div class="primary-metrics" style="grid-template-columns: ${{primaryMetricCols}};">
                                <div class="metric-box">
                                    <label>${{grandSalesLabel}}</label>
                                    <div class="val">₱${{formatNum(mTotalSales)}}</div>
                                </div>
                                <div class="metric-box">
                                    <label>${{grandTransLabel}}</label>
                                    <div class="val">${{formatNum(mTotalTrans)}}</div>
                                </div>
                                ${{combinedSubBoxes}}
                            </div>

                            ${{allWeekCols.length > 0 ? `
                            <div class="weekly-metrics-section-title">
                                ${{mKey}} Weekly Net Sales Breakdown
                            </div>
                            <div class="weekly-metrics-grid">
                                ${{weeklyCardsHtml}}
                            </div>
                            ` : ''}}
                        </div>

                        <div class="tables-grid" style="grid-template-columns: ${{tableGridCols}};">
                            ${{grabCardHtml}}
                            ${{pandaCardHtml}}
                        </div>
                    </div>
                `;
            }});

            monthsContainer.innerHTML = sectionsHtml;

            // Layout rules: If single platform (Grab or Panda) and exactly 2 months -> Side by Side
            // If 3+ months or Combined mode -> Stacked view
            if ((reportMode === 'GRAB' || reportMode === 'PANDA') && targetMonths.length === 2) {{
                monthsContainer.style.display = 'grid';
                monthsContainer.style.gridTemplateColumns = '1fr 1fr';
                monthsContainer.style.gap = '20px';
                monthsContainer.style.alignItems = 'start';
            }} else {{
                monthsContainer.style.display = 'flex';
                monthsContainer.style.flexDirection = 'column';
                monthsContainer.style.gap = '28px';
            }}

            const grandBanner = document.getElementById('grandConsolidatedBanner');
            if (grandBanner) {{
                if (targetMonths.length > 1) {{
                    grandBanner.style.display = 'block';
                    const gSalesEl = document.getElementById('overallGrandSales');
                    const gTransEl = document.getElementById('overallGrandTrans');
                    const gGrabEl = document.getElementById('overallGrabSales');
                    const gPandaEl = document.getElementById('overallPandaSales');
                    const gMonthsEl = document.getElementById('overallMonthsCount');

                    if (gSalesEl) gSalesEl.textContent = '₱' + formatNum(grandTotalSales);
                    if (gTransEl) gTransEl.textContent = formatNum(grandTotalTrans);
                    if (gGrabEl) gGrabEl.textContent = '₱' + formatNum(grandGrabSales);
                    if (gPandaEl) gPandaEl.textContent = '₱' + formatNum(grandPandaSales);
                    if (gMonthsEl) gMonthsEl.textContent = `${{targetMonths.length}} Months (${{targetMonths.join(' & ')}})`;
                }} else {{
                    grandBanner.style.display = 'none';
                }}
            }}
        }}

        // Initial render
        renderReport();
    </script>
</body>
</html>"""
    return html_content.encode('utf-8')

def create_report_page():
    st.title("Create Report")
    st.markdown("Upload your CSV file(s) from Grab or FoodPanda to generate executive branch & monthly sales summaries.")
    
    st.divider()
    
    grab_img_path = os.path.join("images", "grab.jpg")
    panda_img_path = os.path.join("images", "foodpanda.jpg")
    
    grab_branch_map, panda_branch_map = load_branch_mappings()

    # Create tabs for Grab CSV, FoodPanda CSV, and Grab/Panda CSV
    tab_grab, tab_panda, tab_combined = st.tabs(["Grab CSV", "FoodPanda CSV", "Grab/Panda CSV"])
    
    # ==================== GRAB CSV TAB ====================
    with tab_grab:
        head_col1, head_col2 = st.columns([0.08, 0.92])
        with head_col1:
            if os.path.exists(grab_img_path):
                st.image(grab_img_path, width=38)
        with head_col2:
            st.subheader("Upload Grab CSV File(s)")
            
        col1, col2 = st.columns([2, 1])
        
        with col1:
            uploaded_files = st.file_uploader(
                "Choose Grab CSV file(s)",
                type="csv",
                accept_multiple_files=True,
                help="Upload up to 10 exported Grab CSV files",
                key="grab_uploader"
            )
            
            if uploaded_files:
                st.success(f"{len(uploaded_files)} file(s) uploaded successfully")
                
                col_a, col_b, col_c = st.columns(3)
                total_size = sum(f.size for f in uploaded_files) / 1024
                with col_a:
                    st.metric("Total Files", len(uploaded_files))
                with col_b:
                    st.metric("Total Size", f"{total_size:.1f} KB")
                with col_c:
                    st.metric("Status", "Ready")
                
                df, date_col, merchant_col, net_sales_col = process_grab_data(uploaded_files, grab_branch_map)
                
                if df is not None:
                    # Detect all available months in Grab CSV(s)
                    avail_months = get_available_months(df, date_col)
                    if avail_months:
                        months_badge_str = ", ".join([f"**{m}**" for m in avail_months])
                        st.info(f"**Detected Months in CSV:** {months_badge_str}")

                    # SECTION: FILTERS (Branch & Month)
                    filter_col1, filter_col2 = st.columns(2)
                    
                    branch_options = ["ALL", "Angeles City", "Caloocan City", "Quezon City", "San Fernando City"]
                    other_branches = [b for b in df['Branch'].unique() if b not in branch_options]
                    if other_branches:
                        branch_options.extend(sorted(other_branches))
                        
                    with filter_col1:
                        st.markdown("##### Filter by Branch")
                        selected_branch = st.selectbox(
                            "Select Branch",
                            options=branch_options,
                            key="grab_branch_filter"
                        )

                    # Month filter options
                    if len(avail_months) > 1:
                        month_filter_options = ["All Months (Separate Tables per Month)"] + avail_months
                    elif len(avail_months) == 1:
                        month_filter_options = avail_months
                    else:
                        month_filter_options = ["ALL"]

                    with filter_col2:
                        st.markdown("##### Filter by Month / View Mode")
                        selected_month_filter = st.selectbox(
                            "Select Month View",
                            options=month_filter_options,
                            key="grab_month_filter"
                        )

                    # Branch-filtered dataframe
                    if selected_branch != "ALL":
                        filtered_df = df[df['Branch'] == selected_branch]
                    else:
                        filtered_df = df.copy()

                    # SECTION 1: Raw Data Preview
                    st.divider()
                    st.subheader("Raw Data Preview")
                    st.dataframe(df, use_container_width=True, hide_index=True)
                    
                    st.divider()

                    # SECTION 2: MASTER MULTI-MONTH DOWNLOAD (If multiple months)
                    if len(avail_months) > 1:
                        st.markdown("### All-in-One Multi-Month Web Report")
                        st.info(f"**Multi-Month Detected ({', '.join(avail_months)})**: You can download all months in **1 single HTML file**. Inside the file, you can view all months together on 1 screen or filter by individual month!")
                        all_grab_master_html = generate_interactive_html_report_bytes(
                            grab_raw_df=df,
                            panda_raw_df=None,
                            g_date=date_col,
                            p_date='Date',
                            g_merch=merchant_col,
                            p_outlet='Outlet Name',
                            g_sales=net_sales_col,
                            p_sales='Net Sales',
                            p_orders='Orders',
                            report_mode="GRAB",
                            initial_branch=selected_branch,
                            initial_month="ALL"
                        )
                        st.download_button(
                            label=f"Download All Months in 1 HTML File ({' & '.join(avail_months)})",
                            data=all_grab_master_html,
                            file_name=f"Grab_All_Months_Executive_Report_{selected_branch.replace(' ', '_')}.html",
                            mime="text/html",
                            help="Interactive all-in-one HTML report containing all detected months with live in-file month switcher (view all months together or individually)!",
                            key="btn_dl_all_grab_html_master",
                            use_container_width=True
                        )
                        st.divider()

                    # SECTION 2 & 3: SUMMARY METRICS & TABLES
                    # Determine which month(s) to render
                    if selected_month_filter == "All Months (Separate Tables per Month)":
                        months_to_render = avail_months
                        is_multi_table = True
                    else:
                        months_to_render = [selected_month_filter]
                        is_multi_table = False

                    month_names_dict = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                                       5: 'May', 6: 'June', 7: 'July', 8: 'August',
                                       9: 'September', 10: 'October', 11: 'November', 12: 'December'}

                    # Layout Rule: If exactly 2 months -> Side-by-Side columns. If 1 or 3+ months -> Stack view.
                    is_side_by_side = (len(months_to_render) == 2)
                    if is_side_by_side:
                        col_m1, col_m2 = st.columns(2)
                        col_containers = [col_m1, col_m2]
                    else:
                        col_containers = [None] * len(months_to_render)

                    for m_idx, target_m in enumerate(months_to_render):
                        col_target = col_containers[m_idx] if is_side_by_side else None
                        
                        ctx = col_target if col_target is not None else st.container()
                        with ctx:
                            # Filter data for target month
                            if target_m not in ["ALL", "All Months (Separate Tables per Month)"]:
                                m_df = filtered_df[filtered_df['Month_Year'] == target_m]
                            else:
                                m_df = filtered_df.copy()

                            table_title_prefix = f"Table {m_idx + 1}: " if is_multi_table else ""
                            st.subheader(f"{table_title_prefix}{target_m} Summary ({selected_branch})")
                            
                            m_total_sales = m_df[net_sales_col].sum() if not m_df.empty else 0
                            m_total_transactions = len(m_df)
                            m_avg_trans = m_total_sales / m_total_transactions if m_total_transactions > 0 else 0
                            
                            stat_col1, stat_col2, stat_col3 = st.columns(3)
                            with stat_col1:
                                st.metric("Total Net Sales", f"₱{m_total_sales:,.2f}")
                            with stat_col2:
                                st.metric("Total Transactions", f"{m_total_transactions:,}")
                            with stat_col3:
                                st.metric("Avg / Trans", f"₱{m_avg_trans:,.2f}")

                            # Weekly breakdown metrics for this specific month
                            if not m_df.empty:
                                valid_m_num = m_df[date_col].dt.month.dropna()
                                m_disp_name = month_names_dict[int(valid_m_num.mode()[0])] if not valid_m_num.empty else target_m.split()[0]
                                week_order = ['Week 1', 'Week 2', 'Week 3', 'Week 4']
                                m_avail_weeks = [w for w in week_order if w in m_df['Week'].dropna().unique()]
                                
                                if m_avail_weeks:
                                    st.markdown(f"###### {target_m} Weekly Breakdown")
                                    w_cols = st.columns(len(m_avail_weeks))
                                    for idx, w in enumerate(m_avail_weeks):
                                        w_sales = m_df[m_df['Week'] == w][net_sales_col].sum()
                                        with w_cols[idx]:
                                            st.metric(f"{w}", f"₱{w_sales:,.2f}")

                            # Build table for this month
                            grab_summary_tbl = build_grab_summary_table(df, date_col, merchant_col, net_sales_col, selected_branch, selected_month=target_m)
                            
                            if grab_summary_tbl is None or grab_summary_tbl.empty:
                                st.info(f"No transaction records found for {target_m} and branch: **{selected_branch}**")
                            else:
                                formatted_grab_summary = grab_summary_tbl.copy()
                                for c in formatted_grab_summary.columns:
                                    if c not in ['Branch', 'Merchant']:
                                        formatted_grab_summary[c] = formatted_grab_summary[c].apply(lambda x: f"{int(round(x)):,}" if pd.notna(x) and str(x) != '' else "")
                                
                                st.dataframe(formatted_grab_summary, use_container_width=True, hide_index=True)
                                
                                # Individual download options for this month
                                st.markdown(f"##### Download {target_m} Reports")
                                col_dl_g1, col_dl_g2 = st.columns(2)
                                
                                csv_grab = formatted_grab_summary.to_csv(index=False).encode('utf-8')
                                clean_m_str = target_m.replace(' ', '_')
                                with col_dl_g1:
                                    st.download_button(
                                        label=f"CSV ({target_m})",
                                        data=csv_grab,
                                        file_name=f"Grab_Summary_{clean_m_str}_{selected_branch.replace(' ', '_')}.csv",
                                        mime="text/csv",
                                        key=f"btn_dl_grab_csv_{m_idx}",
                                        use_container_width=True
                                    )
                                    
                                html_grab_bytes = generate_interactive_html_report_bytes(
                                    grab_raw_df=df,
                                    panda_raw_df=None,
                                    g_date=date_col,
                                    p_date='Date',
                                    g_merch=merchant_col,
                                    p_outlet='Outlet Name',
                                    g_sales=net_sales_col,
                                    p_sales='Net Sales',
                                    p_orders='Orders',
                                    report_mode="GRAB",
                                    initial_branch=selected_branch,
                                    initial_month=target_m
                                )
                                with col_dl_g2:
                                    st.download_button(
                                        label=f"Web (.html) ({target_m})",
                                        data=html_grab_bytes,
                                        file_name=f"Grab_Executive_Report_{clean_m_str}_{selected_branch.replace(' ', '_')}.html",
                                        mime="text/html",
                                        help=f"Interactive standalone webpage for Grab {target_m} summary!",
                                        key=f"btn_dl_grab_html_{m_idx}",
                                        use_container_width=True
                                    )
                            
                            if not is_side_by_side:
                                st.divider()
                        
        with col2:
            st.subheader("Instructions")
            st.info("""
            **Steps:**
            1. Export CSV file(s) from Grab (single or multiple months)
            2. Upload the file(s) above
            3. Use **Filter by Branch** to select branch or **ALL**
            4. Use **Filter by Month** to view an individual month or **Separate Tables per Month**
            5. Review and download monthly summary reports
            """)
    
    # ==================== PANDA CSV TAB ====================
    with tab_panda:
        head_col1, head_col2 = st.columns([0.08, 0.92])
        with head_col1:
            if os.path.exists(panda_img_path):
                st.image(panda_img_path, width=38)
        with head_col2:
            st.subheader("Upload FoodPanda CSV File(s)")
        col1, col2 = st.columns([2, 1])
        
        with col1:
            uploaded_file_panda = st.file_uploader(
                "Choose Panda CSV file(s)",
                type="csv",
                accept_multiple_files=True,
                help="Upload exported Panda CSV file(s)",
                key="panda_uploader"
            )
            
            if uploaded_file_panda:
                p_file_count = len(uploaded_file_panda) if isinstance(uploaded_file_panda, list) else 1
                st.success(f"{p_file_count} file(s) uploaded successfully")
                
                col_a, col_b, col_c = st.columns(3)
                p_total_size = sum(f.size for f in uploaded_file_panda) / 1024 if isinstance(uploaded_file_panda, list) else uploaded_file_panda.size / 1024
                with col_a:
                    st.metric("Total Files", p_file_count)
                with col_b:
                    st.metric("Total Size", f"{p_total_size:.1f} KB")
                with col_c:
                    st.metric("Status", "Ready")
                
                df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col = process_panda_data(uploaded_file_panda, panda_branch_map)
                
                if df_panda is not None:
                    # Detect all available months in FoodPanda CSV(s)
                    avail_months_p = get_available_months(df_panda, date_col_panda)
                    if avail_months_p:
                        months_badge_p = ", ".join([f"**{m}**" for m in avail_months_p])
                        st.info(f"**Detected Months in CSV:** {months_badge_p}")

                    # SECTION: FILTERS (Branch & Month)
                    filter_col1_p, filter_col2_p = st.columns(2)
                    
                    panda_branch_options = ["ALL", "Angeles City", "Caloocan City", "Quezon City", "San Fernando City"]
                    other_panda_branches = [b for b in df_panda['Branch'].unique() if b not in panda_branch_options]
                    if other_panda_branches:
                        panda_branch_options.extend(sorted(other_panda_branches))
                        
                    with filter_col1_p:
                        st.markdown("##### Filter by Branch")
                        selected_panda_branch = st.selectbox(
                            "Select Branch",
                            options=panda_branch_options,
                            key="panda_branch_filter"
                        )

                    # Month filter options for Panda
                    if len(avail_months_p) > 1:
                        month_filter_options_p = ["All Months (Separate Tables per Month)"] + avail_months_p
                    elif len(avail_months_p) == 1:
                        month_filter_options_p = avail_months_p
                    else:
                        month_filter_options_p = ["ALL"]

                    with filter_col2_p:
                        st.markdown("##### Filter by Month / View Mode")
                        selected_panda_month = st.selectbox(
                            "Select Month View",
                            options=month_filter_options_p,
                            key="panda_month_filter"
                        )

                    # Branch-filtered dataframe
                    if selected_panda_branch != "ALL":
                        filtered_df_panda = df_panda[df_panda['Branch'] == selected_panda_branch]
                    else:
                        filtered_df_panda = df_panda.copy()
                        
                    # SECTION 1: Raw Data Preview
                    st.divider()
                    st.subheader("Raw Data Preview")
                    st.dataframe(df_panda, use_container_width=True, hide_index=True)
                    
                    st.divider()
                    
                    # SECTION 2: MASTER MULTI-MONTH DOWNLOAD (If multiple months)
                    if len(avail_months_p) > 1:
                        st.markdown("### All-in-One Multi-Month Web Report")
                        st.info(f"**Multi-Month Detected ({', '.join(avail_months_p)})**: You can download all months in **1 single HTML file**. Inside the file, you can view all months together on 1 screen or filter by individual month!")
                        all_panda_master_html = generate_interactive_html_report_bytes(
                            grab_raw_df=None,
                            panda_raw_df=df_panda,
                            g_date='Date',
                            p_date=date_col_panda,
                            g_merch='Merchant',
                            p_outlet=outlet_col,
                            g_sales='Net Sales',
                            p_sales=sales_col_panda,
                            p_orders=orders_col,
                            report_mode="PANDA",
                            initial_branch=selected_panda_branch,
                            initial_month="ALL"
                        )
                        st.download_button(
                            label=f"Download All Months in 1 HTML File ({' & '.join(avail_months_p)})",
                            data=all_panda_master_html,
                            file_name=f"FoodPanda_All_Months_Executive_Report_{selected_panda_branch.replace(' ', '_')}.html",
                            mime="text/html",
                            help="Interactive all-in-one HTML report containing all detected months with live in-file month switcher (view all months together or individually)!",
                            key="btn_dl_all_panda_html_master",
                            use_container_width=True
                        )
                        st.divider()

                    # SECTION 2 & 3: SUMMARY METRICS & TABLES
                    if selected_panda_month == "All Months (Separate Tables per Month)":
                        months_to_render_p = avail_months_p
                        is_multi_table_p = True
                    else:
                        months_to_render_p = [selected_panda_month]
                        is_multi_table_p = False

                    month_names_dict_p = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                                         5: 'May', 6: 'June', 7: 'July', 8: 'August',
                                         9: 'September', 10: 'October', 11: 'November', 12: 'December'}

                    # Layout Rule: If exactly 2 months -> Side-by-Side columns. If 1 or 3+ months -> Stack view.
                    is_side_by_side_p = (len(months_to_render_p) == 2)
                    if is_side_by_side_p:
                        col_p1, col_p2 = st.columns(2)
                        col_containers_p = [col_p1, col_p2]
                    else:
                        col_containers_p = [None] * len(months_to_render_p)

                    for m_idx, target_m in enumerate(months_to_render_p):
                        col_target_p = col_containers_p[m_idx] if is_side_by_side_p else None
                        
                        ctx_p = col_target_p if col_target_p is not None else st.container()
                        with ctx_p:
                            if target_m not in ["ALL", "All Months (Separate Tables per Month)"]:
                                m_df_p = filtered_df_panda[filtered_df_panda['Month_Year'] == target_m]
                            else:
                                m_df_p = filtered_df_panda.copy()

                            table_title_prefix = f"Table {m_idx + 1}: " if is_multi_table_p else ""
                            st.subheader(f"{table_title_prefix}{target_m} Summary ({selected_panda_branch})")
                            
                            m_total_sales_p = m_df_p[sales_col_panda].sum() if not m_df_p.empty else 0
                            m_total_orders_p = m_df_p[orders_col].sum() if not m_df_p.empty else 0
                            
                            stat_col1, stat_col2, stat_col3 = st.columns(3)
                            with stat_col1:
                                st.metric("Total Net Sales", f"₱{m_total_sales_p:,.2f}")
                            with stat_col2:
                                st.metric("Total Orders", f"{int(m_total_orders_p):,}")
                            with stat_col3:
                                st.metric("Avg / Order", f"₱{m_total_sales_p / m_total_orders_p:,.2f}" if m_total_orders_p > 0 else "₱0.00")
                            
                            # Weekly breakdown metrics
                            if not m_df_p.empty:
                                valid_m_num_p = m_df_p[date_col_panda].dt.month.dropna()
                                m_disp_name_p = month_names_dict_p[int(valid_m_num_p.mode()[0])] if not valid_m_num_p.empty else target_m.split()[0]
                                week_order = ['Week 1', 'Week 2', 'Week 3', 'Week 4']
                                avail_weeks_p = [w for w in week_order if w in m_df_p['Week'].dropna().unique()]
                                
                                if avail_weeks_p:
                                    st.markdown(f"###### {target_m} Weekly Breakdown")
                                    w_cols_p = st.columns(len(avail_weeks_p))
                                    for idx, w in enumerate(avail_weeks_p):
                                        w_sales_p = m_df_p[m_df_p['Week'] == w][sales_col_panda].sum()
                                        with w_cols_p[idx]:
                                            st.metric(f"{w}", f"₱{w_sales_p:,.2f}")

                            panda_summary_tbl = build_panda_summary_table(df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col, selected_panda_branch, selected_month=target_m)
                            
                            if panda_summary_tbl is None or panda_summary_tbl.empty:
                                st.info(f"No order records found for {target_m} and branch: **{selected_panda_branch}**")
                            else:
                                formatted_panda_summary = panda_summary_tbl.copy()
                                for c in formatted_panda_summary.columns:
                                    if c not in ['Branch', 'Outlet Name']:
                                        formatted_panda_summary[c] = formatted_panda_summary[c].apply(lambda x: f"{int(round(x)):,}" if pd.notna(x) and str(x) != '' else "")
                                
                                st.dataframe(formatted_panda_summary, use_container_width=True, hide_index=True)
                                
                                # Individual download options for this month
                                st.markdown(f"##### Download {target_m} Reports")
                                col_dl_p1, col_dl_p2 = st.columns(2)
                                
                                csv_panda = formatted_panda_summary.to_csv(index=False).encode('utf-8')
                                clean_m_str_p = target_m.replace(' ', '_')
                                with col_dl_p1:
                                    st.download_button(
                                        label=f"CSV ({target_m})",
                                        data=csv_panda,
                                        file_name=f"FoodPanda_Summary_{clean_m_str_p}_{selected_panda_branch.replace(' ', '_')}.csv",
                                        mime="text/csv",
                                        key=f"btn_dl_panda_csv_{m_idx}",
                                        use_container_width=True
                                    )
                                    
                                html_panda_bytes = generate_interactive_html_report_bytes(
                                    grab_raw_df=None,
                                    panda_raw_df=df_panda,
                                    g_date='Date',
                                    p_date=date_col_panda,
                                    g_merch='Merchant',
                                    p_outlet=outlet_col,
                                    g_sales='Net Sales',
                                    p_sales=sales_col_panda,
                                    p_orders=orders_col,
                                    report_mode="PANDA",
                                    initial_branch=selected_panda_branch,
                                    initial_month=target_m
                                )
                                with col_dl_p2:
                                    st.download_button(
                                        label=f"Web (.html) ({target_m})",
                                        data=html_panda_bytes,
                                        file_name=f"FoodPanda_Executive_Report_{clean_m_str_p}_{selected_panda_branch.replace(' ', '_')}.html",
                                        mime="text/html",
                                        help=f"Interactive standalone webpage for FoodPanda {target_m} summary!",
                                        key=f"btn_dl_panda_html_{m_idx}",
                                        use_container_width=True
                                    )
                                    
                            if not is_side_by_side_p:
                                st.divider()
                        
        with col2:
            st.subheader("Instructions")
            st.info("""
            **Steps:**
            1. Export CSV file(s) from FoodPanda (single or multiple months)
            2. Upload the file(s) above
            3. Use **Filter by Branch** to select branch or **ALL**
            4. Use **Filter by Month** to view an individual month or **Separate Tables per Month**
            5. Review and download monthly summary reports
            """)

    # ==================== COMBINED GRAB / PANDA TAB ====================
    with tab_combined:
        head_col1, head_col2 = st.columns([0.08, 0.92])
        with head_col1:
            if os.path.exists(grab_img_path):
                st.image(grab_img_path, width=38)
        with head_col2:
            st.subheader("Grab & FoodPanda Combined Summary Download")
            
        st.markdown("Upload Grab and/or FoodPanda CSV files directly below to generate and download consolidated side-by-side reports.")
        
        # Dedicated Uploaders for Combined Tab
        col_u1, col_u2 = st.columns(2)
        with col_u1:
            st.markdown("##### Upload Grab CSV File(s)")
            comb_grab_files = st.file_uploader(
                "Choose Grab CSV file(s)",
                type="csv",
                accept_multiple_files=True,
                help="Upload exported Grab CSV file(s)",
                key="combined_grab_uploader"
            )
        with col_u2:
            st.markdown("##### Upload FoodPanda CSV File(s)")
            comb_panda_file = st.file_uploader(
                "Choose FoodPanda CSV file(s)",
                type="csv",
                accept_multiple_files=True,
                help="Upload exported FoodPanda CSV file(s)",
                key="combined_panda_uploader"
            )

        st.divider()
        
        # Determine active files: Prefer files uploaded in Tab 3, fallback to Tab 1 / Tab 2 if empty
        grab_files = comb_grab_files if comb_grab_files else st.session_state.get("grab_uploader")
        panda_file = comb_panda_file if comb_panda_file else st.session_state.get("panda_uploader")
        
        has_grab = bool(grab_files)
        has_panda = bool(panda_file)
        
        # Display Upload Status Checklist
        st.subheader("Active Upload Status")
        col_status1, col_status2 = st.columns(2)
        with col_status1:
            if has_grab:
                g_cnt = len(grab_files) if isinstance(grab_files, list) else 1
                st.success(f"**Grab CSV**: {g_cnt} file(s) active")
            else:
                st.info("**Grab CSV**: No file uploaded")
                
        with col_status2:
            if has_panda:
                p_cnt = len(panda_file) if isinstance(panda_file, list) else 1
                st.success(f"**FoodPanda CSV**: {p_cnt} file(s) active")
            else:
                st.info("**FoodPanda CSV**: No file uploaded")
                
        st.divider()
        
        if not (has_grab or has_panda):
            st.info("Please upload at least one CSV file (Grab or FoodPanda) above to view preview and download reports.")
        else:
            # Process Grab data if active
            if has_grab:
                grab_df, g_date, g_merch, g_sales = process_grab_data(grab_files, grab_branch_map)
            else:
                grab_df, g_date, g_merch, g_sales = None, 'Date', 'Merchant', 'Net Sales'
                
            # Process Panda data if active
            if has_panda:
                panda_df, p_date, p_outlet, p_sales, p_orders = process_panda_data(panda_file, panda_branch_map)
            else:
                panda_df, p_date, p_outlet, p_sales, p_orders = None, 'Date', 'Outlet Name', 'Net Sales', 'Orders'

            # Detect available months across both platforms
            comb_months_g = get_available_months(grab_df, g_date) if has_grab and grab_df is not None else []
            comb_months_p = get_available_months(panda_df, p_date) if has_panda and panda_df is not None else []
            combined_avail_months = sort_month_keys_chronologically(comb_months_g + comb_months_p)

            if combined_avail_months:
                comb_badge = ", ".join([f"**{m}**" for m in combined_avail_months])
                st.info(f"**Detected Months across CSVs:** {comb_badge}")

            # FILTERS: Branch & Month
            col_bf1, col_bf2 = st.columns(2)
            
            with col_bf1:
                st.markdown("##### Filter by Branch")
                branch_options_combined = ["ALL", "Angeles City", "Caloocan City", "Quezon City", "San Fernando City"]
                all_b_set = set()
                if grab_df is not None and 'Branch' in grab_df.columns:
                    all_b_set.update(grab_df['Branch'].unique())
                if panda_df is not None and 'Branch' in panda_df.columns:
                    all_b_set.update(panda_df['Branch'].unique())
                other_b = [b for b in all_b_set if b not in branch_options_combined]
                if other_b:
                    branch_options_combined.extend(sorted(other_b))
                    
                selected_combined_branch = st.selectbox(
                    "Select Branch",
                    options=branch_options_combined,
                    index=0,
                    key="combined_branch_filter"
                )

            with col_bf2:
                st.markdown("##### Filter by Month / View Mode")
                if len(combined_avail_months) > 1:
                    comb_month_options = ["All Months (Separate Tables per Month)"] + combined_avail_months
                elif len(combined_avail_months) == 1:
                    comb_month_options = combined_avail_months
                else:
                    comb_month_options = ["ALL"]

                selected_combined_month = st.selectbox(
                    "Select Month View",
                    options=comb_month_options,
                    key="combined_month_filter"
                )
            
            st.divider()

            # Ensure valid DataFrames for HTML generator
            html_grab_df = grab_df if grab_df is not None else pd.DataFrame(columns=['Branch', g_merch, g_date, g_sales])
            html_panda_df = panda_df if panda_df is not None else pd.DataFrame(columns=['Branch', p_outlet, p_date, p_sales, p_orders])

            if len(combined_avail_months) > 1:
                st.markdown("### All-in-One Multi-Month Side-by-Side Web Report")
                st.info(f"**Multi-Month Detected ({', '.join(combined_avail_months)})**: You can download all months in **1 single HTML file**. Inside the file, you can view all months side-by-side on 1 screen or filter by individual month!")
                all_comb_master_bytes = generate_interactive_html_report_bytes(
                    html_grab_df, html_panda_df, g_date, p_date, g_merch, p_outlet, g_sales, p_sales, p_orders,
                    report_mode="COMBINED", initial_branch=selected_combined_branch, initial_month="ALL"
                )
                st.download_button(
                    label=f"Download All Months in 1 HTML File ({' & '.join(combined_avail_months)})",
                    data=all_comb_master_bytes,
                    file_name=f"CloudKitchen_All_Months_Executive_Report_{selected_combined_branch.replace(' ', '_')}.html",
                    mime="text/html",
                    help="Interactive all-in-one HTML report containing all detected months with side-by-side tables and live in-file month switcher (view all months together or individually)!",
                    key="btn_dl_all_combined_html_master",
                    use_container_width=True
                )
                st.divider()

            # Determine month rendering list
            if selected_combined_month == "All Months (Separate Tables per Month)":
                comb_months_to_render = combined_avail_months
                is_comb_multi_table = True
            else:
                comb_months_to_render = [selected_combined_month]
                is_comb_multi_table = False

            for c_idx, target_m in enumerate(comb_months_to_render):
                table_title_prefix = f"Table {c_idx + 1}: " if is_comb_multi_table else ""
                st.subheader(f"{table_title_prefix}{target_m} Side-by-Side Full-Screen Preview ({selected_combined_branch})")
                st.info("**Full Screen Tip**: Hover over the combined table below and click the **Full Screen icon** at the top-right to view tables across your full screen!")

                grab_tbl = build_grab_summary_table(grab_df, g_date, g_merch, g_sales, selected_combined_branch, selected_month=target_m)
                panda_tbl = build_panda_summary_table(panda_df, p_date, p_outlet, p_sales, p_orders, selected_combined_branch, selected_month=target_m)

                combined_preview_df = build_combined_side_by_side_preview(grab_tbl, panda_tbl)
                st.dataframe(combined_preview_df, use_container_width=True, hide_index=True)
                
                # Generate Download Bytes
                clean_m_str = target_m.replace(' ', '_')
                excel_bytes = generate_single_sheet_excel_bytes(grab_tbl, panda_tbl, selected_combined_branch, sheet_title=f"{target_m[:25]} Summary")
                csv_bytes = generate_combined_csv_bytes(grab_tbl, panda_tbl, selected_combined_branch)
                
                # Ensure valid DataFrames for HTML generator
                html_grab_df = grab_df if grab_df is not None else pd.DataFrame(columns=['Branch', g_merch, g_date, g_sales])
                html_panda_df = panda_df if panda_df is not None else pd.DataFrame(columns=['Branch', p_outlet, p_date, p_sales, p_orders])
                
                html_bytes = generate_interactive_html_report_bytes(
                    html_grab_df, html_panda_df, g_date, p_date, g_merch, p_outlet, g_sales, p_sales, p_orders,
                    report_mode="COMBINED", initial_branch=selected_combined_branch, initial_month=target_m
                )
                
                st.markdown(f"##### Download {target_m} Reports (Single Sheet & Executive Web Page)")
                dl_col1, dl_col2, dl_col3 = st.columns(3)
                with dl_col1:
                    st.download_button(
                        label=f"Download Excel Summary ({target_m})",
                        data=excel_bytes,
                        file_name=f"Grab_Panda_SideBySide_{clean_m_str}_{selected_combined_branch.replace(' ', '_')}.xlsx",
                        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        help="Single sheet containing Grab & FoodPanda side-by-side summary!",
                        key=f"btn_dl_single_excel_{c_idx}"
                    )
                with dl_col2:
                    st.download_button(
                        label=f"Download CSV Summary ({target_m})",
                        data=csv_bytes,
                        file_name=f"Grab_Panda_SideBySide_{clean_m_str}_{selected_combined_branch.replace(' ', '_')}.csv",
                        mime="text/csv",
                        key=f"btn_dl_combined_single_csv_{c_idx}"
                    )
                with dl_col3:
                    st.download_button(
                        label=f"Download Web Report (.html) ({target_m})",
                        data=html_bytes,
                        file_name=f"CloudKitchen_Executive_Report_{clean_m_str}_{selected_combined_branch.replace(' ', '_')}.html",
                        mime="text/html",
                        help="Interactive standalone webpage for executive presentation!",
                        key=f"btn_dl_interactive_html_{c_idx}"
                    )

                st.divider()

if __name__ == "__main__":
    st.set_page_config(
        page_title="Create Report - CloudKitchen Admin Tool",
        page_icon=None,
        layout="wide"
    )
    create_report_page()
