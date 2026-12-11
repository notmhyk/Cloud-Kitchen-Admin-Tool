import streamlit as st
import os

def dashboard_page():
    st.title("CloudKitchen Admin Tool Dashboard")
    st.markdown("Welcome to **CloudKitchen Admin Tool** — your central hub for Grab and FoodPanda sales analytics and report generation.")
    
    st.divider()
    
    # Overview Metrics / Key Highlights
    st.subheader("Quick Overview")
    col1, col2, col3, col4 = st.columns(4)
    
    with col1:
        st.metric(label="Supported Platforms", value="2", delta="Grab & FoodPanda")
    with col2:
        st.metric(label="Report Types", value="Weekly Pivots", delta="Sales & Orders")
    with col3:
        st.metric(label="Data Processing", value="Automated", delta="Instant Parsing")
    with col4:
        st.metric(label="System Status", value="Active", delta="Ready")
        
    st.divider()
    
    # Features & Workflow
    st.subheader("Key Features")
    
    feat_col1, feat_col2, feat_col3 = st.columns(3)
    grab_img = os.path.join("images", "grab.jpg")
    panda_img = os.path.join("images", "foodpanda.jpg")
    
    with feat_col1:
        if os.path.exists(grab_img):
            st.image(grab_img, width=42)
        st.info("""
        ### Grab CSV Reports
        - **Automatic Date Detection**: Flexibly parses timestamps.
        - **Merchant Aggregation**: Instant weekly totals for sales & orders.
        - **Raw Data Preview**: Inspect original CSV data easily.
        """)
        
    with feat_col2:
        if os.path.exists(panda_img):
            st.image(panda_img, width=42)
        st.success("""
        ### FoodPanda CSV Reports
        - **Outlet Breakdown**: Groups sales and order counts per outlet.
        - **Smart Column Detection**: Auto-detects net sales & order numbers.
        - **Structured Pivot Tables**: Detailed metrics sorted by total sales.
        """)

    with feat_col3:
        st.warning("""
        ### Image Extractor & Renamer
        - **Filename Extractor**: Instant extraction of exact dish names without format extensions.
        - **1-Click Copy & Multi-Export**: Download as TXT, CSV, Excel, or copy directly.
        - **Suffix Switcher**: Quickly change `- Sharing` ↔ `- Solo` & batch rename.
        """)

    st.divider()
    
    # Get Started Call to Action
    st.markdown("### Ready to create a report?")
    st.markdown("Select **Create Report** from the sidebar navigation menu to upload your CSV file and generate reports.")

if __name__ == "__main__":
    from PIL import Image
    try:
        icon = Image.open("images/CloudKitchen.jpg")
    except Exception:
        icon = None
        
    st.set_page_config(
        page_title="Dashboard - CloudKitchen Admin Tool",
        page_icon=icon,
        layout="wide",
        initial_sidebar_state="expanded"
    )
    dashboard_page()
