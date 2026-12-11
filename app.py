import streamlit as st
from PIL import Image
import hmac
import os

from dashboard import dashboard_page
from createReport import create_report_page
from addNewMenu import add_new_menu_page
from imageDownloader import image_downloader_page
from viewCsvData import view_csv_data_page
from imageConverter import image_converter_page
from imagePixelConverter import image_pixel_converter_page
from imageRenamer import image_renamer_page
from style import apply_custom_styles

# Load tab icon image if available
image_path = os.path.join("images", "CloudKitchen.jpg")
try:
    page_icon_img = Image.open(image_path)
except Exception:
    page_icon_img = None

# Page configuration
st.set_page_config(
    page_title="CloudKitchen Admin Tool",
    page_icon=page_icon_img,
    layout="wide",
    initial_sidebar_state="expanded"
)

# Apply custom styles from style.py
apply_custom_styles()

def get_configured_password():
    """Read APP_PASSWORD from Streamlit secrets or environment variables."""
    try:
        secret_pw = st.secrets.get("APP_PASSWORD")
        if secret_pw:
            return str(secret_pw)
    except Exception:
        pass

    env_pw = os.environ.get("APP_PASSWORD")
    if env_pw:
        return env_pw

    return None


def require_password():
    """Gate access behind a password check; returns True once authenticated."""
    if st.session_state.get("authenticated", False):
        return True

    expected_password = get_configured_password()

    _, center_col, _ = st.columns([1, 1.4, 1])
    with center_col:
        st.markdown("<br>", unsafe_allow_html=True)
        if os.path.exists(image_path):
            logo_c1, logo_c2, logo_c3 = st.columns([1, 1, 1])
            with logo_c2:
                st.image(image_path, width=96)

        st.markdown(
            "<h2 style='text-align: center; margin-bottom: 0.25rem;'>CloudKitchen Admin Tool</h2>"
            "<p style='text-align: center; opacity: 0.75; margin-top: 0;'>Restricted Access — Enter password to continue</p>",
            unsafe_allow_html=True,
        )

        if not expected_password:
            st.error(
                "Access is locked because `APP_PASSWORD` is not configured. "
                "Set `APP_PASSWORD` in `.streamlit/secrets.toml` or as an environment variable."
            )
            return False

        with st.form("login_form", clear_on_submit=True):
            entered_password = st.text_input(
                "Password",
                type="password",
                placeholder="Enter admin password",
            )
            submitted = st.form_submit_button("Unlock", type="primary", use_container_width=True)

        if submitted:
            if hmac.compare_digest(
                entered_password.encode("utf-8"),
                expected_password.encode("utf-8"),
            ):
                st.session_state["authenticated"] = True
                st.rerun()
            else:
                st.error("Incorrect password. Please try again.")

    return False


def main():
    if not require_password():
        return

    st.sidebar.title("CloudKitchen Admin Tool")
    
    # Initialize session state for active page
    if "current_page" not in st.session_state:
        st.session_state["current_page"] = "Dashboard"

    # Sidebar Navigation Buttons (No radio buttons)
    if st.sidebar.button(
        "Dashboard",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Dashboard" else "secondary",
        key="btn_dashboard"
    ):
        st.session_state["current_page"] = "Dashboard"
        st.rerun()

    if st.sidebar.button(
        "Create Report",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Create Report" else "secondary",
        key="btn_create_report"
    ):
        st.session_state["current_page"] = "Create Report"
        st.rerun()

    if st.sidebar.button(
        "Add New Menu",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Add New Menu" else "secondary",
        key="btn_add_new_menu"
    ):
        st.session_state["current_page"] = "Add New Menu"
        st.rerun()

    if st.sidebar.button(
        "Image Downloader",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Image Downloader" else "secondary",
        key="btn_image_downloader"
    ):
        st.session_state["current_page"] = "Image Downloader"
        st.rerun()

    if st.sidebar.button(
        "View CSV Data",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "View CSV Data" else "secondary",
        key="btn_view_csv_data"
    ):
        st.session_state["current_page"] = "View CSV Data"
        st.rerun()

    if st.sidebar.button(
        "Image Converter",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Image Converter" else "secondary",
        key="btn_image_converter"
    ):
        st.session_state["current_page"] = "Image Converter"
        st.rerun()

    if st.sidebar.button(
        "Image Converter (540x540)",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] == "Image Converter (Pixels)" else "secondary",
        key="btn_image_pixel_converter"
    ):
        st.session_state["current_page"] = "Image Converter (Pixels)"
        st.rerun()

    if st.sidebar.button(
        "Image Extractor / Renamer",
        use_container_width=True,
        type="primary" if st.session_state["current_page"] in ("Image Renamer", "Image Extractor / Renamer") else "secondary",
        key="btn_image_renamer"
    ):
        st.session_state["current_page"] = "Image Renamer"
        st.rerun()

    st.sidebar.divider()
    if st.sidebar.button("Lock / Log Out", use_container_width=True, key="btn_logout"):
        st.session_state["authenticated"] = False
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
    elif st.session_state["current_page"] == "View CSV Data":
        view_csv_data_page()
    elif st.session_state["current_page"] == "Image Converter":
        image_converter_page()
    elif st.session_state["current_page"] == "Image Converter (Pixels)":
        image_pixel_converter_page()
    elif st.session_state["current_page"] in ("Image Renamer", "Image Extractor / Renamer"):
        image_renamer_page()

if __name__ == "__main__":
    main()



