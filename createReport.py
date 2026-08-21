import streamlit as st
import pandas as pd
import os
import io
import openpyxl
import base64
from openpyxl.utils import get_column_letter

# Helper function to normalize strings for robust mapping
def normalize_name(val):
    return str(val).strip().lower()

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
    
    # Try parsing standard MM/DD/YYYY & ISO first
    p1 = pd.to_datetime(s_clean, format='mixed', errors='coerce')
    # Try parsing with dayfirst=True (DD/MM/YYYY)
    p2 = pd.to_datetime(s_clean, dayfirst=True, format='mixed', errors='coerce')
    
    # Smart inspection: Check if days <= 7 (Week 1) exist in p1 vs p2
    if not p1.dropna().empty and not p2.dropna().empty:
        d1 = p1.dt.day.dropna()
        d2 = p2.dt.day.dropna()
        
        # If p1 has days <= 7 (Week 1) while p2 does not, p1 is MM/DD/YYYY
        if (d1 <= 7).any() and not (d2 <= 7).any():
            return p1
        # If p2 has days <= 7 (Week 1) while p1 does not, p2 is DD/MM/YYYY
        if (d2 <= 7).any() and not (d1 <= 7).any():
            return p2
            
    if p1.notna().sum() >= p2.notna().sum():
        return p1
    return p2

# Load branch mappings from mapping/mapping proj.csv if available
def load_branch_mappings():
    mapping_file = os.path.join("mapping", "mapping proj.csv")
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
        df['Branch'] = df[merchant_col].apply(lambda x: grab_branch_map.get(normalize_name(x), "Unassigned"))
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
        df_panda['Branch'] = df_panda[outlet_col].apply(lambda x: panda_branch_map.get(normalize_name(x), "Unassigned"))
        return df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col
        
    return None, None, None, None, None

# Build raw store-level Grab summary dataframe
def build_raw_grab_summary(df, date_col, merchant_col, net_sales_col):
    if df is None or df.empty or date_col not in df.columns:
        return pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])

    month_names = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                  5: 'May', 6: 'June', 7: 'July', 8: 'August',
                  9: 'September', 10: 'October', 11: 'November', 12: 'December'}
    valid_months = df[date_col].dt.month.dropna()
    month_name = month_names[int(valid_months.mode()[0])] if not valid_months.empty else "Month"
    
    pivot_sales = df.pivot_table(index=[merchant_col, 'Branch'], columns='Week', values=net_sales_col, aggfunc='sum', fill_value=0)
    
    df_count = df.copy()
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

# Build raw store-level FoodPanda summary dataframe
def build_raw_panda_summary(df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col):
    if df_panda is None or df_panda.empty or date_col_panda not in df_panda.columns:
        return pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])

    month_names = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                  5: 'May', 6: 'June', 7: 'July', 8: 'August',
                  9: 'September', 10: 'October', 11: 'November', 12: 'December'}
    valid_months = df_panda[date_col_panda].dt.month.dropna()
    month_name = month_names[int(valid_months.mode()[0])] if not valid_months.empty else "Month"
    
    pivot_sales = df_panda.pivot_table(index=[outlet_col, 'Branch'], columns='Week', values=sales_col_panda, aggfunc='sum', fill_value=0)
    pivot_orders = df_panda.pivot_table(index=[outlet_col, 'Branch'], columns='Week', values=orders_col, aggfunc='sum', fill_value=0)
    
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

# Helper to build Grab summary table with Branch column and Overall Total row
def build_grab_summary_table(df, date_col, merchant_col, net_sales_col, selected_branch):
    if df is None or df.empty:
        return pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])
        
    if selected_branch != "ALL":
        filtered = df[df['Branch'] == selected_branch]
    else:
        filtered = df.copy()
        
    if filtered.empty:
        return pd.DataFrame(columns=['Branch', 'Merchant', 'Total Net Sales', 'Total Transactions'])
        
    res = build_raw_grab_summary(filtered, date_col, merchant_col, net_sales_col)
    
    total_row = {'Branch': 'Overall Total', 'Merchant': 'All Stores'}
    for c in res.columns:
        if c not in ['Branch', 'Merchant']:
            total_row[c] = res[c].sum()
            
    df_total_row = pd.DataFrame([total_row])
    final_table = pd.concat([res, df_total_row], ignore_index=True)
    return final_table

# Helper to build FoodPanda summary table with Branch column and Overall Total row
def build_panda_summary_table(df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col, selected_branch):
    if df_panda is None or df_panda.empty:
        return pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])
        
    if selected_branch != "ALL":
        filtered = df_panda[df_panda['Branch'] == selected_branch]
    else:
        filtered = df_panda.copy()
        
    if filtered.empty:
        return pd.DataFrame(columns=['Branch', 'Outlet Name', 'Total Net Sales', 'Total Transactions'])
        
    res = build_raw_panda_summary(filtered, date_col_panda, outlet_col, sales_col_panda, orders_col)
    
    total_row = {'Branch': 'Overall Total', 'Outlet Name': 'All Stores'}
    for c in res.columns:
        if c not in ['Branch', 'Outlet Name']:
            total_row[c] = res[c].sum()
            
    df_total_row = pd.DataFrame([total_row])
    final_table = pd.concat([res, df_total_row], ignore_index=True)
    return final_table

# Generate Single Sheet Combined Excel Workbook (.xlsx)
def generate_single_sheet_excel_bytes(grab_tbl, panda_tbl, selected_branch):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Grab & FoodPanda Summary"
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
    
    # Create clear MultiIndex headers: "🛵 GRAB SUMMARY" vs "🐼 FOODPANDA SUMMARY"
    g_tuples = [("🛵 GRAB SUMMARY", col) for col in g_formatted.columns]
    b_tuples = [(" ", col) for col in blank_cols.columns]
    p_tuples = [("🐼 FOODPANDA SUMMARY", col) for col in p_formatted.columns]
    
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
def generate_interactive_html_report_bytes(grab_raw_df, panda_raw_df, g_date, p_date, g_merch, p_outlet, g_sales, p_sales, p_orders):
    g_summary_all = build_raw_grab_summary(grab_raw_df, g_date, g_merch, g_sales)
    p_summary_all = build_raw_panda_summary(panda_raw_df, p_date, p_outlet, p_sales, p_orders)

    g_records = g_summary_all.to_dict(orient="records") if not g_summary_all.empty else []
    p_records = p_summary_all.to_dict(orient="records") if not p_summary_all.empty else []

    g_branches = set(g_summary_all['Branch'].unique()) if 'Branch' in g_summary_all.columns else set()
    p_branches = set(p_summary_all['Branch'].unique()) if 'Branch' in p_summary_all.columns else set()
    all_branches = sorted(list(g_branches.union(p_branches)))
    
    if 'Unassigned' in all_branches:
        all_branches.remove('Unassigned')
        all_branches.append('Unassigned')

    g_cols = list(g_summary_all.columns)
    p_cols = list(p_summary_all.columns)

    # Base64 logo URIs for self-contained HTML rendering
    airkitchen_b64 = get_image_base64(os.path.join("images", "AirKitchen.jpg"))
    grab_b64 = get_image_base64(os.path.join("images", "grab.jpg"))
    panda_b64 = get_image_base64(os.path.join("images", "foodpanda.jpg"))

    header_logo_html = f'<img src="{airkitchen_b64}" class="logo-img" alt="AirKitchen" />' if airkitchen_b64 else '<span class="logo-text">📊</span>'
    grab_logo_html = f'<img src="{grab_b64}" class="card-icon" alt="Grab" />' if grab_b64 else '🛵'
    panda_logo_html = f'<img src="{panda_b64}" class="card-icon" alt="FoodPanda" />' if panda_b64 else '🐼'

    grab_mini_logo_html = f'<img src="{grab_b64}" class="mini-icon" alt="Grab" />' if grab_b64 else '🛵'
    panda_mini_logo_html = f'<img src="{panda_b64}" class="mini-icon" alt="FoodPanda" />' if panda_b64 else '🐼'

    branch_options_html = "".join([f'<option value="{b}">{b}</option>' for b in all_branches])
    
    # Append Trend Line header column right after Total Transactions column
    g_headers_html = "".join([f'<th>{c}</th>' for c in g_cols]) + '<th>Trend Line</th>'
    p_headers_html = "".join([f'<th>{c}</th>' for c in p_cols]) + '<th>Trend Line</th>'

    html_content = f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>AirKitchen Pro - Executive Sales Summary Report</title>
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
            align-items: center;
            gap: 16px;
            flex-wrap: wrap;
        }}
        .filter-group {{
            display: flex;
            align-items: center;
            gap: 10px;
            background: #0f172a;
            padding: 8px 14px;
            border-radius: 10px;
            border: 1px solid #334155;
        }}
        .filter-group label {{
            font-size: 13px;
            font-weight: 700;
            color: #38bdf8;
        }}
        .filter-select {{
            background-color: #1e293b;
            color: #ffffff;
            border: 1px solid #475569;
            padding: 8px 14px;
            border-radius: 8px;
            font-size: 13px;
            font-weight: 600;
            outline: none;
            cursor: pointer;
            transition: all 0.2s;
        }}
        .filter-select:hover {{
            border-color: #38bdf8;
        }}

        /* SUMMARY METRICS SECTION BEFORE TABLES */
        .summary-metrics-container {{
            margin-bottom: 28px;
        }}
        .primary-metrics {{
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 18px;
            margin-bottom: 20px;
            transition: all 0.3s ease;
        }}
        @media (max-width: 1024px) {{
            .primary-metrics {{ grid-template-columns: repeat(2, 1fr); }}
        }}
        @media (max-width: 550px) {{
            .primary-metrics {{ grid-template-columns: 1fr; }}
        }}
        .metric-box {{
            background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
            border: 1px solid var(--border-color);
            border-radius: 12px;
            padding: 18px 16px;
            text-align: center;
            box-shadow: 0 4px 6px rgba(0,0,0,0.2);
            transition: all 0.2s;
        }}
        .grab-metric-box {{
            border-color: var(--grab-theme) !important;
        }}
        .panda-metric-box {{
            border-color: var(--panda-theme) !important;
        }}
        .metric-box label {{
            font-size: 12px;
            font-weight: 700;
            color: var(--text-muted);
            text-transform: uppercase;
            letter-spacing: 0.6px;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
        }}
        .mini-icon {{
            height: 18px;
            width: 18px;
            border-radius: 4px;
            object-fit: contain;
            display: inline-block;
            vertical-align: middle;
        }}
        .metric-box .val {{
            font-size: 24px;
            font-weight: 800;
            color: #38bdf8;
            margin-top: 6px;
        }}
        .grab-val {{ color: #2dd4bf !important; }}
        .panda-val {{ color: #f472b6 !important; }}

        .weekly-metrics-section-title {{
            font-size: 14px;
            font-weight: 700;
            color: #f1f5f9;
            margin-bottom: 14px;
            display: flex;
            align-items: center;
            gap: 8px;
        }}
        .weekly-metrics-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 16px;
        }}
        .weekly-metric-card {{
            background-color: #1e293b;
            border: 1px solid #334155;
            border-radius: 12px;
            padding: 16px;
            text-align: center;
            box-shadow: 0 2px 4px rgba(0,0,0,0.15);
        }}
        .weekly-metric-card .wm-title {{
            font-size: 12px;
            font-weight: 700;
            color: #94a3b8;
        }}
        .weekly-metric-card .wm-value {{
            font-size: 20px;
            font-weight: 800;
            color: #22c55e;
            margin-top: 4px;
        }}
        .wm-sub {{
            display: flex;
            justify-content: center;
            align-items: center;
            gap: 8px;
            margin-top: 10px;
            font-size: 11px;
            font-weight: 700;
        }}
        .wm-grab-tag {{
            background-color: #042f2e;
            color: #5eead4;
            padding: 4px 8px;
            border-radius: 6px;
            border: 1px solid #0f766e;
            display: inline-flex;
            align-items: center;
            gap: 5px;
        }}
        .wm-panda-tag {{
            background-color: #4c0519;
            color: #fbcfe8;
            padding: 4px 8px;
            border-radius: 6px;
            border: 1px solid #9f1239;
            display: inline-flex;
            align-items: center;
            gap: 5px;
        }}
        .tag-icon {{
            height: 14px;
            width: 14px;
            border-radius: 3px;
            object-fit: contain;
            vertical-align: text-bottom;
        }}

        /* TABLES SECTION */
        .tables-grid {{
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 28px;
            transition: all 0.3s ease;
        }}
        @media (max-width: 1100px) {{
            .tables-grid {{ grid-template-columns: 1fr !important; }}
        }}
        .card {{
            background-color: var(--card-bg);
            border: 1px solid var(--border-color);
            border-radius: 14px;
            padding: 24px;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
            overflow: hidden;
        }}
        .card-header {{
            padding-bottom: 16px;
            margin-bottom: 18px;
            border-bottom: 3px solid;
            display: flex;
            align-items: center;
            justify-content: space-between;
        }}
        .grab-card .card-header {{ border-color: var(--grab-theme); }}
        .panda-card .card-header {{ border-color: var(--panda-theme); }}
        
        .card-header h2 {{
            font-size: 19px;
            font-weight: 800;
            letter-spacing: -0.3px;
            display: flex;
            align-items: center;
            gap: 10px;
        }}
        .card-icon {{
            height: 32px;
            width: 32px;
            border-radius: 6px;
            object-fit: contain;
        }}
        .grab-card h2 {{ color: #2dd4bf; }}
        .panda-card h2 {{ color: #f472b6; }}
        
        .table-responsive {{
            overflow-x: auto;
        }}
        table {{
            width: 100%;
            border-collapse: collapse;
            font-size: 13px;
            text-align: center !important;
            border: 1px solid var(--border-color);
        }}
        th, td {{
            text-align: center !important;
            vertical-align: middle !important;
            padding: 12px 14px;
            border: 1px solid #334155;
        }}
        th {{
            font-weight: 700;
            text-transform: uppercase;
            font-size: 12px;
            letter-spacing: 0.5px;
        }}
        .grab-card th {{
            background-color: var(--grab-theme);
            color: #ffffff;
        }}
        .panda-card th {{
            background-color: var(--panda-theme);
            color: #ffffff;
        }}
        tr:nth-child(even) td {{
            background-color: #1e293b;
        }}
        tr:nth-child(odd) td {{
            background-color: #0f172a;
        }}
        tr:hover td {{
            background-color: #334155 !important;
        }}
        tr.total-row td {{
            font-weight: 800;
            font-size: 14px;
            border-top: 2px solid #64748b;
        }}
        .grab-card tr.total-row td {{
            background-color: #043e37 !important;
            color: #ffffff !important;
        }}
        .panda-card tr.total-row td {{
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
                <h1>AirKitchen Executive Summary Report</h1>
                <p>Interactive Consolidated Grab & FoodPanda Branch Sales Summary</p>
            </div>
        </div>
        <div class="controls-box">
            <div class="filter-group">
                <label for="branchSelect">🏬 Select Branch:</label>
                <select id="branchSelect" class="filter-select" onchange="renderReport()">
                    <option value="ALL">ALL Branches</option>
                    {branch_options_html}
                </select>
            </div>
            <div class="filter-group">
                <label for="viewSelect">👁️ Select Table View:</label>
                <select id="viewSelect" class="filter-select" onchange="renderReport()">
                    <option value="BOTH">Both Tables (Default)</option>
                    <option value="GRAB">Grab Only</option>
                    <option value="PANDA">FoodPanda Only</option>
                </select>
            </div>
        </div>
    </div>

    <!-- SUMMARY METRICS SECTION BEFORE TABLES -->
    <div class="summary-metrics-container">
        <div class="primary-metrics" id="primaryMetricsContainer">
            <div class="metric-box">
                <label id="lblGrandSales">💰 Total Net Sales</label>
                <div class="val" id="metricGrandSales">₱0</div>
            </div>
            <div class="metric-box">
                <label id="lblGrandTrans">🛍️ Total Orders / Transactions</label>
                <div class="val" id="metricGrandTrans">0</div>
            </div>
            <div class="metric-box grab-metric-box" id="metricGrabBox">
                <label>{grab_mini_logo_html} Total Grab Sales</label>
                <div class="val grab-val" id="metricGrabSales">₱0</div>
            </div>
            <div class="metric-box panda-metric-box" id="metricPandaBox">
                <label>{panda_mini_logo_html} Total Panda Sales</label>
                <div class="val panda-val" id="metricPandaSales">₱0</div>
            </div>
        </div>

        <div class="weekly-metrics-section-title">
            <span>🗓️</span> Weekly Net Sales Breakdown
        </div>
        <div class="weekly-metrics-grid" id="weeklyMetricsContainer">
            <!-- Weekly Cards rendered dynamically by JS -->
        </div>
    </div>

    <div class="tables-grid" id="tablesGrid">
        <!-- GRAB SUMMARY CARD -->
        <div class="card grab-card" id="grabCard">
            <div class="card-header">
                <h2>
                    {grab_logo_html}
                    GRAB SUMMARY
                </h2>
            </div>
            <div class="table-responsive">
                <table id="grabTable">
                    <thead>
                        <tr>
                            {g_headers_html}
                        </tr>
                    </thead>
                    <tbody id="grabTbody"></tbody>
                </table>
            </div>
        </div>

        <!-- FOODPANDA SUMMARY CARD -->
        <div class="card panda-card" id="pandaCard">
            <div class="card-header">
                <h2>
                    {panda_logo_html}
                    FOODPANDA SUMMARY
                </h2>
            </div>
            <div class="table-responsive">
                <table id="pandaTable">
                    <thead>
                        <tr>
                            {p_headers_html}
                        </tr>
                    </thead>
                    <tbody id="pandaTbody"></tbody>
                </table>
            </div>
        </div>
    </div>

    <script>
        const grabData = {pd.Series(g_records).to_json(orient='records')};
        const pandaData = {pd.Series(p_records).to_json(orient='records')};
        const gCols = {g_cols};
        const pCols = {p_cols};
        
        const grabB64 = "{grab_b64}";
        const pandaB64 = "{panda_b64}";

        const grabTagIcon = grabB64 ? '<img src="' + grabB64 + '" class="tag-icon" alt="Grab" />' : '🛵 ';
        const pandaTagIcon = pandaB64 ? '<img src="' + pandaB64 + '" class="tag-icon" alt="Panda" />' : '🐼 ';

        function formatNum(val) {{
            if (val === null || val === undefined || isNaN(val)) return "0";
            return Math.round(val).toLocaleString();
        }}

        // Sparkline Mini Trendline SVG Generator
        function generateSparklineSVG(values) {{
            if (!values || values.length === 0) return '-';
            const allZero = values.every(v => v === 0);
            if (allZero) {{
                return '<span style="color:#94a3b8; font-size:11px;">➖ ₱0</span>';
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
            const selectedBranch = document.getElementById('branchSelect').value;
            const selectedView = document.getElementById('viewSelect').value;
            
            // 1. Filter Grab & Panda Data based on Branch
            let fGrab = grabData;
            if (selectedBranch !== "ALL") {{
                fGrab = grabData.filter(item => item['Branch'] === selectedBranch);
            }}

            let fPanda = pandaData;
            if (selectedBranch !== "ALL") {{
                fPanda = pandaData.filter(item => item['Branch'] === selectedBranch);
            }}

            // 2. Determine target data sets based on selectedView (BOTH, GRAB, PANDA)
            let activeGrab = (selectedView === 'PANDA') ? [] : fGrab;
            let activePanda = (selectedView === 'GRAB') ? [] : fPanda;

            // Compute Platform Sales & Transactions based on currently active tables
            let totalGrabSales = activeGrab.reduce((sum, r) => sum + (Number(r['Total Net Sales']) || 0), 0);
            let totalPandaSales = activePanda.reduce((sum, r) => sum + (Number(r['Total Net Sales']) || 0), 0);
            let grandSales = totalGrabSales + totalPandaSales;

            let totalGrabTrans = activeGrab.reduce((sum, r) => sum + (Number(r['Total Transactions']) || 0), 0);
            let totalPandaTrans = activePanda.reduce((sum, r) => sum + (Number(r['Total Transactions']) || 0), 0);
            let grandTrans = totalGrabTrans + totalPandaTrans;

            document.getElementById('metricGrandSales').textContent = '₱' + Math.round(grandSales).toLocaleString();
            document.getElementById('metricGrandTrans').textContent = Math.round(grandTrans).toLocaleString();
            document.getElementById('metricGrabSales').textContent = '₱' + Math.round(totalGrabSales).toLocaleString();
            document.getElementById('metricPandaSales').textContent = '₱' + Math.round(totalPandaSales).toLocaleString();

            // Label customization based on selected view
            const lblSales = document.getElementById('lblGrandSales');
            const lblTrans = document.getElementById('lblGrandTrans');
            const metricGrabBox = document.getElementById('metricGrabBox');
            const metricPandaBox = document.getElementById('metricPandaBox');
            const primaryMetrics = document.getElementById('primaryMetricsContainer');

            if (selectedView === 'GRAB') {{
                lblSales.innerHTML = grabTagIcon + " Grab Total Net Sales";
                lblTrans.innerHTML = grabTagIcon + " Grab Total Transactions";
                metricGrabBox.style.display = "none";
                metricPandaBox.style.display = "none";
                primaryMetrics.style.gridTemplateColumns = "1fr 1fr";
            }} else if (selectedView === 'PANDA') {{
                lblSales.innerHTML = pandaTagIcon + " FoodPanda Total Net Sales";
                lblTrans.innerHTML = pandaTagIcon + " FoodPanda Total Orders";
                metricGrabBox.style.display = "none";
                metricPandaBox.style.display = "none";
                primaryMetrics.style.gridTemplateColumns = "1fr 1fr";
            }} else {{
                lblSales.innerHTML = "💰 Total Net Sales (Combined)";
                lblTrans.innerHTML = "🛍️ Total Orders / Transactions";
                metricGrabBox.style.display = "block";
                metricPandaBox.style.display = "block";
                primaryMetrics.style.gridTemplateColumns = "repeat(4, 1fr)";
            }}

            // 3. Compute Weekly Breakdown Metrics dynamically per week & per platform based on active view
            const allCols = Array.from(new Set([...gCols, ...pCols])).filter(c => c !== 'Branch' && c !== 'Merchant' && c !== 'Outlet Name' && c !== 'Total Net Sales' && c !== 'Total Transactions');
            const weeklyContainer = document.getElementById('weeklyMetricsContainer');
            weeklyContainer.innerHTML = '';

            allCols.forEach(wCol => {{
                let wSalesG = activeGrab.reduce((sum, r) => sum + (Number(r[wCol]) || 0), 0);
                let wSalesP = activePanda.reduce((sum, r) => sum + (Number(r[wCol]) || 0), 0);
                let wTotal = wSalesG + wSalesP;

                let card = document.createElement('div');
                card.className = 'weekly-metric-card';
                
                let subHtml = '';
                if (selectedView === 'BOTH') {{
                    subHtml = `
                        <div class="wm-sub">
                            <span class="wm-grab-tag">${{grabTagIcon}} ₱${{Math.round(wSalesG).toLocaleString()}}</span>
                            <span class="wm-panda-tag">${{pandaTagIcon}} ₱${{Math.round(wSalesP).toLocaleString()}}</span>
                        </div>
                    `;
                }} else if (selectedView === 'GRAB') {{
                    subHtml = `<div class="wm-sub"><span class="wm-grab-tag">${{grabTagIcon}} Grab Only</span></div>`;
                }} else if (selectedView === 'PANDA') {{
                    subHtml = `<div class="wm-sub"><span class="wm-panda-tag">${{pandaTagIcon}} Panda Only</span></div>`;
                }}

                card.innerHTML = `
                    <div class="wm-title">${{wCol}} Net Sales</div>
                    <div class="wm-value">₱${{Math.round(wTotal).toLocaleString()}}</div>
                    ${{subHtml}}
                `;
                weeklyContainer.appendChild(card);
            }});

            // 4. Table View Selection Filter (Both, Grab Only, FoodPanda Only)
            const grabCard = document.getElementById('grabCard');
            const pandaCard = document.getElementById('pandaCard');
            const tablesGrid = document.getElementById('tablesGrid');

            if (selectedView === 'GRAB') {{
                grabCard.style.display = 'block';
                pandaCard.style.display = 'none';
                tablesGrid.style.gridTemplateColumns = '1fr';
            }} else if (selectedView === 'PANDA') {{
                grabCard.style.display = 'none';
                pandaCard.style.display = 'block';
                tablesGrid.style.gridTemplateColumns = '1fr';
            }} else {{
                grabCard.style.display = 'block';
                pandaCard.style.display = 'block';
                tablesGrid.style.gridTemplateColumns = '1fr 1fr';
            }}

            // Identify week columns for Grab and Panda sparklines
            const gWeekCols = gCols.filter(c => c !== 'Branch' && c !== 'Merchant' && c !== 'Total Net Sales' && c !== 'Total Transactions');
            const pWeekCols = pCols.filter(c => c !== 'Branch' && c !== 'Outlet Name' && c !== 'Total Net Sales' && c !== 'Total Transactions');

            // 5. Render Grab Table Rows with Trend Line Column after Total Transactions
            const grabTbody = document.getElementById('grabTbody');
            grabTbody.innerHTML = '';
            
            let gTotals = {{}};
            gCols.forEach(c => gTotals[c] = 0);

            fGrab.forEach(row => {{
                let tr = document.createElement('tr');
                gCols.forEach((col, idx) => {{
                    let td = document.createElement('td');
                    let val = row[col];
                    if (idx >= 2) {{
                        td.textContent = formatNum(val);
                        gTotals[col] += (Number(val) || 0);
                    }} else {{
                        td.textContent = val || '';
                    }}
                    tr.appendChild(td);
                }});
                
                // Append Trend Line cell after Total Transactions column
                let rowWeekVals = gWeekCols.map(c => Number(row[c]) || 0);
                let tdTrend = document.createElement('td');
                tdTrend.innerHTML = generateSparklineSVG(rowWeekVals);
                tr.appendChild(tdTrend);

                grabTbody.appendChild(tr);
            }});

            if (fGrab.length > 0) {{
                let totTr = document.createElement('tr');
                totTr.className = 'total-row';
                gCols.forEach((col, idx) => {{
                    let td = document.createElement('td');
                    if (idx === 0) {{
                        td.textContent = 'Overall Total';
                    }} else if (idx === 1) {{
                        td.textContent = 'All Stores';
                    }} else {{
                        td.textContent = formatNum(gTotals[col]);
                    }}
                    totTr.appendChild(td);
                }});

                // Append Trend Line cell for Grab Overall Total row
                let totWeekVals = gWeekCols.map(c => gTotals[c] || 0);
                let totTdTrend = document.createElement('td');
                totTdTrend.innerHTML = generateSparklineSVG(totWeekVals);
                totTr.appendChild(totTdTrend);

                grabTbody.appendChild(totTr);
            }}

            // 6. Render Panda Table Rows with Trend Line Column after Total Transactions
            const pandaTbody = document.getElementById('pandaTbody');
            pandaTbody.innerHTML = '';

            let pTotals = {{}};
            pCols.forEach(c => pTotals[c] = 0);

            fPanda.forEach(row => {{
                let tr = document.createElement('tr');
                pCols.forEach((col, idx) => {{
                    let td = document.createElement('td');
                    let val = row[col];
                    if (idx >= 2) {{
                        td.textContent = formatNum(val);
                        pTotals[col] += (Number(val) || 0);
                    }} else {{
                        td.textContent = val || '';
                    }}
                    tr.appendChild(td);
                }});

                // Append Trend Line cell after Total Transactions column
                let rowWeekVals = pWeekCols.map(c => Number(row[c]) || 0);
                let tdTrend = document.createElement('td');
                tdTrend.innerHTML = generateSparklineSVG(rowWeekVals);
                tr.appendChild(tdTrend);

                pandaTbody.appendChild(tr);
            }});

            if (fPanda.length > 0) {{
                let totTr = document.createElement('tr');
                totTr.className = 'total-row';
                pCols.forEach((col, idx) => {{
                    let td = document.createElement('td');
                    if (idx === 0) {{
                        td.textContent = 'Overall Total';
                    }} else if (idx === 1) {{
                        td.textContent = 'All Stores';
                    }} else {{
                        td.textContent = formatNum(pTotals[col]);
                    }}
                    totTr.appendChild(td);
                }});

                // Append Trend Line cell for FoodPanda Overall Total row
                let totWeekVals = pWeekCols.map(c => pTotals[c] || 0);
                let totTdTrend = document.createElement('td');
                totTdTrend.innerHTML = generateSparklineSVG(totWeekVals);
                totTr.appendChild(totTdTrend);

                pandaTbody.appendChild(totTr);
            }}
        }}

        // Initial Render
        renderReport();
    </script>
</body>
</html>"""
    return html_content.encode('utf-8')

def create_report_page():
    st.title("📊 Create Report")
    st.markdown("Upload your CSV file from Grab or Panda to generate reports")
    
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
                st.success(f"✅ {len(uploaded_files)} file(s) uploaded successfully")
                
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
                    # Retrieve currently selected branch from session state
                    selected_branch = st.session_state.get("grab_branch_filter", "ALL")
                    
                    if selected_branch != "ALL":
                        filtered_df = df[df['Branch'] == selected_branch]
                    else:
                        filtered_df = df.copy()

                    # SECTION 1: Raw Data Preview
                    st.subheader("📋 Raw Data Preview")
                    st.dataframe(df, use_container_width=True, hide_index=True)
                    
                    st.divider()

                    # SECTION 2: Summary Statistics
                    st.subheader(f"📊 Summary ({selected_branch})")
                    
                    total_sales = filtered_df[net_sales_col].sum()
                    total_transactions = len(filtered_df)
                    avg_transaction = total_sales / total_transactions if total_transactions > 0 else 0
                    
                    stat_col1, stat_col2, stat_col3 = st.columns(3)
                    with stat_col1:
                        st.metric("Total Net Sales", f"₱{total_sales:,.2f}")
                    with stat_col2:
                        st.metric("Total Transactions", f"{total_transactions:,}")
                    with stat_col3:
                        st.metric("Average per Transaction", f"₱{avg_transaction:,.2f}")
                    
                    # Weekly Net Sales metrics for every available week
                    month_names = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                                  5: 'May', 6: 'June', 7: 'July', 8: 'August',
                                  9: 'September', 10: 'October', 11: 'November', 12: 'December'}
                    valid_months = filtered_df[date_col].dt.month.dropna()
                    m_name = month_names[int(valid_months.mode()[0])] if not valid_months.empty else "Month"
                    
                    week_order = ['Week 1', 'Week 2', 'Week 3', 'Week 4']
                    avail_weeks = [w for w in week_order if w in filtered_df['Week'].dropna().unique()]
                    
                    if avail_weeks:
                        st.markdown("##### 🗓️ Weekly Net Sales Breakdown")
                        w_cols = st.columns(len(avail_weeks))
                        for idx, w in enumerate(avail_weeks):
                            w_sales = filtered_df[filtered_df['Week'] == w][net_sales_col].sum()
                            with w_cols[idx]:
                                st.metric(f"{m_name} {w} Net Sales", f"₱{w_sales:,.2f}")

                    st.divider()
                    
                    # BRANCH FILTER DROPDOWN ABOVE PIVOT TABLE
                    branch_options = ["ALL", "Angeles City", "Caloocan City", "Quezon City", "San Fernando City"]
                    other_branches = [b for b in df['Branch'].unique() if b not in branch_options]
                    if other_branches:
                        branch_options.extend(sorted(other_branches))
                        
                    st.markdown("##### 🏬 Filter by Branch")
                    st.selectbox(
                        "Select Branch",
                        options=branch_options,
                        key="grab_branch_filter"
                    )

                    # SECTION 3: Summary Table with Overall Total Row
                    st.subheader(f"📈 Summary by Merchant & Week ({selected_branch})")
                    
                    # Display available weeks indicator badge
                    avail_w = [w for w in ['Week 1', 'Week 2', 'Week 3', 'Week 4'] if w in df['Week'].dropna().unique()]
                    if avail_w:
                        avail_w_str = ", ".join([f"**{m_name} {w}**" for w in avail_w])
                        st.info(f"🗓️ **Available Weeks in CSV:** {avail_w_str}")
                    
                    grab_summary_tbl = build_grab_summary_table(df, date_col, merchant_col, net_sales_col, selected_branch)
                    
                    if grab_summary_tbl is None or grab_summary_tbl.empty:
                        st.info(f"ℹ️ No transaction records found for branch: **{selected_branch}**")
                    else:
                        formatted_grab_summary = grab_summary_tbl.copy()
                        for c in formatted_grab_summary.columns:
                            if c not in ['Branch', 'Merchant']:
                                formatted_grab_summary[c] = formatted_grab_summary[c].apply(lambda x: f"{int(round(x)):,}")
                        
                        st.dataframe(formatted_grab_summary, use_container_width=True, hide_index=True)
                        
                        # Individual download button for Grab
                        csv_grab = formatted_grab_summary.to_csv(index=False).encode('utf-8')
                        st.download_button(
                            label="📥 Download Grab Summary CSV",
                            data=csv_grab,
                            file_name=f"Grab_Summary_{selected_branch.replace(' ', '_')}.csv",
                            mime="text/csv",
                            key="btn_dl_grab_csv"
                        )
                    
        with col2:
            st.subheader("ℹ️ Instructions")
            st.info("""
            **Steps:**
            1. Export CSV file(s) from Grab (up to 10)
            2. Upload the file(s) above
            3. Use the **Filter by Branch** dropdown to select a branch or **ALL**
            4. Review and download summary reports
            """)
    
    # ==================== PANDA CSV TAB ====================
    with tab_panda:
        head_col1, head_col2 = st.columns([0.08, 0.92])
        with head_col1:
            if os.path.exists(panda_img_path):
                st.image(panda_img_path, width=38)
        with head_col2:
            st.subheader("Upload FoodPanda CSV File")
        col1, col2 = st.columns([2, 1])
        
        with col1:
            uploaded_file_panda = st.file_uploader(
                "Choose a Panda CSV file",
                type="csv",
                help="Upload your exported Panda CSV file",
                key="panda_uploader"
            )
            
            if uploaded_file_panda is not None:
                st.success(f"✅ File uploaded: {uploaded_file_panda.name}")
                
                col_a, col_b, col_c = st.columns(3)
                with col_a:
                    st.metric("File Name", uploaded_file_panda.name)
                with col_b:
                    st.metric("File Size", f"{uploaded_file_panda.size / 1024:.1f} KB")
                with col_c:
                    st.metric("Status", "Ready")
                
                df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col = process_panda_data(uploaded_file_panda, panda_branch_map)
                
                if df_panda is not None:
                    selected_panda_branch = st.session_state.get("panda_branch_filter", "ALL")
                    
                    if selected_panda_branch != "ALL":
                        filtered_df_panda = df_panda[df_panda['Branch'] == selected_panda_branch]
                    else:
                        filtered_df_panda = df_panda.copy()
                        
                    # SECTION 1: Raw Data Preview
                    st.subheader("📋 Raw Data Preview")
                    st.dataframe(df_panda, use_container_width=True, hide_index=True)
                    
                    st.divider()
                    
                    # SECTION 2: Summary Statistics
                    st.subheader(f"📊 Summary ({selected_panda_branch})")
                    
                    total_sales = filtered_df_panda[sales_col_panda].sum()
                    total_orders = filtered_df_panda[orders_col].sum()
                    
                    stat_col1, stat_col2, stat_col3 = st.columns(3)
                    with stat_col1:
                        st.metric("Total Net Sales", f"₱{total_sales:,.2f}")
                    with stat_col2:
                        st.metric("Total Orders", f"{int(total_orders):,}")
                    with stat_col3:
                        st.metric("Average per Order", f"₱{total_sales / total_orders:,.2f}" if total_orders > 0 else "₱0.00")
                    
                    # Weekly Net Sales metrics for every available week
                    month_names = {1: 'January', 2: 'February', 3: 'March', 4: 'April', 
                                  5: 'May', 6: 'June', 7: 'July', 8: 'August',
                                  9: 'September', 10: 'October', 11: 'November', 12: 'December'}
                    valid_months_p = filtered_df_panda[date_col_panda].dt.month.dropna()
                    m_name_p = month_names[int(valid_months_p.mode()[0])] if not valid_months_p.empty else "Month"
                    
                    week_order = ['Week 1', 'Week 2', 'Week 3', 'Week 4']
                    avail_weeks_p = [w for w in week_order if w in filtered_df_panda['Week'].dropna().unique()]
                    
                    if avail_weeks_p:
                        st.markdown("##### 🗓️ Weekly Net Sales Breakdown")
                        w_cols_p = st.columns(len(avail_weeks_p))
                        for idx, w in enumerate(avail_weeks_p):
                            w_sales_p = filtered_df_panda[filtered_df_panda['Week'] == w][sales_col_panda].sum()
                            with w_cols_p[idx]:
                                st.metric(f"{m_name_p} {w} Net Sales", f"₱{w_sales_p:,.2f}")

                    st.divider()
                    
                    # BRANCH FILTER DROPDOWN
                    panda_branch_options = ["ALL", "Angeles City", "Caloocan City", "Quezon City", "San Fernando City"]
                    other_panda_branches = [b for b in df_panda['Branch'].unique() if b not in panda_branch_options]
                    if other_panda_branches:
                        panda_branch_options.extend(sorted(other_panda_branches))
                        
                    st.markdown("##### 🏬 Filter by Branch")
                    st.selectbox(
                        "Select Branch",
                        options=panda_branch_options,
                        key="panda_branch_filter"
                    )

                    # SECTION 3: Pivot Table with Overall Total Row
                    st.subheader(f"📈 Summary by Outlet & Week ({selected_panda_branch})")
                    
                    # Display available weeks indicator badge
                    avail_w_p = [w for w in ['Week 1', 'Week 2', 'Week 3', 'Week 4'] if w in df_panda['Week'].dropna().unique()]
                    if avail_w_p:
                        avail_w_p_str = ", ".join([f"**{m_name_p} {w}**" for w in avail_w_p])
                        st.info(f"🗓️ **Available Weeks in CSV:** {avail_w_p_str}")

                    panda_summary_tbl = build_panda_summary_table(df_panda, date_col_panda, outlet_col, sales_col_panda, orders_col, selected_panda_branch)
                    
                    if panda_summary_tbl is None or panda_summary_tbl.empty:
                        st.info(f"ℹ️ No order records found for branch: **{selected_panda_branch}**")
                    else:
                        formatted_panda_summary = panda_summary_tbl.copy()
                        for c in formatted_panda_summary.columns:
                            if c not in ['Branch', 'Outlet Name']:
                                formatted_panda_summary[c] = formatted_panda_summary[c].apply(lambda x: f"{int(round(x)):,}")
                        
                        st.dataframe(formatted_panda_summary, use_container_width=True, hide_index=True)
                        
                        # Individual download button for Panda
                        csv_panda = formatted_panda_summary.to_csv(index=False).encode('utf-8')
                        st.download_button(
                            label="📥 Download FoodPanda Summary CSV",
                            data=csv_panda,
                            file_name=f"FoodPanda_Summary_{selected_panda_branch.replace(' ', '_')}.csv",
                            mime="text/csv",
                            key="btn_dl_panda_csv"
                        )
                        
        with col2:
            st.subheader("ℹ️ Instructions")
            st.info("""
            **Steps:**
            1. Export CSV from Panda
            2. Upload the file
            3. Use the **Filter by Branch** dropdown to select a branch or **ALL**
            4. Review and download summary reports
            """)

    # ==================== COMBINED GRAB / PANDA TAB ====================
    with tab_combined:
        head_col1, head_col2 = st.columns([0.08, 0.92])
        with head_col1:
            st.write("📥")
        with head_col2:
            st.subheader("Grab & FoodPanda Combined Summary Download")
            
        st.markdown("Upload Grab and/or FoodPanda CSV files directly below to generate and download consolidated side-by-side reports.")
        
        # Dedicated Uploaders for Combined Tab
        col_u1, col_u2 = st.columns(2)
        with col_u1:
            st.markdown("##### 🛵 Upload Grab CSV File(s)")
            comb_grab_files = st.file_uploader(
                "Choose Grab CSV file(s)",
                type="csv",
                accept_multiple_files=True,
                help="Upload exported Grab CSV file(s)",
                key="combined_grab_uploader"
            )
        with col_u2:
            st.markdown("##### 🐼 Upload FoodPanda CSV File")
            comb_panda_file = st.file_uploader(
                "Choose FoodPanda CSV file",
                type="csv",
                accept_multiple_files=False,
                help="Upload exported FoodPanda CSV file",
                key="combined_panda_uploader"
            )

        st.divider()
        
        # Determine active files: Prefer files uploaded in Tab 3, fallback to Tab 1 / Tab 2 if empty
        grab_files = comb_grab_files if comb_grab_files else st.session_state.get("grab_uploader")
        panda_file = comb_panda_file if comb_panda_file else st.session_state.get("panda_uploader")
        
        has_grab = bool(grab_files)
        has_panda = bool(panda_file)
        
        # Display Upload Status Checklist
        st.subheader("📋 Active Upload Status")
        col_status1, col_status2 = st.columns(2)
        with col_status1:
            if has_grab:
                st.success(f"✅ **Grab CSV**: {len(grab_files)} file(s) active")
            else:
                st.info("ℹ️ **Grab CSV**: No file uploaded")
                
        with col_status2:
            if has_panda:
                st.success("✅ **FoodPanda CSV**: File active")
            else:
                st.info("ℹ️ **FoodPanda CSV**: No file uploaded")
                
        st.divider()
        
        # REMOVED BOTH-FILES RESTRICTION: Require AT LEAST ONE file (Grab or FoodPanda)
        if not (has_grab or has_panda):
            st.info("ℹ️ Please upload at least one CSV file (Grab or FoodPanda) above to view preview and download reports.")
        else:
            st.subheader("🏬 Select Branch for Download")
            
            branch_options_combined = ["ALL", "Angeles City", "Caloocan City", "Quezon City", "San Fernando City"]
            selected_combined_branch = st.selectbox(
                "Filter Branch (Select 'ALL' or a specific branch)",
                options=branch_options_combined,
                index=0,
                key="combined_branch_filter"
            )
            
            st.divider()
            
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
                
            grab_tbl = build_grab_summary_table(grab_df, g_date, g_merch, g_sales, selected_combined_branch)
            panda_tbl = build_panda_summary_table(panda_df, p_date, p_outlet, p_sales, p_orders, selected_combined_branch)
            
            st.subheader(f"👁️ Single-Sheet Side-by-Side Full-Screen Preview ({selected_combined_branch})")
            st.info("💡 **Full Screen Tip**: Hover over the combined table below and click the **Full Screen icon** (⛶) at the top-right to view tables across your full screen!")
            
            combined_preview_df = build_combined_side_by_side_preview(grab_tbl, panda_tbl)
            st.dataframe(combined_preview_df, use_container_width=True, hide_index=True)
            
            st.divider()
            
            # Generate Download Bytes
            excel_bytes = generate_single_sheet_excel_bytes(grab_tbl, panda_tbl, selected_combined_branch)
            csv_bytes = generate_combined_csv_bytes(grab_tbl, panda_tbl, selected_combined_branch)
            
            # Ensure valid DataFrames for HTML generator
            html_grab_df = grab_df if grab_df is not None else pd.DataFrame(columns=['Branch', g_merch, g_date, g_sales])
            html_panda_df = panda_df if panda_df is not None else pd.DataFrame(columns=['Branch', p_outlet, p_date, p_sales, p_orders])
            
            html_bytes = generate_interactive_html_report_bytes(
                html_grab_df, html_panda_df, g_date, p_date, g_merch, p_outlet, g_sales, p_sales, p_orders
            )
            
            st.subheader("📥 Download Options (Single Sheet & Executive Web Page)")
            dl_col1, dl_col2, dl_col3 = st.columns(3)
            with dl_col1:
                st.download_button(
                    label="📊 Download Excel Summary (.xlsx)",
                    data=excel_bytes,
                    file_name=f"Grab_Panda_SideBySide_Summary_{selected_combined_branch.replace(' ', '_')}.xlsx",
                    mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    help="Single sheet containing Grab & FoodPanda side-by-side summary!",
                    key="btn_dl_single_excel"
                )
            with dl_col2:
                st.download_button(
                    label="📄 Download CSV Summary (.csv)",
                    data=csv_bytes,
                    file_name=f"Grab_Panda_SideBySide_Summary_{selected_combined_branch.replace(' ', '_')}.csv",
                    mime="text/csv",
                    key="btn_dl_combined_single_csv"
                )
            with dl_col3:
                st.download_button(
                    label="🌐 Download Interactive Web Report (.html)",
                    data=html_bytes,
                    file_name=f"AirKitchen_Executive_Report_{selected_combined_branch.replace(' ', '_')}.html",
                    mime="text/html",
                    help="Interactive standalone webpage for executive presentation!",
                    key="btn_dl_interactive_html"
                )

if __name__ == "__main__":
    st.set_page_config(
        page_title="Create Report - AirKitchen",
        page_icon="📊",
        layout="wide"
    )
    create_report_page()
