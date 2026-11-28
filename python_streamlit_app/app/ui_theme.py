import streamlit as st


def apply_theme_css(dark_mode: bool) -> None:
    if dark_mode:
        bg_canvas = "#071222"
        bg_surface = "#0D1E36"
        bg_input = "#09182D"
        border = "#1A3152"
        text_primary = "#F1F6FC"
        text_muted = "#9FB8D6"
        accent = "#0EA5E9"
    else:
        bg_canvas = "#F4F8FC"
        bg_surface = "#FFFFFF"
        bg_input = "#FFFFFF"
        border = "#DCE7F3"
        text_primary = "#0B1F3A"
        text_muted = "#556F8C"
        accent = "#0284C7"

    st.markdown(
        f"""
        <style>
          .stApp {{
            background-color: {bg_canvas};
            color: {text_primary};
          }}
          section[data-testid="stSidebar"] {{
            background-color: {bg_surface};
            border-right: 1px solid {border};
          }}
          .stMarkdown, p, span, label, h1, h2, h3, h4 {{
            color: {text_primary};
          }}
          .aavishkar-muted {{
            color: {text_muted};
            font-size: 0.875rem;
          }}
          .aavishkar-card {{
            background-color: {bg_surface};
            border: 1px solid {border};
            border-radius: 10px;
            padding: 1rem 1.25rem;
          }}
          div[data-testid="stMetric"] {{
            background-color: {bg_surface};
            border: 1px solid {border};
            border-radius: 10px;
            padding: 0.85rem 1rem;
          }}
          div[data-testid="stForm"] {{
            background-color: {bg_surface};
            border: 1px solid {border};
            border-radius: 10px;
            padding: 1.25rem;
          }}
          input, textarea, select {{
            background-color: {bg_input} !important;
            color: {text_primary} !important;
          }}
          .stButton > button[kind="primary"] {{
            background-color: {accent};
            color: #FFFFFF;
            border: none;
          }}
        </style>
        """,
        unsafe_allow_html=True,
    )
