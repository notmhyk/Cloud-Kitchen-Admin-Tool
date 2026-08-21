import streamlit as st
from PIL import Image
import os

from dashboard import dashboard_page
from createReport import create_report_page
from addNewMenu import add_new_menu_page
from imageDownloader import image_downloader_page
from style import apply_custom_styles

# Load tab icon image if available
image_path = os.path.join("images", "AirKitchen.jpg")
try:
    page_icon_img = Image.open(image_path)
except Exception:
    page_icon_img = "📊"

# Page configuration
st.set_page_config(
    page_title="AirKitchen - Report Maker",
    page_icon=page_icon_img,
    layout="wide",
    initial_sidebar_state="expanded"
)

# Apply custom styles from style.py
apply_custom_styles()

def main():
    st.sidebar.title("AirKitchen")
    
    # Initialize session state for active page
    if "current_page" not in st.session_state:
        st.session_state["current_page"] = "Dashboard"

    # Sidebar Navigation Buttons (No radio buttons)
    if st.sidebar.button(
        "📊 Dashboard",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Dashboard" else "secondary",
        key="btn_dashboard"
    ):
        st.session_state["current_page"] = "Dashboard"
        st.rerun()

    if st.sidebar.button(
        "📝 Create Report",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Create Report" else "secondary",
        key="btn_create_report"
    ):
        st.session_state["current_page"] = "Create Report"
        st.rerun()

    if st.sidebar.button(
        "🍽️ Add New Menu",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Add New Menu" else "secondary",
        key="btn_add_new_menu"
    ):
        st.session_state["current_page"] = "Add New Menu"
        st.rerun()

    if st.sidebar.button(
        "🖼️ Image Downloader",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Image Downloader" else "secondary",
        key="btn_image_downloader"
    ):
        st.session_state["current_page"] = "Image Downloader"
        st.rerun()

    # Page routing
    if st.session_state["current_page"] == "Dashboard":
        dashboard_page()
    elif st.session_state["current_page"] == "Create Report":
        create_report_page()
    elif st.session_state["current_page"] == "Add New Menu":
        add_new_menu_page()
    elif st.session_state["current_page"] == "Image Downloader":
        image_downloader_page()

if __name__ == "__main__":
    main()

