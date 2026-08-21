import streamlit as st

def apply_custom_styles():
    """
    Applies custom CSS for sidebar navigation buttons and mouse hover color changes.
    """
    custom_css = """
    <style>
        /* Sidebar Navigation Button Base Styling */
        div[data-testid="stSidebar"] div.stButton > button {
            width: 100% !important;
            padding: 8px 14px !important;
            border-radius: 6px !important;
            font-size: 14px !important;
            font-weight: 500 !important;
            text-align: left !important;
            justify-content: flex-start !important;
            border: 1px solid rgba(125, 125, 125, 0.2) !important;
            transition: background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, filter 0.2s ease !important;
            margin-bottom: 4px !important;
        }

        /* Mouse Hover Event: Change color on hover (adaptive brightness) */
        div[data-testid="stSidebar"] div.stButton > button:hover {
            background-color: rgba(255, 75, 75, 0.15) !important;
            border-color: #FF4B4B !important;
            color: #FF4B4B !important;
            filter: brightness(1.15) !important;
            cursor: pointer !important;
        }

        /* Active / Highlighted Navigation Button */
        div[data-testid="stSidebar"] div.stButton > button[kind="primary"] {
            background-color: #FF4B4B !important;
            color: #FFFFFF !important;
            border-color: #FF4B4B !important;
            font-weight: 600 !important;
        }

        div[data-testid="stSidebar"] div.stButton > button[kind="primary"]:hover {
            background-color: #E03E3E !important;
            color: #FFFFFF !important;
            filter: brightness(1.1) !important;
        }
    </style>
    """
    st.markdown(custom_css, unsafe_allow_html=True)
