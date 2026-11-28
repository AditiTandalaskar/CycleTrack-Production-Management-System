"""Display branding for the demo plant.

The plant is fictional. All records are synthetic. Set APP_COMPANY_NAME in .env
to change the name shown in the UI without touching code.
"""
import os

from dotenv import load_dotenv

load_dotenv()

DEFAULT_COMPANY_NAME = "Demo Precision Machining Co."
COMPANY_NAME = os.getenv("APP_COMPANY_NAME", DEFAULT_COMPANY_NAME).strip() or DEFAULT_COMPANY_NAME
APP_TITLE = "CNC/VMC Production Management System"
DEMO_NOTICE = (
    "Portfolio demo: fictional plant, synthetic data only. "
    "No real company, employee or production data is used."
)
