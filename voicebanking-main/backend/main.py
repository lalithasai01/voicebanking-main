from __future__ import annotations

import importlib
import json
import logging
import hashlib
from collections import OrderedDict
from threading import Lock
from difflib import SequenceMatcher
import io
from io import BytesIO
import os
import re
import shutil
import sqlite3
import tempfile
import uuid
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request as UrlRequest, urlopen
from contextlib import asynccontextmanager
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Annotated

try:
    pytesseract = importlib.import_module("pytesseract")
except ImportError:
    pytesseract = None

if pytesseract is not None:
    tesseract_executable = os.environ.get("TESSERACT_CMD") or shutil.which("tesseract")
    if not tesseract_executable and os.name == "nt":
        windows_tesseract = Path(os.environ.get("ProgramFiles", "C:\\Program Files")) / "Tesseract-OCR" / "tesseract.exe"
        if windows_tesseract.is_file():
            tesseract_executable = str(windows_tesseract)
    if tesseract_executable:
        pytesseract.pytesseract.tesseract_cmd = tesseract_executable

TESSERACT_NOT_FOUND_ERRORS = (
    (pytesseract.TesseractNotFoundError,) if pytesseract is not None else ()
)
from fastapi import FastAPI, File, HTTPException, UploadFile  # pyright: ignore[reportMissingImports]
from fastapi.middleware.cors import CORSMiddleware  # pyright: ignore[reportMissingImports]
from fastapi.responses import Response, StreamingResponse  # pyright: ignore[reportMissingImports]
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from pypdf import PdfReader  # pyright: ignore[reportMissingImports]
from pypdf import PdfWriter  # pyright: ignore[reportMissingImports]
from reportlab.lib import colors  # pyright: ignore[reportMissingImports, reportMissingModuleSource]
from reportlab.lib.pagesizes import A4  # pyright: ignore[reportMissingModuleSource]
from reportlab.lib.styles import getSampleStyleSheet  # pyright: ignore[reportMissingModuleSource]
from reportlab.pdfbase import pdfmetrics  # pyright: ignore[reportMissingModuleSource]
from reportlab.pdfbase.ttfonts import TTFont  # pyright: ignore[reportMissingModuleSource]
from reportlab.pdfgen import canvas  # pyright: ignore[reportMissingModuleSource]
from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle  # pyright: ignore[reportMissingModuleSource]
from xml.sax.saxutils import escape

@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    for path in temporary_uploads.values():
        path.unlink(missing_ok=True)
    temporary_uploads.clear()


app = FastAPI(
    title="VoiceBanking",
    description="Banking forms made simple, just by speaking.",
    lifespan=lifespan,
)
logger = logging.getLogger("voicebanking.speech")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

DATABASE = Path(__file__).with_name("voicebanking.sqlite3")
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
ALLOWED_TYPES = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
}
temporary_uploads: dict[str, Path] = {}
form_sessions: dict[str, dict] = {}
TELUGU_FONT = next(
    (
        font_path for font_path in (
            Path(os.environ.get("WINDIR", "C:\\Windows")) / "Fonts" / "Nirmala.ttc",
            Path("/usr/share/fonts/truetype/noto/NotoSansTelugu-Regular.ttf"),
            Path("/usr/share/fonts/truetype/noto/NotoSansTeluguUI-Regular.ttf"),
        ) if font_path.is_file()
    ),
    None,
)
if TELUGU_FONT:
    pdfmetrics.registerFont(TTFont("VoiceBankingTelugu", str(TELUGU_FONT), subfontIndex=0))
VOICE_FONT = "VoiceBankingTelugu" if TELUGU_FONT else "Helvetica"

FORMS: list[dict] = [
    {
        "id": "basic-account",
        "title": "Basic Account Information Form",
        "title_te": "ప్రాథమిక ఖాతా సమాచారం ఫారం",
        "fields": [
            {"id": "full_name", "label": "Full name", "label_te": "పూర్తి పేరు", "explanation": "Enter your name as it appears on your identity document.", "explanation_te": "మీ గుర్తింపు పత్రంలో ఉన్నట్లుగా మీ పేరును నమోదు చేయండి.", "required": True, "type": "text"},
            {"id": "date_of_birth", "label": "Date of birth", "label_te": "పుట్టిన తేదీ", "explanation": "Your date of birth, for example 15/08/1960.", "explanation_te": "మీ పుట్టిన తేదీ, ఉదాహరణకు 15/08/1960.", "required": True, "type": "text"},
            {"id": "occupation", "label": "Occupation", "label_te": "వృత్తి", "explanation": "The kind of work you do, such as farming or teaching.", "explanation_te": "మీరు చేసే పని, ఉదాహరణకు వ్యవసాయం లేదా బోధన.", "required": False, "type": "text"},
            {"id": "address", "label": "Residential address", "label_te": "నివాస చిరునామా", "explanation": "The place where you currently live.", "explanation_te": "మీరు ప్రస్తుతం నివసిస్తున్న చిరునామా.", "required": True, "type": "textarea"},
        ],
    },
    {
        "id": "address-update",
        "title": "Address Update Form",
        "title_te": "చిరునామా మార్పు ఫారం",
        "fields": [
            {"id": "full_name", "label": "Full name", "label_te": "పూర్తి పేరు", "explanation": "Enter your full name.", "explanation_te": "మీ పూర్తి పేరును నమోదు చేయండి.", "required": True, "type": "text"},
            {"id": "new_address", "label": "New address", "label_te": "కొత్త చిరునామా", "explanation": "The new place where you live.", "explanation_te": "మీరు నివసించే కొత్త చిరునామా.", "required": True, "type": "textarea"},
            {"id": "city", "label": "Town or village", "label_te": "పట్టణం లేదా గ్రామం", "explanation": "Enter your town or village name.", "explanation_te": "మీ పట్టణం లేదా గ్రామం పేరును నమోదు చేయండి.", "required": True, "type": "text"},
            {"id": "postal_code", "label": "Postal code", "label_te": "పిన్ కోడ్", "explanation": "Enter the postal code for your address.", "explanation_te": "మీ చిరునామాకు సంబంధించిన పిన్ కోడ్ నమోదు చేయండి.", "required": True, "type": "text"},
        ],
    },
    {
        "id": "contact-update",
        "title": "Contact Information Update Form",
        "title_te": "సంప్రదింపు సమాచారం మార్పు ఫారం",
        "fields": [
            {"id": "full_name", "label": "Full name", "label_te": "పూర్తి పేరు", "explanation": "Enter your full name.", "explanation_te": "మీ పూర్తి పేరును నమోదు చేయండి.", "required": True, "type": "text"},
            {"id": "phone_number", "label": "Phone number", "label_te": "ఫోన్ నంబర్", "explanation": "Enter the phone number where you can be reached.", "explanation_te": "మిమ్మల్ని సంప్రదించగల ఫోన్ నంబర్ నమోదు చేయండి.", "required": True, "type": "tel"},
            {"id": "email", "label": "Email address", "label_te": "ఈమెయిల్ చిరునామా", "explanation": "Enter an email address if you use one.", "explanation_te": "మీరు ఉపయోగించే ఈమెయిల్ చిరునామా ఉంటే నమోదు చేయండి.", "required": False, "type": "email"},
        ],
    },
    {
        "id": "nominee",
        "title": "Nominee Information Form",
        "title_te": "నామినీ సమాచారం ఫారం",
        "fields": [
            {"id": "account_holder", "label": "Account holder name", "label_te": "ఖాతాదారు పేరు", "explanation": "The name of the person who holds the account.", "explanation_te": "ఖాతా కలిగిన వ్యక్తి పేరు.", "required": True, "type": "text"},
            {"id": "nominee_name", "label": "Nominee name", "label_te": "నామినీ పేరు", "explanation": "A nominee is a person you choose to receive account benefits if needed.", "explanation_te": "అవసరమైనప్పుడు ఖాతా ప్రయోజనాలు పొందడానికి మీరు ఎంచుకున్న వ్యక్తి నామినీ.", "required": True, "type": "text"},
            {"id": "relationship", "label": "Relationship to nominee", "label_te": "నామినీతో సంబంధం", "explanation": "How the nominee is related to you, such as parent or child.", "explanation_te": "తల్లిదండ్రులు లేదా పిల్లలు వంటి నామినీతో మీ సంబంధం.", "required": True, "type": "text"},
            {"id": "nominee_address", "label": "Nominee address", "label_te": "నామినీ చిరునామా", "explanation": "The nominee's current address.", "explanation_te": "నామినీ ప్రస్తుత చిరునామా.", "required": True, "type": "textarea"},
        ],
    },
    {
        "id": "customer-information",
        "title": "Customer Information Form",
        "title_te": "కస్టమర్ సమాచారం ఫారం",
        "fields": [
            {"id": "full_name", "label": "Full name", "label_te": "పూర్తి పేరు", "explanation": "Enter your full name.", "explanation_te": "మీ పూర్తి పేరును నమోదు చేయండి.", "required": True, "type": "text"},
            {"id": "date_of_birth", "label": "Date of birth", "label_te": "పుట్టిన తేదీ", "explanation": "Enter your date of birth.", "explanation_te": "మీ పుట్టిన తేదీని నమోదు చేయండి.", "required": True, "type": "text"},
            {"id": "occupation", "label": "Occupation", "label_te": "వృత్తి", "explanation": "The kind of work you do.", "explanation_te": "మీరు చేసే పని.", "required": False, "type": "text"},
            {"id": "address", "label": "Residential address", "label_te": "నివాస చిరునామా", "explanation": "The place where you currently live.", "explanation_te": "మీరు ప్రస్తుతం నివసిస్తున్న చిరునామా.", "required": True, "type": "textarea"},
            {"id": "phone_number", "label": "Phone number", "label_te": "ఫోన్ నంబర్", "explanation": "A phone number where you can be reached.", "explanation_te": "మిమ్మల్ని సంప్రదించగల ఫోన్ నంబర్.", "required": True, "type": "tel"},
        ],
    },
]

def nri_field(
    field_id: str,
    label: str,
    label_te: str,
    label_hi: str,
    required: bool = False,
    field_type: str = "text",
    explanation: str = "",
    explanation_te: str = "",
    explanation_hi: str = "",
    group: str = "Applicant details",
    show_if: str | None = None,
) -> dict:
    field = {
        "id": field_id, "label": label, "label_te": label_te, "label_hi": label_hi,
        "required": required, "type": field_type, "group": group,
        "explanation": explanation, "explanation_te": explanation_te, "explanation_hi": explanation_hi,
    }
    if show_if:
        field["show_if"] = show_if
    return field


def nri_applicant_fields(number: int) -> list[dict]:
    prefix = f"applicant{number}_"
    english_prefix = f"Applicant {number} - " if number == 2 else "Applicant 1 - "
    telugu_prefix = "రెండవ దరఖాస్తుదారు: " if number == 2 else "మొదటి దరఖాస్తుదారు: "
    hindi_prefix = "दूसरे आवेदक: " if number == 2 else "पहले आवेदक: "
    group_prefix = f"Applicant {number}" if number == 2 else "Applicant 1"
    rows = [
        ("customer_type", "Customer type (Public or Staff)", "కస్టమర్ రకం (పబ్లిక్ లేదా సిబ్బంది)", "ग्राहक प्रकार (पब्लिक या स्टाफ)", False, "Choose Public or Staff.", "పబ్లిక్ లేదా సిబ్బందిని ఎంచుకోండి.", "Public या Staff चुनें।", "Personal details"),
        ("residency_status", "Residency status (NRI, PIO, OCI, or Foreign Tourist)", "నివాస స్థితి (NRI, PIO, OCI లేదా విదేశీ పర్యాటకుడు)", "निवास स्थिति (NRI, PIO, OCI या विदेशी पर्यटक)", True, "Choose the status that matches the application.", "దరఖాస్తుకు సరిపోయే స్థితిని ఎంచుకోండి.", "आवेदन पर लागू स्थिति चुनें।", "Personal details"),
        ("senior_citizen", "Senior citizen (Yes or No)", "సీనియర్ సిటిజన్ (అవును లేదా కాదు)", "वरिष्ठ नागरिक (हाँ या नहीं)", False, "Say yes or no.", "అవును లేదా కాదు అని చెప్పండి.", "हाँ या नहीं कहें।", "Personal details"),
        ("minor", "Minor applicant (Yes or No)", "మైనర్ దరఖాస్తుదారు (అవును లేదా కాదు)", "नाबालिग आवेदक (हाँ या नहीं)", False, "Say yes or no.", "అవును లేదా కాదు అని చెప్పండి.", "हाँ या नहीं कहें।", "Personal details"),
        ("title", "Title (Mr, Ms, Mrs, or Other)", "పేరు ముందు బిరుదు (Mr, Ms, Mrs లేదా ఇతరము)", "संबोधन (Mr, Ms, Mrs या अन्य)", False, "State the title, if applicable.", "వర్తిస్తే బిరుదు చెప్పండి.", "यदि लागू हो तो संबोधन बताएँ।", "Personal details"),
        ("full_name", "Full name", "పూర్తి పేరు", "पूरा नाम", True, "Say the name exactly as shown on the passport.", "పాస్‌పోర్టులో ఉన్నట్లుగానే పేరు చెప్పండి.", "पासपोर्ट पर लिखा नाम ठीक वैसे ही बताएँ।", "Personal details"),
        ("guardian_title", "Father or guardian title (for minors only)", "తండ్రి లేదా సంరక్షకుని బిరుదు (మైనర్లకు మాత్రమే)", "पिता या अभिभावक का संबोधन (केवल नाबालिगों के लिए)", False, "For a minor applicant, state Mr, Ms, Mrs, or Other.", "మైనర్ అయితే Mr, Ms, Mrs లేదా ఇతరము చెప్పండి.", "नाबालिग के लिए Mr, Ms, Mrs या अन्य बताएँ।", "Personal details"),
        ("guardian_name", "Father or guardian name (for minors only)", "తండ్రి లేదా సంరక్షకుని పేరు (మైనర్లకు మాత్రమే)", "पिता या अभिभावक का नाम (केवल नाबालिगों के लिए)", False, "For a minor applicant, give the full name.", "మైనర్ అయితే పూర్తి పేరు చెప్పండి.", "नाबालिग के लिए पूरा नाम बताएँ।", "Personal details"),
        ("date_of_birth", "Date of birth", "పుట్టిన తేదీ", "जन्म तिथि", True, "Give the date as day, month, and year.", "రోజు, నెల, సంవత్సరం క్రమంలో తేదీ చెప్పండి.", "दिन, महीना और वर्ष के क्रम में तारीख बताएँ।", "Personal details"),
        ("gender", "Gender (Male or Female)", "లింగం (పురుషుడు లేదా స్త్రీ)", "लिंग (पुरुष या महिला)", False, "Use the choices printed on the form.", "ఫారంలో ఉన్న ఎంపికల్లో ఒకటి చెప్పండి.", "फ़ॉर्म में दिए विकल्पों में से बताएँ।", "Personal details"),
        ("nationality", "Nationality", "జాతీయత", "राष्ट्रीयता", True, "State the nationality shown on your passport.", "పాస్‌పోర్టులో ఉన్న జాతీయత చెప్పండి.", "पासपोर्ट पर दी गई राष्ट्रीयता बताएँ।", "Personal details"),
        ("mothers_maiden_name", "Mother's maiden name", "తల్లి వివాహానికి ముందరి పేరు", "माता का विवाह से पहले का नाम", False, "Say the name, if applicable.", "వర్తిస్తే పేరు చెప్పండి.", "यदि लागू हो तो नाम बताएँ।", "Personal details"),
        ("marital_status", "Marital status (Married, Unmarried, or Other)", "వైవాహిక స్థితి (వివాహితులు, అవివాహితులు లేదా ఇతరము)", "वैवाहिक स्थिति (विवाहित, अविवाहित या अन्य)", False, "Choose a status printed on the form.", "ఫారంలో ఉన్న స్థితిని ఎంచుకోండి.", "फ़ॉर्म में दी स्थिति चुनें।", "Personal details"),
        ("pan_number", "PAN number", "PAN నంబర్", "PAN नंबर", False, "Enter the PAN number, if applicable.", "వర్తిస్తే PAN నంబర్ చెప్పండి.", "यदि लागू हो तो PAN नंबर बताएँ।", "Personal details"),
        ("overseas_address", "Overseas residential address", "విదేశీ నివాస చిరునామా", "विदेश का आवासीय पता", True, "Give the overseas address. This address is marked mandatory on the source form.", "విదేశీ నివాస చిరునామా చెప్పండి. మూల ఫారంలో ఇది తప్పనిసరి.", "विदेश का पता बताएँ। मूल फ़ॉर्म में यह अनिवार्य है।", "Addresses and contact"),
        ("overseas_city", "Overseas city", "విదేశీ నగరం", "विदेश का शहर", False, "State the city or town.", "నగరం లేదా పట్టణం చెప్పండి.", "शहर या कस्बा बताएँ।", "Addresses and contact"),
        ("overseas_postal_code", "Overseas PIN or postal code", "విదేశీ PIN లేదా పోస్టల్ కోడ్", "विदेश का PIN या पोस्टल कोड", False, "State the postal code.", "పోస్టల్ కోడ్ చెప్పండి.", "पोस्टल कोड बताएँ।", "Addresses and contact"),
        ("overseas_country", "Overseas country", "విదేశీ దేశం", "विदेश का देश", True, "State the country where you live.", "మీరు నివసించే దేశం చెప్పండి.", "जिस देश में रहते हैं उसका नाम बताएँ।", "Addresses and contact"),
        ("overseas_telephone", "Overseas telephone number with ISD or STD code", "ISD లేదా STD కోడ్‌తో విదేశీ టెలిఫోన్ నంబర్", "ISD या STD कोड सहित विदेश का टेलीफ़ोन नंबर", False, "Include the country or area code.", "దేశం లేదా ప్రాంత కోడ్‌తో చెప్పండి.", "देश या क्षेत्र कोड सहित बताएँ।", "Addresses and contact"),
        ("overseas_mobile", "Overseas mobile number with ISD code", "ISD కోడ్‌తో విదేశీ మొబైల్ నంబర్", "ISD कोड सहित विदेश का मोबाइल नंबर", False, "Include the country code.", "దేశ కోడ్‌తో చెప్పండి.", "देश कोड सहित बताएँ।", "Addresses and contact"),
        ("overseas_fax", "Overseas fax number with ISD or STD code", "ISD లేదా STD కోడ్‌తో విదేశీ ఫ్యాక్స్ నంబర్", "ISD या STD कोड सहित विदेश का फ़ैक्स नंबर", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Addresses and contact"),
        ("indian_address", "Indian address", "భారతదేశ చిరునామా", "भारत का पता", False, "Give an Indian address, if applicable.", "వర్తిస్తే భారతదేశ చిరునామా చెప్పండి.", "यदि लागू हो तो भारत का पता बताएँ।", "Addresses and contact"),
        ("indian_city", "Indian city or town", "భారతదేశ నగరం లేదా పట్టణం", "भारत का शहर या कस्बा", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Addresses and contact"),
        ("indian_pin", "Indian PIN code", "భారతదేశ PIN కోడ్", "भारत का PIN कोड", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Addresses and contact"),
        ("indian_telephone", "Indian telephone number with ISD or STD code", "ISD లేదా STD కోడ్‌తో భారతదేశ టెలిఫోన్ నంబర్", "ISD या STD कोड सहित भारत का टेलीफ़ोन नंबर", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Addresses and contact"),
        ("indian_mobile", "Indian mobile number with ISD code", "ISD కోడ్‌తో భారతదేశ మొబైల్ నంబర్", "ISD कोड सहित भारत का मोबाइल नंबर", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Addresses and contact"),
        ("indian_fax", "Indian fax number with ISD or STD code", "ISD లేదా STD కోడ్‌తో భారతదేశ ఫ్యాక్స్ నంబర్", "ISD या STD कोड सहित भारत का फ़ैक्स नंबर", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Addresses and contact"),
        ("communication_address", "Address for communications (Overseas or Indian)", "సమాచార లేఖల కోసం చిరునామా (విదేశీ లేదా భారతదేశం)", "पत्राचार का पता (विदेश या भारत)", False, "Choose Overseas address or Indian address.", "విదేశీ లేదా భారతదేశ చిరునామా ఎంచుకోండి.", "विदेश या भारत का पता चुनें।", "Addresses and contact"),
        ("email", "Email address", "ఈమెయిల్ చిరునామా", "ईमेल पता", False, "State an email address, if used.", "ఉపయోగించే ఈమెయిల్ చిరునామా ఉంటే చెప్పండి.", "यदि उपयोग करते हों तो ईमेल पता बताएँ।", "Addresses and contact"),
        ("passport_number", "Passport number", "పాస్‌పోర్ట్ నంబర్", "पासपोर्ट नंबर", True, "Give the passport number.", "పాస్‌పోర్ట్ నంబర్ చెప్పండి.", "पासपोर्ट नंबर बताएँ।", "Passport and visa"),
        ("passport_issue_date", "Passport issue date", "పాస్‌పోర్ట్ జారీ తేదీ", "पासपोर्ट जारी होने की तारीख", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Passport and visa"),
        ("passport_place_of_issue", "Passport place of issue", "పాస్‌పోర్ట్ జారీ చేసిన ప్రదేశం", "पासपोर्ट जारी करने का स्थान", False, "State the place printed on the passport.", "పాస్‌పోర్టులో ఉన్న ప్రదేశం చెప్పండి.", "पासपोर्ट पर दिया स्थान बताएँ।", "Passport and visa"),
        ("passport_nationality", "Passport nationality", "పాస్‌పోర్ట్ జాతీయత", "पासपोर्ट की राष्ट्रीयता", False, "Optional if already given above.", "పైన ఇచ్చి ఉంటే ఐచ్ఛికం.", "ऊपर दिया हो तो वैकल्पिक।", "Passport and visa"),
        ("passport_valid_until", "Passport valid up to", "పాస్‌పోర్ట్ చెల్లుబాటు ముగింపు తేదీ", "पासपोर्ट की वैधता समाप्ति तारीख", False, "State the expiry date.", "గడువు తేదీ చెప్పండి.", "समाप्ति तारीख बताएँ।", "Passport and visa"),
        ("visa_number", "Visa or work permit number", "వీసా లేదా వర్క్ పర్మిట్ నంబర్", "वीज़ा या वर्क परमिट नंबर", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Passport and visa"),
        ("visa_issue_date", "Visa issue date", "వీసా జారీ తేదీ", "वीज़ा जारी होने की तारीख", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Passport and visa"),
        ("visa_place_of_issue", "Visa place of issue", "వీసా జారీ చేసిన ప్రదేశం", "वीज़ा जारी करने का स्थान", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Passport and visa"),
        ("visa_valid_until", "Visa valid up to", "వీసా చెల్లుబాటు ముగింపు తేదీ", "वीज़ा की वैधता समाप्ति तारीख", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Passport and visa"),
        ("identity_documents", "Proof of identity documents (select all that apply)", "గుర్తింపు రుజువు పత్రాలు (వర్తించే అన్నింటినీ చెప్పండి)", "पहचान के दस्तावेज़ (लागू सभी बताएँ)", False, "Options on the form include passport pages, valid visa or work permit, and PIO or OCI documents.", "పాస్‌పోర్ట్ పేజీలు, చెల్లుబాటు అయ్యే వీసా లేదా వర్క్ పర్మిట్, PIO లేదా OCI పత్రాల నుంచి వర్తించే వాటిని చెప్పండి.", "फ़ॉर्म के विकल्प: पासपोर्ट पृष्ठ, वैध वीज़ा या वर्क परमिट, PIO या OCI दस्तावेज़। लागू सभी बताएँ।", "Identification documents"),
        ("overseas_address_documents", "Proof of current overseas address (select all that apply)", "ప్రస్తుత విదేశీ చిరునామా రుజువు (వర్తించే అన్నింటినీ చెప్పండి)", "वर्तमान विदेशी पते का प्रमाण (लागू सभी बताएँ)", False, "Options on the form include passport pages, electricity bill, telephone bill, overseas bank statement, employee ID, labour card, and social security card.", "పాస్‌పోర్ట్ పేజీలు, విద్యుత్ బిల్లు, టెలిఫోన్ బిల్లు, విదేశీ బ్యాంక్ స్టేట్‌మెంట్, ఉద్యోగి ID, లేబర్ కార్డ్, సోషల్ సెక్యూరిటీ కార్డ్ నుంచి వర్తించే వాటిని చెప్పండి.", "विकल्पों में पासपोर्ट पृष्ठ, बिजली बिल, टेलीफ़ोन बिल, विदेशी बैंक स्टेटमेंट, कर्मचारी ID, लेबर कार्ड और सोशल सिक्योरिटी कार्ड हैं। लागू सभी बताएँ।", "Identification documents"),
        ("additional_branch_documents", "Additional document for the branch (select all that apply)", "బ్రాంచ్ కోసం అదనపు పత్రం (వర్తించే అన్నింటినీ చెప్పండి)", "शाखा के लिए अतिरिक्त दस्तावेज़ (लागू सभी बताएँ)", False, "Options on the form include overseas bank cheque, cancelled or paid cheque, and income, pay slip, or tax return proof.", "విదేశీ బ్యాంక్ చెక్, రద్దు చేసిన లేదా చెల్లించిన చెక్, ఆదాయం, జీతపు స్లిప్ లేదా పన్ను రిటర్న్ రుజువు నుంచి వర్తించే వాటిని చెప్పండి.", "विकल्पों में विदेशी बैंक चेक, रद्द या भुगतान चेक, आय, वेतन पर्ची या टैक्स रिटर्न प्रमाण हैं। लागू सभी बताएँ।", "Identification documents"),
        ("document_attestation", "Document attestation method (select all that apply)", "పత్రాల ధృవీకరణ విధానం (వర్తించే అన్నింటినీ చెప్పండి)", "दस्तावेज़ सत्यापन का तरीका (लागू सभी बताएँ)", False, "The form lists an authorised official at an SBI Foreign Office, a Notary Public, or an Indian Embassy or High Commission.", "SBI విదేశీ కార్యాలయ అధికారి, నోటరీ పబ్లిక్ లేదా భారత రాయబార కార్యాలయం / హై కమిషన్ ఎంపికల్లో వర్తించేదాన్ని చెప్పండి.", "फ़ॉर्म में SBI विदेशी कार्यालय के अधिकृत अधिकारी, नोटरी पब्लिक या भारतीय दूतावास / उच्चायोग के विकल्प हैं। लागू विकल्प बताएँ।", "Identification documents"),
        ("income_usd", "Income in USD equivalent", "USD సమానమైన ఆదాయం", "USD के बराबर आय", False, "State an amount in USD equivalent, if applicable.", "వర్తిస్తే USD సమానమైన మొత్తం చెప్పండి.", "यदि लागू हो तो USD के बराबर राशि बताएँ।", "Additional details"),
        ("income_frequency", "Income frequency (Monthly or Annually)", "ఆదాయం తరచుదనం (నెలవారీ లేదా వార్షికం)", "आय की अवधि (मासिक या वार्षिक)", False, "Choose Monthly or Annually.", "నెలవారీ లేదా వార్షికం ఎంచుకోండి.", "मासिक या वार्षिक चुनें।", "Additional details"),
        ("assets_usd", "Assets in USD equivalent", "USD సమానమైన ఆస్తులు", "USD के बराबर संपत्ति", False, "State an amount, if applicable.", "వర్తిస్తే మొత్తం చెప్పండి.", "यदि लागू हो तो राशि बताएँ।", "Additional details"),
        ("religion", "Religion (Hindu, Muslim, Christian, Sikh, or Other)", "మతం (హిందూ, ముస్లిం, క్రైస్తవ, సిక్కు లేదా ఇతరము)", "धर्म (हिंदू, मुस्लिम, ईसाई, सिख या अन्य)", False, "Choose a category printed on the form.", "ఫారంలో ఉన్న వర్గాన్ని ఎంచుకోండి.", "फ़ॉर्म में दी श्रेणी चुनें।", "Additional details"),
        ("category", "Category (General, OBC, SC, or ST)", "వర్గం (జనరల్, OBC, SC లేదా ST)", "श्रेणी (General, OBC, SC या ST)", False, "Choose a category printed on the form.", "ఫారంలో ఉన్న వర్గాన్ని ఎంచుకోండి.", "फ़ॉर्म में दी श्रेणी चुनें।", "Additional details"),
        ("qualification", "Qualification (Non-Graduate, Graduate, Post-Graduate, or Other)", "విద్యార్హత (నాన్-గ్రాడ్యుయేట్, గ్రాడ్యుయేట్, పోస్ట్-గ్రాడ్యుయేట్ లేదా ఇతరము)", "शैक्षणिक योग्यता (Non-Graduate, Graduate, Post-Graduate या अन्य)", False, "Choose a qualification printed on the form.", "ఫారంలో ఉన్న విద్యార్హతను ఎంచుకోండి.", "फ़ॉर्म में दी योग्यता चुनें।", "Additional details"),
        ("designation_profession", "Designation or profession", "హోదా లేదా వృత్తి", "पद या पेशा", False, "State your designation or profession.", "మీ హోదా లేదా వృత్తి చెప్పండి.", "अपना पद या पेशा बताएँ।", "Additional details"),
        ("occupation_type", "Occupation type (Salaried, Business, Self-Employed, Retired, Student, or Other)", "ఉద్యోగ రకం (జీతం, వ్యాపారం, స్వయం ఉపాధి, పదవీ విరమణ, విద్యార్థి లేదా ఇతరము)", "पेशा प्रकार (वेतनभोगी, व्यवसाय, स्व-रोज़गार, सेवानिवृत्त, विद्यार्थी या अन्य)", False, "Choose an occupation type printed on the form.", "ఫారంలో ఉన్న ఉద్యోగ రకాన్ని ఎంచుకోండి.", "फ़ॉर्म में दिया पेशा प्रकार चुनें।", "Additional details"),
        ("marketing_preferences", "Marketing communication preference (Email, SMS, Telephone, or None)", "మార్కెటింగ్ సమాచారం ఇష్టమైన విధానం (ఈమెయిల్, SMS, ఫోన్ లేదా వద్దు)", "मार्केटिंग संदेश का तरीका (ईमेल, SMS, टेलीफ़ोन या कोई नहीं)", False, "Choose any communication modes printed on the form, or None.", "ఫారంలో ఉన్న సమాచార మార్గాలను లేదా వద్దు అని ఎంచుకోండి.", "फ़ॉर्म में दिए संपर्क माध्यम चुनें या कोई नहीं।", "Marketing offers"),
        ("marketing_date", "Marketing preference date", "మార్కెటింగ్ ఎంపిక తేదీ", "मार्केटिंग विकल्प की तारीख", False, "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Marketing offers"),
        ("place", "Place", "ప్రదేశం", "स्थान", False, "State the place for the application date and signature section.", "దరఖాస్తు తేదీ, సంతకం విభాగం కోసం ప్రదేశం చెప్పండి.", "आवेदन की तारीख और हस्ताक्षर वाले भाग के लिए स्थान बताएँ।", "Marketing offers"),
    ]
    fields = []
    for suffix, label, label_te, label_hi, required, help_en, help_te, help_hi, section in rows:
        fields.append(nri_field(
            prefix + suffix, english_prefix + label, telugu_prefix + label_te, hindi_prefix + label_hi,
            required if number == 1 else False,
            "textarea" if suffix in {"overseas_address", "indian_address"} else "email" if suffix == "email" else "tel" if suffix in {"overseas_telephone", "overseas_mobile", "indian_telephone", "indian_mobile"} else "text",
            help_en, help_te, help_hi, f"{group_prefix} - {section}", "second_applicant" if number == 2 else None,
        ))
    return fields


SBI_NRI_OFFICE_USE_SECTIONS = [
    "Page 1: CIF numbers, account number, date, INB kit number, NPWK docket ID, branch stamp and seal.",
    "Pages 3-4: Verifying officer and authorised signatory CIF/account creation details.",
    "Page 5: Branch date, account number, stamp/seal, and CIF numbers filled by branch/LCPC.",
    "Page 6: Non-face-to-face identity verification and the bank's account-opening, dispatch, card, threshold, nomination, operator, and authorised-signatory entries.",
]


SBI_NRI_FIELDS = [
    *nri_applicant_fields(1),
    nri_field("requested_branch", "Branch where you request the account to be opened", "ఖాతా తెరవాలని కోరే బ్రాంచ్", "खाता खोलने के लिए अनुरोधित शाखा", False, "text", "State the branch name shown in Part I.", "Part Iలో చూపే బ్రాంచ్ పేరు చెప్పండి.", "Part I में दी जाने वाली शाखा का नाम बताएँ।", "Account selection - Please Open"),
    nri_field("account_types_requested", "Account(s) requested (NRE, NRO, FCNR (B), or more than one)", "కావలసిన ఖాతా(లు) (NRE, NRO, FCNR (B) లేదా ఒకటి కంటే ఎక్కువ)", "वांछित खाता (NRE, NRO, FCNR (B) या एक से अधिक)", True, "text", "Choose one or more account types shown in the source form.", "మూల ఫారంలో ఉన్న ఒకటి లేదా అంతకంటే ఎక్కువ ఖాతా రకాలను ఎంచుకోండి.", "मूल फ़ॉर्म में दिए एक या अधिक खाता प्रकार चुनें।", "Account selection - Please Open"),
    nri_field("mode_of_operation", "Mode of operation", "ఖాతా నిర్వహణ విధానం", "खाते के संचालन का तरीका", True, "text", "Choices on the source form: Self only, Either or Survivor, Former or Survivor, Any one or Survivor, Jointly, or Other.", "మూల ఫారం ఎంపికలు: స్వయంగా మాత్రమే, ఎవరు అయినా లేదా జీవించి ఉన్నవారు, మొదటి లేదా జీవించి ఉన్నవారు, ఎవరైనా లేదా జీవించి ఉన్నవారు, సంయుక్తంగా, ఇతరము.", "मूल फ़ॉर्म के विकल्प: Self only, Either or Survivor, Former or Survivor, Any one or Survivor, Jointly या Other।", "Mode of operation"),
    *nri_applicant_fields(2),
    nri_field("nomination_choice", "Nomination choice (Nominate or Do not nominate)", "నామినీ ఎంపిక (నామినీని చేర్చండి లేదా వద్దు)", "नामांकन विकल्प (नामांकित करें या नहीं)", False, "text", "The source form says complete Form DA-1 if nominating; otherwise sign the no-nomination line.", "నామినీని ఎంచుకుంటే మూల ఫారంలోని Form DA-1 నింపాలి; లేకపోతే నామినీ వద్దని ఉన్న చోట సంతకం చేయాలి.", "नामांकित करने पर मूल फ़ॉर्म का Form DA-1 भरें; अन्यथा नामांकन नहीं वाली पंक्ति पर हस्ताक्षर करें।", "Nomination - Form DA-1"),
    nri_field("nominee_branch", "Branch or office holding the deposit", "డిపాజిట్ ఉన్న బ్రాంచ్ లేదా కార్యాలయం", "जमा रखने वाली शाखा या कार्यालय", False, "text", "State the branch or office name and address, if applicable.", "వర్తిస్తే బ్రాంచ్ లేదా కార్యాలయం పేరు, చిరునామా చెప్పండి.", "यदि लागू हो तो शाखा या कार्यालय का नाम और पता बताएँ।", "Nomination - Form DA-1"),
    nri_field("nominee_deposit_type", "Nomination deposit type", "నామినీ డిపాజిట్ రకం", "नामांकन जमा का प्रकार", False, "text", "State the type of deposit.", "డిపాజిట్ రకం చెప్పండి.", "जमा का प्रकार बताएँ।", "Nomination - Form DA-1"),
    nri_field("nominee_deposit_account_number", "Deposit account number for nomination", "నామినీ కోసం డిపాజిట్ ఖాతా నంబర్", "नामांकन के लिए जमा खाता नंबर", False, "text", "Optional for this demonstration.", "ఈ డెమోలో ఐచ్ఛికం.", "इस डेमो में वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_name", "Nominee full name", "నామినీ పూర్తి పేరు", "नामांकित व्यक्ति का पूरा नाम", False, "text", "Give the nominee's full name.", "నామినీ పూర్తి పేరు చెప్పండి.", "नामांकित व्यक्ति का पूरा नाम बताएँ।", "Nomination - Form DA-1"),
    nri_field("nominee_relationship", "Relationship of nominee to depositor", "డిపాజిట్‌దారునితో నామినీ సంబంధం", "जमाकर्ता से नामांकित व्यक्ति का रिश्ता", False, "text", "State the relationship.", "సంబంధం చెప్పండి.", "रिश्ता बताएँ।", "Nomination - Form DA-1"),
    nri_field("nominee_age", "Nominee age", "నామినీ వయస్సు", "नामांकित व्यक्ति की आयु", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_date_of_birth", "Nominee date of birth", "నామినీ పుట్టిన తేదీ", "नामांकित व्यक्ति की जन्म तिथि", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_address", "Nominee address", "నామినీ చిరునామా", "नामांकित व्यक्ति का पता", False, "textarea", "Give the nominee's address, if nominating.", "నామినీని ఎంచుకుంటే చిరునామా చెప్పండి.", "नामांकन करने पर पता बताएँ।", "Nomination - Form DA-1"),
    nri_field("nominee_city", "Nominee city", "నామినీ నగరం", "नामांकित व्यक्ति का शहर", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_pin", "Nominee PIN code", "నామినీ PIN కోడ్", "नामांकित व्यक्ति का PIN कोड", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_state", "Nominee state", "నామినీ రాష్ట్రం", "नामांकित व्यक्ति का राज्य", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_country", "Nominee country", "నామినీ దేశం", "नामांकित व्यक्ति का देश", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_minor_guardian", "Guardian for a minor nominee", "మైనర్ నామినీకి సంరక్షకుడు", "नाबालिग नामांकित व्यक्ति का अभिभावक", False, "text", "Complete if the nominee is a minor.", "నామినీ మైనర్ అయితే నింపండి.", "नामांकित व्यक्ति नाबालिग हो तो भरें।", "Nomination - Form DA-1"),
    nri_field("nominee_minor_guardian_age", "Minor nominee guardian age", "మైనర్ నామినీ సంరక్షకుని వయస్సు", "नाबालिग नामांकित व्यक्ति के अभिभावक की आयु", False, "text", "Complete if applicable.", "వర్తిస్తే నింపండి.", "यदि लागू हो तो भरें।", "Nomination - Form DA-1"),
    nri_field("nominee_minor_residing_at", "Minor nominee residing at", "మైనర్ నామినీ నివసించే చిరునామా", "नाबालिग नामांकित व्यक्ति का निवास पता", False, "textarea", "Complete if applicable.", "వర్తిస్తే నింపండి.", "यदि लागू हो तो भरें।", "Nomination - Form DA-1"),
    nri_field("nominee_date", "Nomination date", "నామినేషన్ తేదీ", "नामांकन की तारीख", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_place", "Nomination place", "నామినేషన్ ప్రదేశం", "नामांकन का स्थान", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_witness_one_name", "Nomination witness 1 name", "నామినేషన్ సాక్షి 1 పేరు", "नामांकन गवाह 1 का नाम", False, "text", "The source form also has a witness signature and address box.", "మూల ఫారంలో సాక్షి సంతకం, చిరునామా బాక్స్ కూడా ఉంది.", "मूल फ़ॉर्म में गवाह के हस्ताक्षर और पते का बॉक्स भी है।", "Nomination - Form DA-1"),
    nri_field("nominee_witness_one_address", "Nomination witness 1 address", "నామినేషన్ సాక్షి 1 చిరునామా", "नामांकन गवाह 1 का पता", False, "textarea", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_witness_two_name", "Nomination witness 2 name", "నామినేషన్ సాక్షి 2 పేరు", "नामांकन गवाह 2 का नाम", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("nominee_witness_two_address", "Nomination witness 2 address", "నామినేషన్ సాక్షి 2 చిరునామా", "नामांकन गवाह 2 का पता", False, "textarea", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Nomination - Form DA-1"),
    nri_field("account_nre_deposit_type", "NRE deposit type", "NRE డిపాజిట్ రకం", "NRE जमा प्रकार", False, "text", "Choose a deposit type printed on the form.", "ఫారంలో ఉన్న డిపాజిట్ రకాన్ని ఎంచుకోండి.", "फ़ॉर्म में दिया जमा प्रकार चुनें।", "Account selection - Please Open"),
    nri_field("account_nre_currency", "NRE currency", "NRE కరెన్సీ", "NRE मुद्रा", False, "text", "The source form shows INR.", "మూల ఫారంలో INR చూపబడింది.", "मूल फ़ॉर्म में INR दिया है।", "Account selection - Please Open"),
    nri_field("account_nre_amount", "NRE amount", "NRE మొత్తం", "NRE राशि", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Account selection - Please Open"),
    nri_field("account_nre_period", "NRE deposit period", "NRE డిపాజిట్ కాలం", "NRE जमा अवधि", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Account selection - Please Open"),
    nri_field("account_nro_deposit_type", "NRO deposit type", "NRO డిపాజిట్ రకం", "NRO जमा प्रकार", False, "text", "Choose a deposit type printed on the form.", "ఫారంలో ఉన్న డిపాజిట్ రకాన్ని ఎంచుకోండి.", "फ़ॉर्म में दिया जमा प्रकार चुनें।", "Account selection - Please Open"),
    nri_field("account_nro_currency", "NRO currency", "NRO కరెన్సీ", "NRO मुद्रा", False, "text", "The source form shows INR.", "మూల ఫారంలో INR చూపబడింది.", "मूल फ़ॉर्म में INR दिया है।", "Account selection - Please Open"),
    nri_field("account_nro_amount", "NRO amount", "NRO మొత్తం", "NRO राशि", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Account selection - Please Open"),
    nri_field("account_nro_period", "NRO deposit period", "NRO డిపాజిట్ కాలం", "NRO जमा अवधि", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Account selection - Please Open"),
    nri_field("account_fcnr_deposit_type", "FCNR (B) deposit type", "FCNR (B) డిపాజిట్ రకం", "FCNR (B) जमा प्रकार", False, "text", "Choose a deposit type printed on the form.", "ఫారంలో ఉన్న డిపాజిట్ రకాన్ని ఎంచుకోండి.", "फ़ॉर्म में दिया जमा प्रकार चुनें।", "Account selection - Please Open"),
    nri_field("account_fcnr_currency", "FCNR (B) currency (USD, GBP, EUR, AUD, CAD, or JPY)", "FCNR (B) కరెన్సీ (USD, GBP, EUR, AUD, CAD లేదా JPY)", "FCNR (B) मुद्रा (USD, GBP, EUR, AUD, CAD या JPY)", False, "text", "Choose a currency printed on the form.", "ఫారంలో ఉన్న కరెన్సీని ఎంచుకోండి.", "फ़ॉर्म में दी मुद्रा चुनें।", "Account selection - Please Open"),
    nri_field("account_fcnr_amount", "FCNR (B) amount", "FCNR (B) మొత్తం", "FCNR (B) राशि", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Account selection - Please Open"),
    nri_field("account_fcnr_period", "FCNR (B) deposit period", "FCNR (B) డిపాజిట్ కాలం", "FCNR (B) जमा अवधि", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Account selection - Please Open"),
    nri_field("atm_debit_card", "ATM-Cum-Debit Card (Yes or No)", "ATM-కమ్-డెబిట్ కార్డు (అవును లేదా కాదు)", "ATM-कम-डेबिट कार्ड (हाँ या नहीं)", False, "text", "The source form notes an international card will not be issued for NRO accounts.", "NRO ఖాతాలకు అంతర్జాతీయ కార్డు ఇవ్వబడదని మూల ఫారం చెబుతుంది.", "मूल फ़ॉर्म के अनुसार NRO खातों पर अंतरराष्ट्रीय कार्ड नहीं मिलेगा।", "Services required"),
    nri_field("applicant1_card_type", "First applicant card type (Domestic or International)", "మొదటి దరఖాస్తుదారు కార్డు రకం (దేశీయ లేదా అంతర్జాతీయ)", "पहले आवेदक का कार्ड प्रकार (Domestic या International)", False, "text", "Optional if applying for an ATM-Cum-Debit Card.", "ATM-కమ్-డెబిట్ కార్డు కోరితే వర్తిస్తుంది.", "ATM-कम-डेबिट कार्ड माँगने पर लागू।", "Services required"),
    nri_field("applicant1_card_name", "Name to appear on first applicant card", "మొదటి దరఖాస్తుదారు కార్డుపై ముద్రించాల్సిన పేరు", "पहले आवेदक के कार्ड पर छपने वाला नाम", False, "text", "Optional if applying for a card.", "కార్డు కోరితే ఐచ్ఛికం.", "कार्ड माँगने पर वैकल्पिक।", "Services required"),
    nri_field("applicant2_card_type", "Second applicant card type (Domestic or International)", "రెండవ దరఖాస్తుదారు కార్డు రకం (దేశీయ లేదా అంతర్జాతీయ)", "दूसरे आवेदक का कार्ड प्रकार (Domestic या International)", False, "text", "Optional if applicable.", "వర్తిస్తే ఐచ్ఛికం.", "यदि लागू हो तो वैकल्पिक।", "Services required"),
    nri_field("applicant2_card_name", "Name to appear on second applicant card", "రెండవ దరఖాస్తుదారు కార్డుపై ముద్రించాల్సిన పేరు", "दूसरे आवेदक के कार्ड पर छपने वाला नाम", False, "text", "Optional if applicable.", "వర్తిస్తే ఐచ్ఛికం.", "यदि लागू हो तो वैकल्पिक।", "Services required"),
    nri_field("linked_account_one", "Other account to be linked (type, account number, name)", "లింక్ చేయాల్సిన ఇతర ఖాతా (రకం, ఖాతా నంబర్, పేరు)", "लिंक किया जाने वाला अन्य खाता (प्रकार, खाता नंबर, नाम)", False, "textarea", "Use the account details line on the source form.", "మూల ఫారంలోని ఖాతా వివరాల వరుసను ఉపయోగించండి.", "मूल फ़ॉर्म की खाता विवरण पंक्ति का उपयोग करें।", "Services required"),
    nri_field("linked_account_two", "Second other account to be linked (type, account number, name)", "లింక్ చేయాల్సిన రెండవ ఖాతా (రకం, ఖాతా నంబర్, పేరు)", "लिंक किया जाने वाला दूसरा खाता (प्रकार, खाता नंबर, नाम)", False, "textarea", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Services required"),
    nri_field("linked_account_three", "Third other account to be linked (type, account number, name)", "లింక్ చేయాల్సిన మూడవ ఖాతా (రకం, ఖాతా నంబర్, పేరు)", "लिंक किया जाने वाला तीसरा खाता (प्रकार, खाता नंबर, नाम)", False, "textarea", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Services required"),
    nri_field("internet_banking_viewing", "Internet Banking viewing rights (First or Second applicant)", "ఇంటర్నెట్ బ్యాంకింగ్ వీక్షణ హక్కులు (మొదటి లేదా రెండవ దరఖాస్తుదారు)", "इंटरनेट बैंकिंग देखने के अधिकार (पहला या दूसरा आवेदक)", False, "text", "State which applicant(s) should receive viewing rights.", "ఎవరికి వీక్షణ హక్కులు కావాలో చెప్పండి.", "बताएँ किस आवेदक को देखने के अधिकार चाहिए।", "Services required"),
    nri_field("internet_banking_transaction", "Internet Banking transaction rights (First or Second applicant)", "ఇంటర్నెట్ బ్యాంకింగ్ లావాదేవీ హక్కులు (మొదటి లేదా రెండవ దరఖాస్తుదారు)", "इंटरनेट बैंकिंग लेनदेन अधिकार (पहला या दूसरा आवेदक)", False, "text", "State which applicant(s) should receive transaction rights.", "ఎవరికి లావాదేవీ హక్కులు కావాలో చెప్పండి.", "बताएँ किस आवेदक को लेनदेन अधिकार चाहिए।", "Services required"),
    nri_field("sms_alerts", "SMS alerts (Required or Not required)", "SMS అలర్ట్స్ (కావాలి లేదా వద్దు)", "SMS अलर्ट (चाहिए या नहीं)", False, "text", "The source form says alerts go to the mobile number in Part I.", "అలర్ట్స్ Part Iలోని మొబైల్ నంబర్‌కు వెళ్తాయని మూల ఫారం చెబుతుంది.", "मूल फ़ॉर्म के अनुसार अलर्ट Part I के मोबाइल नंबर पर आएँगे।", "Services required"),
    nri_field("email_alerts", "Email alerts (Yes or No)", "ఈమెయిల్ అలర్ట్స్ (అవును లేదా కాదు)", "ईमेल अलर्ट (हाँ या नहीं)", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Services required"),
    nri_field("cheque_book", "Cheque book (Yes or No)", "చెక్ బుక్ (అవును లేదా కాదు)", "चेक बुक (हाँ या नहीं)", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Services required"),
    nri_field("tele_banking_kit", "Tele-Banking Kit (Yes or No)", "టెలి-బ్యాంకింగ్ కిట్ (అవును లేదా కాదు)", "टेली-बैंकिंग किट (हाँ या नहीं)", False, "text", "The source form says the kit is collected from the branch only.", "కిట్ బ్రాంచ్ నుంచే తీసుకోవాలని మూల ఫారం చెబుతుంది.", "मूल फ़ॉर्म कहता है कि किट केवल शाखा से मिलेगी।", "Services required"),
    nri_field("existing_sbi_nre_nro_type", "Existing SBI India NRE or NRO account type, if applicable", "భారతదేశంలోని ఇప్పటికే ఉన్న SBI NRE లేదా NRO ఖాతా రకం", "भारत में मौजूदा SBI NRE या NRO खाता प्रकार", False, "text", "The source form says verification is not necessary if you have an existing SBI NRE/NRO account in India.", "భారతదేశంలో SBI NRE/NRO ఖాతా ఉంటే ధృవీకరణ అవసరం లేదని మూల ఫారం చెబుతుంది.", "मूल फ़ॉर्म के अनुसार भारत में मौजूदा SBI NRE/NRO खाता होने पर सत्यापन आवश्यक नहीं है।", "Initial remittance"),
    nri_field("existing_sbi_account_number", "Existing SBI account number", "ఇప్పటికే ఉన్న SBI ఖాతా నంబర్", "मौजूदा SBI खाता नंबर", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Initial remittance"),
    nri_field("remittance_mode", "Initial remittance mode (Cheque, Wire Transfer, or Other)", "ప్రారంభ రిమిటెన్స్ విధానం (చెక్, వైర్ ట్రాన్స్‌ఫర్ లేదా ఇతరము)", "प्रारंभिक रेमिटेंस का तरीका (चेक, वायर ट्रांसफ़र या अन्य)", False, "text", "Choose a mode printed on the source form.", "మూల ఫారంలో ఉన్న విధానాన్ని ఎంచుకోండి.", "मूल फ़ॉर्म में दिया तरीका चुनें।", "Initial remittance"),
    nri_field("remittance_amount", "Initial remittance amount", "ప్రారంభ రిమిటెన్స్ మొత్తం", "प्रारंभिक रेमिटेंस राशि", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Initial remittance"),
    nri_field("remittance_currency", "Initial remittance currency", "ప్రారంభ రిమిటెన్స్ కరెన్సీ", "प्रारंभिक रेमिटेंस मुद्रा", False, "text", "State the currency.", "కరెన్సీ చెప్పండి.", "मुद्रा बताएँ।", "Initial remittance"),
    nri_field("remittance_date", "Initial remittance date", "ప్రారంభ రిమిటెన్స్ తేదీ", "प्रारंभिक रेमिटेंस की तारीख", False, "text", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Initial remittance"),
    nri_field("remitting_bank", "Remitting bank or exchange company name and address", "రిమిటెన్స్ పంపే బ్యాంక్ లేదా ఎక్స్చేంజ్ కంపెనీ పేరు, చిరునామా", "रेमिटेंस भेजने वाले बैंक या एक्सचेंज कंपनी का नाम और पता", False, "textarea", "Optional.", "ఐచ్ఛికం.", "वैकल्पिक।", "Initial remittance"),
    nri_field("tdr_interest_payment_instruction", "TDR interest payment instruction", "TDR వడ్డీ చెల్లింపు సూచన", "TDR ब्याज भुगतान निर्देश", False, "textarea", "The source form offers transfer to Savings/Current Account or issue a cheque in a listed currency.", "మూల ఫారం సేవింగ్స్/కరెంట్ ఖాతాకు బదిలీ లేదా జాబితాలోని కరెన్సీలో చెక్ ఎంపికలను ఇస్తుంది.", "मूल फ़ॉर्म में Savings/Current Account में ट्रांसफ़र या दी गई मुद्रा में चेक का विकल्प है।", "Payment and renewal instructions"),
    nri_field("tdr_renewal_instruction", "TDR/STDR maturity instruction", "TDR/STDR మెచ్యూరిటీ సూచన", "TDR/STDR परिपक्वता निर्देश", False, "textarea", "The source form offers renewal of principal and interest, renewal of principal with interest credited, or no renewal with transfer/cheque.", "మూల ఫారం అసలు+వడ్డీ పునరుద్ధరణ, వడ్డీ బదిలీతో అసలు పునరుద్ధరణ, లేదా పునరుద్ధరణ వద్దు వంటి ఎంపికలు ఇస్తుంది.", "मूल फ़ॉर्म में मूलधन व ब्याज नवीनीकरण, ब्याज जमा के साथ मूलधन नवीनीकरण, या नवीनीकरण न करके ट्रांसफ़र/चेक के विकल्प हैं।", "Payment and renewal instructions"),
    nri_field("declarations_acknowledged", "Applicant confirms they have read the printed declarations (Yes or No)", "ముద్రించిన ప్రకటనలను చదివినట్లు దరఖాస్తుదారు నిర్ధారణ (అవును లేదా కాదు)", "आवेदक ने मुद्रित घोषणाएँ पढ़ीं (हाँ या नहीं)", False, "text", "This voice confirmation is not a signature. The source form requires applicant signature(s) below the declarations.", "ఈ వాయిస్ నిర్ధారణ సంతకం కాదు. మూల ఫారంలో ప్రకటనల కింద దరఖాస్తుదారుల సంతకాలు అవసరం.", "यह वॉइस पुष्टि हस्ताक्षर नहीं है। मूल फ़ॉर्म में घोषणाओं के नीचे आवेदक के हस्ताक्षर आवश्यक हैं।", "Declarations and undertaking"),
]

for nri_item in SBI_NRI_FIELDS:
    item_id = nri_item["id"]
    if item_id.startswith("nominee_") and item_id != "nomination_choice":
        nri_item["show_if"] = "nomination"
    elif item_id.startswith("account_nre_"):
        nri_item["show_if"] = "account_nre"
    elif item_id.startswith("account_nro_"):
        nri_item["show_if"] = "account_nro"
    elif item_id.startswith("account_fcnr_"):
        nri_item["show_if"] = "account_fcnr"
    elif item_id in {"applicant1_card_type", "applicant1_card_name"}:
        nri_item["show_if"] = "atm_card"
    elif item_id in {"applicant2_card_type", "applicant2_card_name"}:
        nri_item["show_if"] = "second_applicant_card"

FORMS.extend([
    {
        "id": "account-opening-demo", "title": "SBI NRI Account Opening Form (Demo)",
        "title_te": "SBI NRI ఖాతా ప్రారంభ ఫారం (నమూనా)",
        "title_hi": "SBI NRI खाता खोलने का फ़ॉर्म (डेमो)",
        "purpose": "A six-page demonstration form based on the supplied State Bank of India Account Opening Form for Non-Resident Individuals. It is not an official application and is not submitted to SBI.",
        "purpose_te": "సరఫరా చేసిన స్టేట్ బ్యాంక్ ఆఫ్ ఇండియా NRI ఖాతా ప్రారంభ ఫారం ఆధారంగా రూపొందించిన ఆరు పేజీల నమూనా. ఇది అధికారిక దరఖాస్తు కాదు; SBIకి పంపబడదు.",
        "purpose_hi": "यह दिए गए State Bank of India के छह-पृष्ठीय NRI खाता फ़ॉर्म पर आधारित डेमो है। यह आधिकारिक आवेदन नहीं है और SBI को जमा नहीं किया जाता।",
        "bank_name": "State Bank of India",
        "category": "Bank Account Opening",
        "account_type": "Non-Resident Individual (NRI)",
        "form_type": "Demo Form",
        "original_pdf": "assets/sbi_nri_account_opening_original.pdf",
        "original_pages": 6,
        "office_use_sections": SBI_NRI_OFFICE_USE_SECTIONS,
        "physical_completion_note": "The source instructions request two self-attested passport-size photographs, attested identity/address documents and any additional proof listed on page 2, initial remittance by cheque or draft in favour of State Bank of India with the applicant's name, and the relevant Power of Attorney when applying through an attorney. The printed signature and photograph areas still require physical completion; a spoken confirmation is not a signature.",
        "fields": [*SBI_NRI_FIELDS],
    },
    {
        "id": "canara-cash-deposit-demo",
        "title": "Canara Bank Cash Deposit / Pay-in Slip (Demo)",
        "title_te": "కెనరా బ్యాంక్ నగదు డిపాజిట్ / పే-ఇన్ స్లిప్ (నమూనా)",
        "title_hi": "केनरा बैंक नकद जमा / पे-इन स्लिप (डेमो)",
        "purpose": "A two-page demonstration based on the supplied Canara Bank deposit/pay-in slip. It is not submitted to Canara Bank and does not confirm a deposit.",
        "purpose_te": "అందించిన కెనరా బ్యాంక్ డిపాజిట్ / పే-ఇన్ స్లిప్ ఆధారంగా రూపొందించిన రెండు పేజీల నమూనా. ఇది కెనరా బ్యాంక్‌కు పంపబడదు; డిపాజిట్ జరిగిందని నిర్ధారించదు.",
        "purpose_hi": "यह दिए गए केनरा बैंक जमा / पे-इन स्लिप पर आधारित दो-पृष्ठीय डेमो है। इसे बैंक में जमा नहीं किया जाता और जमा होने की पुष्टि नहीं करता।",
        "bank_name": "Canara Bank",
        "category": "Bank Deposit",
        "form_type": "Demo Form",
        "original_pdf": "assets/canara_cash_deposit_payin_slip_original.pdf",
        "original_pages": 2,
        "office_use_sections": [
            "Transaction ID - bank staff use only; leave blank.",
            "Officer / Cashier / CSA signature - bank staff only.",
        ],
        "physical_completion_note": "The depositor signature must be handwritten on the printed slip. Do not enter a signature through VoiceBanking. The source form labels Transaction ID and Officer/Cashier/CSA fields for bank staff; leave them blank.",
        "fields": [
            {"id": "branch_name", "label": "Branch name", "group": "Deposit details", "required": False, "type": "text"},
            {"id": "deposit_date", "label": "Date", "group": "Deposit details", "required": True, "type": "date"},
            {"id": "account_number_or_credit_card_number", "label": "Account number or credit card number", "group": "Deposit details", "required": True, "type": "text"},
            {"id": "depositor_name", "label": "Depositor name", "group": "Depositor details", "required": True, "type": "text"},
            {"id": "depositor_phone", "label": "Telephone number / mobile number", "group": "Depositor details", "required": False, "type": "tel"},
            {"id": "depositor_email", "label": "E-mail ID", "group": "Depositor details", "required": False, "type": "email"},
            {"id": "amount_in_figures", "label": "Amount in figures (INR)", "group": "Deposit details", "required": True, "type": "number"},
            {"id": "amount_in_words", "label": "Rupees in words", "group": "Deposit details", "required": True, "type": "text"},
            {"id": "cash_notes_500", "label": "Number of INR 500 notes", "group": "Cash denomination", "required": False, "type": "number"},
            {"id": "cash_notes_200", "label": "Number of INR 200 notes", "group": "Cash denomination", "required": False, "type": "number"},
            {"id": "cash_notes_100", "label": "Number of INR 100 notes", "group": "Cash denomination", "required": False, "type": "number"},
            {"id": "cash_notes_50", "label": "Number of INR 50 notes", "group": "Cash denomination", "required": False, "type": "number"},
            {"id": "cash_notes_20", "label": "Number of INR 20 notes", "group": "Cash denomination", "required": False, "type": "number"},
            {"id": "cash_notes_10", "label": "Number of INR 10 notes", "group": "Cash denomination", "required": False, "type": "number"},
            {"id": "cash_notes_5", "label": "Number of INR 5 notes", "group": "Cash denomination", "required": False, "type": "number"},
            {"id": "cash_coins_count", "label": "Number of coins", "group": "Cash denomination", "required": False, "type": "number"},
            {"id": "cash_coins_amount", "label": "Total value of coins (INR)", "group": "Cash denomination", "required": False, "type": "number"},
            {"id": "cheque_1_number", "label": "Cheque 1 number", "group": "Cheque details", "required": False, "type": "text"},
            {"id": "cheque_1_date", "label": "Cheque 1 date", "group": "Cheque details", "required": False, "type": "date"},
            {"id": "cheque_1_bank_branch", "label": "Cheque 1 bank and branch", "group": "Cheque details", "required": False, "type": "text"},
            {"id": "cheque_1_amount", "label": "Cheque 1 amount (₹)", "group": "Cheque details", "required": False, "type": "number"},
            {"id": "cheque_2_number", "label": "Cheque 2 number", "group": "Cheque details", "required": False, "type": "text"},
            {"id": "cheque_2_date", "label": "Cheque 2 date", "group": "Cheque details", "required": False, "type": "date"},
            {"id": "cheque_2_bank_branch", "label": "Cheque 2 bank and branch", "group": "Cheque details", "required": False, "type": "text"},
            {"id": "cheque_2_amount", "label": "Cheque 2 amount (₹)", "group": "Cheque details", "required": False, "type": "number"},
            {"id": "cheque_3_number", "label": "Cheque 3 number", "group": "Cheque details", "required": False, "type": "text"},
            {"id": "cheque_3_date", "label": "Cheque 3 date", "group": "Cheque details", "required": False, "type": "date"},
            {"id": "cheque_3_bank_branch", "label": "Cheque 3 bank and branch", "group": "Cheque details", "required": False, "type": "text"},
            {"id": "cheque_3_amount", "label": "Cheque 3 amount (₹)", "group": "Cheque details", "required": False, "type": "number"},
            {"id": "remitter_name", "label": "Name of the remitter", "group": "Remitter details", "required": False, "type": "text"},
            {"id": "remitter_phone", "label": "Remitter telephone / mobile number", "group": "Remitter details", "required": False, "type": "tel"},
            {"id": "remitter_email", "label": "Remitter e-mail ID", "group": "Remitter details", "required": False, "type": "email"},
        ],
    },
    {
        "id": "debit-card-demo", "title": "Sample Debit Card Request Form", "title_te": "నమూనా డెబిట్ కార్డు అభ్యర్థన ఫారం",
        "purpose": "A demo request for an existing account holder. No card order is submitted.", "purpose_te": "ఇప్పటికే ఖాతా ఉన్నవారి కోసం నమూనా అభ్యర్థన. కార్డు ఆర్డర్ పంపబడదు.",
        "fields": [
            {"id": "full_name", "label": "Account holder name", "label_te": "ఖాతాదారు పేరు", "required": True, "type": "text"},
            {"id": "phone_number", "label": "Contact phone number", "label_te": "సంప్రదింపు ఫోన్ నంబర్", "required": True, "type": "tel"},
            {"id": "delivery_address", "label": "Delivery address", "label_te": "డెలివరీ చిరునామా", "required": True, "type": "textarea"},
        ],
    },
    {
        "id": "cheque-book-demo", "title": "Sample Cheque Book Request Form", "title_te": "నమూనా చెక్కు పుస్తక అభ్యర్థన ఫారం",
        "purpose": "A demo cheque book request for an existing account. No request is sent to a bank.", "purpose_te": "ఇప్పటికే ఉన్న ఖాతా కోసం నమూనా చెక్కు పుస్తక అభ్యర్థన. బ్యాంకుకు పంపబడదు.",
        "fields": [
            {"id": "full_name", "label": "Account holder name", "label_te": "ఖాతాదారు పేరు", "required": True, "type": "text"},
            {"id": "phone_number", "label": "Contact phone number", "label_te": "సంప్రదింపు ఫోన్ నంబర్", "required": True, "type": "tel"},
            {"id": "delivery_address", "label": "Delivery address", "label_te": "డెలివరీ చిరునామా", "required": True, "type": "textarea"},
        ],
    },
    {
        "id": "loan-enquiry-demo", "title": "Sample Loan Enquiry Form", "title_te": "నమూనా రుణ విచారణ ఫారం",
        "purpose": "A demo enquiry to help organize details before contacting a bank. It is not a loan application.", "purpose_te": "బ్యాంకును సంప్రదించే ముందు వివరాలను సిద్ధం చేసుకునే నమూనా విచారణ. ఇది రుణ దరఖాస్తు కాదు.",
        "fields": [
            {"id": "full_name", "label": "Full name", "label_te": "పూర్తి పేరు", "required": True, "type": "text"},
            {"id": "phone_number", "label": "Contact phone number", "label_te": "సంప్రదింపు ఫోన్ నంబర్", "required": True, "type": "tel"},
            {"id": "loan_purpose", "label": "What would the loan be for?", "label_te": "రుణం ఎందుకోసం కావాలి?", "explanation": "Do not share account numbers, passwords, or other confidential banking information.", "required": True, "type": "textarea"},
        ],
    },
    {
        "id": "scholarship-demo", "title": "Sample Scholarship Enquiry Form", "title_te": "నమూనా స్కాలర్‌షిప్ విచారణ ఫారం",
        "purpose": "A demo form to organize information for a scholarship enquiry. It is not an official application.", "purpose_te": "స్కాలర్‌షిప్ విచారణ కోసం వివరాలను సిద్ధం చేసే నమూనా ఫారం. ఇది అధికారిక దరఖాస్తు కాదు.",
        "fields": [
            {"id": "student_name", "label": "Student name", "label_te": "విద్యార్థి పేరు", "required": True, "type": "text"},
            {"id": "school_name", "label": "School or college", "label_te": "పాఠశాల లేదా కళాశాల", "required": True, "type": "text"},
            {"id": "course", "label": "Course or class", "label_te": "కోర్సు లేదా తరగతి", "required": True, "type": "text"},
            {"id": "contact_phone", "label": "Contact phone number", "label_te": "సంప్రదింపు ఫోన్ నంబర్", "required": True, "type": "tel"},
        ],
    },
])

# All source PDFs/templates in this demo are English; guidance is localized separately.
for form_template in FORMS:
    form_template.setdefault("original_language", "en")

FORM_SYNONYMS: dict[str, set[str]] = {
    "account-opening-demo": {"account", "open account", "opening account", "new account", "bank account", "savings account", "sbi", "state bank of india", "nri", "nri account", "non resident individual", "nre", "nro", "fcnr", "sbi nri", "ఖాతా", "బ్యాంకు ఖాతా", "కొత్త ఖాతా", "NRI ఖాతా", "SBI NRI", "एसबीआई", "अनिवासी भारतीय", "एनआरआई खाता"},
    "canara-cash-deposit-demo": {"canara", "canara bank", "deposit", "cash deposit", "bank deposit", "deposit slip", "pay in slip", "pay-in slip", "cash deposit form", "canara bank deposit slip", "కెనరా బ్యాంక్", "నగదు డిపాజిట్", "డిపాజిట్ స్లిప్", "केनरा बैंक", "नकद जमा", "जमा पर्ची"},
    "address-update": {"address", "change address", "update address", "new address", "చిరునామా", "చిరునామా మార్చు"},
    "contact-update": {"mobile", "phone", "mobile number", "phone number", "contact", "change number", "update number", "ఫోన్", "మొబైల్", "ఫోన్ నంబర్"},
    "debit-card-demo": {"debit card", "atm card", "card", "డెబిట్ కార్డు", "ఏటీఎం కార్డు"},
    "cheque-book-demo": {"cheque book", "check book", "cheque", "చెక్కు పుస్తకం", "చెక్ బుక్"},
    "loan-enquiry-demo": {"loan", "borrow", "రుణం", "లోన్"},
    "scholarship-demo": {"scholarship", "student aid", "education grant", "స్కాలర్‌షిప్", "విద్యార్థి ఉపకార వేతనం"},
}


def initialize_database() -> None:
    with sqlite3.connect(DATABASE) as connection:
        connection.execute(
            "CREATE TABLE IF NOT EXISTS form_templates "
            "(id TEXT PRIMARY KEY, title TEXT NOT NULL, data TEXT NOT NULL)"
        )
        import json

        connection.executemany(
            "INSERT OR REPLACE INTO form_templates (id, title, data) VALUES (?, ?, ?)",
            [(form["id"], form["title"], json.dumps(form, ensure_ascii=False)) for form in FORMS],
        )


initialize_database()


class ValidateRequest(BaseModel):
    form_id: str | None = None
    fields: dict[str, str] = Field(default_factory=dict)
    field_labels: dict[str, str] = Field(default_factory=dict)


class PdfRequest(ValidateRequest):
    title: str | None = None
    confirmed: bool


class FormSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=300)


class FormSessionRequest(BaseModel):
    form_id: str


class FormAnswerRequest(BaseModel):
    field_id: str
    value: str = Field(max_length=2000)


class SpeechOutputRequest(BaseModel):
    locale: str
    text: str = Field(min_length=1, max_length=3000)
    gender: str = "female"
    cache_preview: bool = False
    request_id: str | None = Field(default=None, max_length=100)


class SpeechCancelRequest(BaseModel):
    request_id: str = Field(min_length=1, max_length=100)


class AnswerTranslationRequest(BaseModel):
    locale: str
    field_id: str
    field_label: str = Field(max_length=300)
    field_type: str = Field(default="text", max_length=40)
    text: str = Field(min_length=1, max_length=2000)


class FormTextTranslationRequest(BaseModel):
    locale: str
    texts: list[str] = Field(min_length=1, max_length=100)


def reject_sensitive_fields(fields: dict[str, str], labels: dict[str, str]) -> None:
    forbidden_label = re.compile(r"\b(pin|otp|cvv|password|passcode|security code|internet banking)\b", re.I)
    forbidden_answer = re.compile(r"\b(atm\s*pin|otp|cvv|password|passcode|security code|internet banking)\b", re.I)
    if any(forbidden_label.search(value) for value in (*fields.keys(), *labels.values())) or any(
        forbidden_answer.search(value) for value in fields.values()
    ):
        raise HTTPException(status_code=422, detail="Sensitive banking credentials must not be entered.")


def get_form(form_id: str | None) -> dict | None:
    if form_id is None:
        return None
    form = next((item for item in FORMS if item["id"] == form_id), None)
    if form is None:
        raise HTTPException(status_code=404, detail="Form template not found.")
    return form


@app.get("/")
def home() -> dict[str, str]:
    return {"name": "VoiceBanking", "message": "Banking forms made simple, just by speaking."}


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


def azure_speech_settings() -> tuple[str, str] | None:
    key = os.environ.get("AZURE_SPEECH_KEY", "").strip()
    region = os.environ.get("AZURE_SPEECH_REGION", "").strip()
    return (key, region) if key and region else None


# Cache only explicit, non-personalized voice previews. Spoken form answers and
# review summaries can contain personal data and are always synthesized afresh.
_speech_preview_cache: OrderedDict[str, bytes] = OrderedDict()
_speech_cache_lock = Lock()
_active_speech_synthesizers: dict[str, object] = {}
_active_speech_lock = Lock()


def azure_translator_settings() -> tuple[str, str, str] | None:
    key = os.environ.get("AZURE_TRANSLATOR_KEY", "").strip()
    region = os.environ.get("AZURE_TRANSLATOR_REGION", "").strip()
    endpoint = os.environ.get("AZURE_TRANSLATOR_ENDPOINT", "https://api.cognitive.microsofttranslator.com").strip().rstrip("/")
    return (key, region, endpoint) if key and region and endpoint else None


@app.get("/api/voice/diagnostics")
def speech_diagnostics() -> dict:
    azure_available = azure_speech_settings() is not None
    translator_available = azure_translator_settings() is not None
    return {
        "backend_speech_provider": "Azure Speech" if azure_available else None,
        "backend_speech_configured": azure_available,
        "backend_recognition_locales": ["en-IN", "te-IN", "hi-IN"] if azure_available else [],
        "backend_speech_output_locales": ["en-IN", "te-IN", "hi-IN"] if azure_available else [],
        "backend_translation_provider": "Azure Translator" if translator_available else None,
        "backend_translation_configured": translator_available,
        "backend_translation_locales": ["te-IN", "hi-IN"] if translator_available else [],
    }


def azure_translator_batch(path: str, parameters: dict[str, str], texts: list[str]) -> list[dict]:
    settings = azure_translator_settings()
    if settings is None:
        raise HTTPException(status_code=503, detail="Azure Translator is not configured. Set AZURE_TRANSLATOR_KEY and AZURE_TRANSLATOR_REGION on the backend.")
    key, region, endpoint = settings
    request_url = f"{endpoint}/{path}?{urlencode(parameters)}"
    provider_request = UrlRequest(request_url, data=json.dumps([{"Text": text} for text in texts], ensure_ascii=False).encode("utf-8"), headers={
        "Ocp-Apim-Subscription-Key": key,
        "Ocp-Apim-Subscription-Region": region,
        "Content-Type": "application/json; charset=UTF-8",
        "Accept": "application/json",
    }, method="POST")
    try:
        with urlopen(provider_request, timeout=20) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except HTTPError as error:
        logger.warning("Azure translation failed operation=%s status=%s", path, error.code)
        raise HTTPException(status_code=502, detail=f"Translation provider returned HTTP {error.code}.") from error
    except (URLError, TimeoutError, json.JSONDecodeError, UnicodeDecodeError) as error:
        logger.warning("Azure translation unavailable operation=%s error=%s", path, type(error).__name__)
        raise HTTPException(status_code=502, detail="The configured translation service is temporarily unavailable.") from error
    if not isinstance(payload, list) or not payload or any(not isinstance(item, dict) for item in payload):
        raise HTTPException(status_code=502, detail="The translation service returned an invalid response.")
    return payload


def azure_translator_call(path: str, parameters: dict[str, str], text: str) -> dict:
    return azure_translator_batch(path, parameters, [text])[0]


def transliterate_name(text: str, locale: str) -> str:
    language, source_script = ("te", "Telu") if locale == "te-IN" else ("hi", "Deva")
    result = azure_translator_call("transliterate", {
        "api-version": "3.0", "language": language, "fromScript": source_script, "toScript": "Latn",
    }, text)
    candidate = str(result.get("text") or "").strip()
    if not candidate:
        raise HTTPException(status_code=422, detail="The name could not be transliterated. Please repeat it or type the official English spelling.")
    return " ".join(word[:1].upper() + word[1:] for word in candidate.split())


def translate_answer_text(text: str, locale: str) -> str:
    language = "te" if locale == "te-IN" else "hi"
    result = azure_translator_call("translate", {"api-version": "3.0", "from": language, "to": "en"}, text)
    translations = result.get("translations")
    if not isinstance(translations, list) or not translations or not isinstance(translations[0], dict):
        raise HTTPException(status_code=502, detail="The translation service did not return an English value.")
    candidate = str(translations[0].get("text") or "").strip()
    if not candidate:
        raise HTTPException(status_code=422, detail="The answer could not be translated. Please repeat it.")
    return candidate


@app.post("/api/voice/translate-form-text")
def translate_form_text(request: FormTextTranslationRequest) -> dict:
    locale = request.locale.strip()
    language = {"te-IN": "te", "hi-IN": "hi"}.get(locale)
    if language is None:
        raise HTTPException(status_code=400, detail="Form guidance translation supports te-IN and hi-IN.")
    if any(not text.strip() or len(text) > 2000 for text in request.texts):
        raise HTTPException(status_code=422, detail="Form guidance text must contain 1 to 2000 characters.")
    translated = azure_translator_batch("translate", {
        "api-version": "3.0", "from": "en", "to": language,
    }, [text.strip() for text in request.texts])
    values: list[str] = []
    for item in translated:
        entries = item.get("translations")
        if not isinstance(entries, list) or not entries or not isinstance(entries[0], dict):
            raise HTTPException(status_code=502, detail="The translation service returned incomplete form guidance.")
        values.append(str(entries[0].get("text") or ""))
    if len(values) != len(request.texts) or any(not value.strip() for value in values):
        raise HTTPException(status_code=502, detail="The translation service returned incomplete form guidance.")
    return {"original_language": "en", "target_language": locale, "translations": values}


def normalize_spoken_digits(text: str, locale: str) -> str:
    import unicodedata

    word_digits = {
        "zero": "0", "oh": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5",
        "six": "6", "seven": "7", "eight": "8", "nine": "9",
        "शून्य": "0", "जीरो": "0", "एक": "1", "दो": "2", "तीन": "3", "चार": "4", "पाँच": "5", "पांच": "5", "छह": "6", "छः": "6", "सात": "7", "आठ": "8", "नौ": "9",
        "సున్నా": "0", "ఒకటి": "1", "రెండు": "2", "మూడు": "3", "నాలుగు": "4", "ఐదు": "5", "ఆరు": "6", "ఏడు": "7", "ఎనిమిది": "8", "తొమ్మిది": "9",
    }
    tokens = text.strip().split()
    normalized_tokens: list[str] = []
    for token in tokens:
        cleaned = token.strip(".,;:()[]{}")
        if cleaned.lower() in word_digits:
            normalized_tokens.append(word_digits[cleaned.lower()])
            continue
        converted = "".join(str(unicodedata.digit(char)) if char.isdigit() else char for char in token)
        normalized_tokens.append(converted)
    if normalized_tokens and all(re.fullmatch(r"\+?\d+", token) for token in normalized_tokens):
        return "".join(normalized_tokens)
    return " ".join(normalized_tokens)


def parse_english_number_words(value: str) -> str | None:
    """Convert a translation such as 'ninety eight thousand' into digits without guessing."""
    small = {
        "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
        "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
        "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17,
        "eighteen": 18, "nineteen": 19,
    }
    tens = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90}
    scales = {"thousand": 1_000, "lakh": 100_000, "lac": 100_000, "million": 1_000_000, "crore": 10_000_000, "billion": 1_000_000_000}
    tokens = re.findall(r"[a-z]+", value.casefold().replace("and", " "))
    if not tokens or any(token not in small and token not in tens and token not in scales and token != "hundred" for token in tokens):
        return None
    total = current = 0
    for token in tokens:
        if token in small:
            current += small[token]
        elif token in tens:
            current += tens[token]
        elif token == "hundred":
            current = max(1, current) * 100
        else:
            total += max(1, current) * scales[token]
            current = 0
    return str(total + current)


def normalize_translated_date(value: str) -> tuple[str, bool]:
    numeric_date = re.fullmatch(r"\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})\s*", value)
    if numeric_date:
        first, second, year = (int(part) for part in numeric_date.groups())
        if first <= 12 and second <= 12:
            return value, True
        try:
            parsed = date(year, second, first) if first > 12 >= second else date(year, first, second)
            return parsed.strftime("%d/%m/%Y"), False
        except ValueError:
            return value, True
    formats = ("%d %B %Y", "%B %d, %Y", "%B %d %Y", "%d %b %Y", "%b %d, %Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y")
    for date_format in formats:
        try:
            parsed = datetime.strptime(value.strip().rstrip("."), date_format)
            return parsed.strftime("%d/%m/%Y"), False
        except ValueError:
            continue
    return value, True


@app.post("/api/voice/translate-answer")
def translate_voice_answer(request: AnswerTranslationRequest) -> dict:
    locale = request.locale.strip()
    if locale not in {"te-IN", "hi-IN"}:
        raise HTTPException(status_code=400, detail="Answer translation supports te-IN and hi-IN.")
    value = request.text.strip()
    if not value:
        raise HTTPException(status_code=422, detail="The spoken answer is empty.")
    field_id = request.field_id.casefold()
    label = request.field_label.casefold()
    name_field = bool(re.search(r"(?:^|_)(?:full_name|guardian_name|mother|nominee_name|witness_.*_name|name)$", field_id)) or field_id.endswith("_name")
    address_field = "address" in field_id or "address" in label
    date_field = "date" in field_id or "date" in label or "birth" in field_id
    number_field = request.field_type == "tel" or bool(re.search(r"account.*number|account_number|passport_number|pan_number|postal_code|pin_code|pin$", field_id))
    sensitive_identifier = bool(re.search(r"account.*number|account_number|passport_number|pan_number|postal_code|pin_code|pin$", field_id))
    yes_no_field = bool(re.search(r"\b(?:yes or no|yes/no)\b", label))

    affirmative = re.search(r"(?:^|\s)(?:yes|yeah|correct|అవును|అవునండి|సరే|हाँ|हां|हाँजी|हाँ जी|ठीक है)(?:$|[\s।.!?,])", value, re.I)
    negative = re.search(r"(?:^|\s)(?:no|nope|కాదు|వద్దు|లేదు|नहीं|नही|मत)(?:$|[\s।.!?,])", value, re.I)
    if yes_no_field and (affirmative or negative):
        english_value = "Yes" if affirmative and not negative else "No"
        return {"value": english_value, "needs_confirmation": False, "confirmation_reason": None, "kind": "yes_no", "provider": "local language rules"}

    if number_field:
        english_value = normalize_spoken_digits(value, locale)
        if not re.fullmatch(r"\+?[\d\s().-]+", english_value):
            translated_number = translate_answer_text(value, locale)
            english_value = normalize_spoken_digits(translated_number, "en-IN")
            if not re.fullmatch(r"\+?[\d\s().-]+", english_value):
                english_value = parse_english_number_words(translated_number) or ""
            if not english_value:
                raise HTTPException(status_code=422, detail="The number could not be converted safely. Please say each digit separately or type it.")
        english_value = re.sub(r"[\s().-]", "", english_value)
        return {
            "value": english_value, "needs_confirmation": sensitive_identifier,
            "confirmation_reason": "identifier" if sensitive_identifier else None,
            "kind": "identifier" if sensitive_identifier else "number", "provider": "local digit normalization",
        }

    # Preserve known account products and official acronyms instead of translating their legal meaning.
    account_terms = re.findall(r"\b(?:NRE|NRO|FCNR(?:\s*\(B\))?|INR|USD|EUR|GBP)\b", value, re.I)
    if "account_types_requested" in field_id:
        native_terms = (
            (r"ఎన్\s*ఆర్\s*ఈ|ఎన్ఆర్ఈ", "NRE"), (r"ఎన్\s*ఆర్\s*ఓ|ఎన్ఆర్ఓ", "NRO"),
            (r"ఎఫ్\s*సి\s*ఎన్\s*ఆర్|ఎఫ్సిఎన్ఆర్", "FCNR"),
            (r"एन\s*आर\s*ई|एनआरई", "NRE"), (r"एन\s*आर\s*ओ|एनआरओ", "NRO"),
            (r"एफ\s*सी\s*एन\s*आर|एफसीएनआर", "FCNR"),
        )
        account_terms.extend(term for pattern, term in native_terms if re.search(pattern, value, re.I))
    if account_terms:
        return {"value": " ".join(term.upper().replace("FCNR B", "FCNR (B)") for term in account_terms), "needs_confirmation": False, "confirmation_reason": None, "kind": "bank_term", "provider": "preserved official term"}

    if name_field:
        name_source = value
        if locale == "te-IN":
            name_source = re.sub(r"^నా\s*(?:పేరు|నామం)\s*", "", name_source).strip()
            name_source = re.sub(r"\s+(?:అని|అవును)[।.!?]*$", "", name_source).strip()
        else:
            name_source = re.sub(r"^मेरा\s*(?:नाम|पूरा नाम)\s*", "", name_source).strip()
            name_source = re.sub(r"\s+(?:है|हूँ|हूं)[।.!?]*$", "", name_source).strip()
        if re.search(r"[\u0c00-\u0c7f\u0900-\u097f]", name_source):
            english_value = transliterate_name(name_source, locale)
        else:
            english_value = name_source
        return {"value": english_value, "needs_confirmation": True, "confirmation_reason": "official_spelling", "kind": "name", "provider": "Azure Translator transliteration" if english_value != value else "original Latin spelling"}

    english_value = translate_answer_text(value, locale)
    kind = "address" if address_field else "date" if date_field else "text"
    confirmation_reason = "address_review" if address_field else "date_review" if date_field else None
    if date_field:
        english_value, ambiguous = normalize_translated_date(english_value)
        if ambiguous:
            confirmation_reason = "date_review"
    needs_confirmation = address_field or date_field
    return {"value": english_value, "needs_confirmation": needs_confirmation, "confirmation_reason": confirmation_reason, "kind": kind, "provider": "Azure Translator"}


@app.post("/api/voice/transcribe")
def transcribe_voice(locale: str, audio: UploadFile = File(...)) -> dict:
    supported_locales = {"en-in": "en-IN", "te-in": "te-IN", "hi-in": "hi-IN"}
    normalized_locale = supported_locales.get(locale.strip().lower())
    if not normalized_locale:
        raise HTTPException(status_code=400, detail="Supported speech locales are en-IN, te-IN, and hi-IN.")
    settings = azure_speech_settings()
    if settings is None:
        raise HTTPException(status_code=503, detail="Azure Speech is not configured. Set AZURE_SPEECH_KEY and AZURE_SPEECH_REGION on the backend.")
    contents = audio.file.read(MAX_UPLOAD_BYTES + 1)
    if len(contents) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Speech recording is too large. Please try a shorter answer.")
    if not contents.startswith(b"RIFF") or contents[8:12] != b"WAVE":
        raise HTTPException(status_code=415, detail="Speech audio must be a PCM WAV recording.")
    key, region = settings
    endpoint = f"https://{region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language={normalized_locale}&format=detailed"
    provider_request = UrlRequest(endpoint, data=contents, headers={
        "Ocp-Apim-Subscription-Key": key,
        "Content-Type": "audio/wav; codecs=audio/pcm; samplerate=16000",
        "Accept": "application/json",
    }, method="POST")
    logger.info("Azure speech recognition request locale=%s bytes=%d", normalized_locale, len(contents))
    try:
        with urlopen(provider_request, timeout=35) as response:
            result = json.loads(response.read().decode("utf-8"))
    except HTTPError as error:
        logger.warning("Azure speech recognition failed locale=%s status=%s", normalized_locale, error.code)
        raise HTTPException(status_code=502, detail=f"Speech recognition provider returned HTTP {error.code}.") from error
    except (URLError, TimeoutError, json.JSONDecodeError, UnicodeDecodeError) as error:
        logger.warning("Azure speech recognition unavailable locale=%s error=%s", normalized_locale, type(error).__name__)
        raise HTTPException(status_code=502, detail="The configured speech recognition service is temporarily unavailable.") from error
    if not isinstance(result, dict):
        logger.warning("Azure speech recognition returned an unexpected response locale=%s", normalized_locale)
        raise HTTPException(status_code=502, detail="The speech recognition service returned an invalid response.")
    transcript = str(result.get("DisplayText") or "").strip()
    if not transcript:
        raise HTTPException(status_code=422, detail="No speech was recognized. Please repeat your answer.")
    return {"text": transcript, "locale": normalized_locale, "provider": "Azure Speech"}


@app.post("/api/voice/synthesize")
def synthesize_voice(request: SpeechOutputRequest) -> Response:
    locales = {"en-in": "en-IN", "te-in": "te-IN", "hi-in": "hi-IN"}
    locale = locales.get(request.locale.strip().lower())
    if not locale:
        raise HTTPException(status_code=400, detail="Supported speech locales are en-IN, te-IN, and hi-IN.")
    voices = {
        ("en-IN", "female"): "en-IN-NeerjaNeural",
        ("en-IN", "male"): "en-IN-PrabhatNeural",
        ("te-IN", "female"): "te-IN-ShrutiNeural",
        ("te-IN", "male"): "te-IN-MohanNeural",
        ("hi-IN", "female"): "hi-IN-AnanyaNeural",
        ("hi-IN", "male"): "hi-IN-AaravNeural",
    }
    gender = request.gender.strip().lower()
    if gender not in {"female", "male"}:
        raise HTTPException(status_code=400, detail="Voice gender must be female or male.")
    voice = voices[(locale, gender)]
    settings = azure_speech_settings()
    if settings is None:
        raise HTTPException(status_code=503, detail="Azure Speech is not configured. Set AZURE_SPEECH_KEY and AZURE_SPEECH_REGION on the backend.")
    cache_key = hashlib.sha256(f"{locale}|{voice}|{request.text}".encode("utf-8")).hexdigest()
    if request.cache_preview:
        with _speech_cache_lock:
            cached_audio = _speech_preview_cache.get(cache_key)
            if cached_audio is not None:
                _speech_preview_cache.move_to_end(cache_key)
                return Response(content=cached_audio, media_type="audio/mpeg", headers={
                    "Cache-Control": "private, max-age=300", "X-Speech-Voice": voice, "X-Speech-Cache": "HIT",
                })

    from xml.sax.saxutils import escape as xml_escape

    key, region = settings
    # Split sentences with brief pauses and keep a calm, conversational pace.
    spoken_text = xml_escape(request.text.strip())
    spoken_text = re.sub(r"([.!?।॥])\s+", r'\1<break time="280ms"/>', spoken_text)
    ssml = (
        f"<speak version='1.0' xml:lang='{locale}' xmlns:mstts='https://www.w3.org/2001/mstts'>"
        f"<voice xml:lang='{locale}' name='{voice}'><prosody rate='-5%' volume='medium'>"
        f"{spoken_text}</prosody></voice></speak>"
    )
    logger.info("Azure speech synthesis request locale=%s voice=%s characters=%d", locale, voice, len(request.text))
    synthesizer = None
    try:
        import azure.cognitiveservices.speech as speechsdk

        speech_config = speechsdk.SpeechConfig(subscription=key, region=region)
        speech_config.speech_synthesis_voice_name = voice
        speech_config.set_speech_synthesis_output_format(
            speechsdk.SpeechSynthesisOutputFormat.Audio24Khz160KBitRateMonoMp3
        )
        synthesizer = speechsdk.SpeechSynthesizer(speech_config=speech_config, audio_config=None)
        if request.request_id:
            with _active_speech_lock:
                _active_speech_synthesizers[request.request_id] = synthesizer
        result = synthesizer.speak_ssml_async(ssml).get()
        if result.reason == speechsdk.ResultReason.SynthesizingAudioCompleted:
            audio_content = bytes(result.audio_data or b"")
        else:
            cancellation = speechsdk.SpeechSynthesisCancellationDetails.from_result(result)
            logger.warning("Azure Speech SDK synthesis cancelled locale=%s reason=%s", locale, cancellation.reason)
            raise HTTPException(status_code=502, detail="Azure Speech could not synthesize this response. Check the voice, resource region, and Azure service status.")
    except HTTPException:
        raise
    except ImportError as error:
        logger.error("Azure Speech SDK dependency is missing")
        raise HTTPException(status_code=503, detail="Azure Speech SDK is not installed. Install backend requirements and restart the service.") from error
    except Exception as error:
        logger.warning("Azure Speech SDK synthesis failed locale=%s error=%s", locale, type(error).__name__)
        raise HTTPException(status_code=502, detail="The configured Azure Speech service is temporarily unavailable.") from error
    finally:
        if request.request_id and synthesizer is not None:
            with _active_speech_lock:
                if _active_speech_synthesizers.get(request.request_id) is synthesizer:
                    _active_speech_synthesizers.pop(request.request_id, None)
    if not audio_content:
        raise HTTPException(status_code=502, detail="The speech output service returned empty audio.")
    if request.cache_preview:
        with _speech_cache_lock:
            _speech_preview_cache[cache_key] = audio_content
            _speech_preview_cache.move_to_end(cache_key)
            while len(_speech_preview_cache) > 24:
                _speech_preview_cache.popitem(last=False)
    return Response(content=audio_content, media_type="audio/mpeg", headers={
        "Cache-Control": "private, max-age=300" if request.cache_preview else "no-store",
        "X-Speech-Voice": voice, "X-Speech-Cache": "MISS" if request.cache_preview else "BYPASS",
    })


@app.post("/api/voice/cancel")
def cancel_speech(request: SpeechCancelRequest) -> dict[str, bool]:
    with _active_speech_lock:
        synthesizer = _active_speech_synthesizers.get(request.request_id)
    if synthesizer is not None:
        try:
            synthesizer.stop_speaking_async().get()
        except Exception as error:
            logger.debug("Azure Speech cancellation completed with %s", type(error).__name__)
    return {"cancelled": synthesizer is not None}


@app.get("/api/forms")
def list_forms() -> list[dict]:
    with sqlite3.connect(DATABASE) as connection:
        rows = connection.execute("SELECT data FROM form_templates ORDER BY rowid").fetchall()
    import json

    return [json.loads(row[0]) for row in rows]


@app.post("/api/forms/search")
def search_forms(request: FormSearchRequest) -> dict:
    query = request.query.casefold().strip()
    normalized_query = re.sub(r"[^\w\s]+", " ", query).strip()
    stop_words = {"i", "want", "to", "apply", "application", "for", "a", "an", "the", "please", "need", "help", "with", "me", "my", "form", "banking"}
    terms = set(normalized_query.split()) - stop_words
    scored: list[tuple[int, dict]] = []
    for form in FORMS:
        searchable = " ".join((
            form["title"], form.get("title_te", ""), form.get("title_hi", ""), form.get("purpose", ""),
            form.get("purpose_te", ""), " ".join(FORM_SYNONYMS.get(form["id"], set())),
        )).casefold()
        normalized_searchable = re.sub(r"[^\w\s]+", " ", searchable)
        score = 0
        if normalized_query and normalized_query not in stop_words and normalized_query in normalized_searchable:
            score += 10
        score += sum(2 for term in terms if term and term in normalized_searchable)
        if score:
            scored.append((score, form))
    scored.sort(key=lambda item: item[0], reverse=True)
    has_match = bool(scored)
    if not scored:
        scored = sorted([
            (
                max(SequenceMatcher(None, normalized_query, candidate.casefold()).ratio()
                for candidate in (form["title"], form.get("title_te", ""), form.get("title_hi", ""), *FORM_SYNONYMS.get(form["id"], set()))),
                form,
            )
            for form in FORMS
        ], key=lambda item: item[0], reverse=True)[:3]
    matches = [
        {
            "id": form["id"],
            "title": form["title"],
            "title_te": form.get("title_te", form["title"]),
            "title_hi": form.get("title_hi", form["title"]),
            "purpose": form.get("purpose", "Demonstration form for guided practice."),
            "purpose_te": form.get("purpose_te", "మార్గదర్శక సాధన కోసం నమూనా ఫారం."),
            "purpose_hi": form.get("purpose_hi", "मार्गदर्शन अभ्यास के लिए डेमो फ़ॉर्म।"),
            "demo": True,
        }
        for _, form in scored[:3]
    ]
    return {"query": request.query, "matched": has_match, "results": matches}


def session_snapshot(session_id: str, session: dict) -> dict:
    form = session["form"]
    unanswered = next(
        (field for field in form["fields"] if field["required"] and not session["answers"].get(field["id"], "").strip()),
        None,
    )
    if unanswered is None:
        unanswered = next((field for field in form["fields"] if not session["answers"].get(field["id"], "").strip()), None)
    return {
        "session_id": session_id,
        "form": form,
        "answers": session["answers"],
        "current_field": unanswered,
        "complete": unanswered is None,
    }


@app.post("/api/forms/session")
def create_form_session(request: FormSessionRequest) -> dict:
    form = get_form(request.form_id)
    if form is None:
        raise HTTPException(status_code=404, detail="Form template not found.")
    session_id = str(uuid.uuid4())
    form_sessions[session_id] = {"form": form, "answers": {}}
    return session_snapshot(session_id, form_sessions[session_id])


@app.get("/api/forms/session/{session_id}")
def get_form_session(session_id: str) -> dict:
    session = form_sessions.get(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Form session not found or already deleted.")
    return session_snapshot(session_id, session)


@app.post("/api/forms/session/{session_id}/answer")
def answer_form_session(session_id: str, request: FormAnswerRequest) -> dict:
    session = form_sessions.get(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Form session not found or already deleted.")
    field = next((item for item in session["form"]["fields"] if item["id"] == request.field_id), None)
    if field is None:
        raise HTTPException(status_code=404, detail="Field not found in this form.")
    reject_sensitive_fields({request.field_id: request.value}, {request.field_id: field["label"]})
    session["answers"][request.field_id] = request.value.strip()
    return session_snapshot(session_id, session)


@app.delete("/api/forms/session/{session_id}")
def delete_form_session(session_id: str) -> dict[str, str]:
    if form_sessions.pop(session_id, None) is None:
        raise HTTPException(status_code=404, detail="Form session not found or already deleted.")
    return {"status": "deleted"}


@app.post("/api/forms/upload")
async def upload_form(file: Annotated[UploadFile, File()]) -> dict[str, str]:
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in ALLOWED_TYPES or file.content_type not in (ALLOWED_TYPES[suffix], "application/octet-stream"):
        raise HTTPException(status_code=415, detail="Upload a PDF, JPG, JPEG, or PNG document.")
    contents = await file.read(MAX_UPLOAD_BYTES + 1)
    await file.close()
    if not contents:
        raise HTTPException(status_code=400, detail="The uploaded document is empty.")
    if len(contents) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="The document must be smaller than 10 MB.")
    if suffix == ".pdf" and not contents.startswith(b"%PDF"):
        raise HTTPException(status_code=415, detail="The uploaded file is not a valid PDF.")
    if suffix in (".jpg", ".jpeg") and not contents.startswith(b"\xff\xd8"):
        raise HTTPException(status_code=415, detail="The uploaded file is not a valid JPEG image.")
    if suffix == ".png" and not contents.startswith(b"\x89PNG\r\n\x1a\n"):
        raise HTTPException(status_code=415, detail="The uploaded file is not a valid PNG image.")
    upload_id = str(uuid.uuid4())
    with tempfile.NamedTemporaryFile(prefix="voicebanking-", suffix=suffix, delete=False) as temporary:
        temporary.write(contents)
    temporary_uploads[upload_id] = Path(temporary.name)
    return {"upload_id": upload_id, "filename": Path(file.filename or "document").name}


@app.post("/api/forms/extract")
def extract_form(upload_id: str) -> dict:
    path = temporary_uploads.pop(upload_id, None)
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="Upload not found or already processed. Please upload the document again.")
    try:
        if pytesseract is None:
            raise HTTPException(
                status_code=503,
                detail="Text recognition is not installed on this server. Install pytesseract and Tesseract OCR, then try again.",
            )
        text = ""
        if path.suffix.lower() == ".pdf":
            reader = PdfReader(str(path))
            text = "\n".join(page.extract_text() or "" for page in reader.pages).strip()
            if not text:
                try:
                    pypdfium2 = importlib.import_module("pypdfium2")

                    pdf = pypdfium2.PdfDocument(str(path))
                    text = "\n".join(
                        pytesseract.image_to_string(page.render(scale=2).to_pil())
                        for page in pdf
                    ).strip()
                except ImportError as error:
                    raise HTTPException(
                        status_code=422,
                        detail="This scanned PDF needs the optional PDF rendering package. Try an image or text-based PDF.",
                    ) from error
        else:
            with Image.open(path) as image:
                text = pytesseract.image_to_string(image)
        text = "\n".join(
            line for line in text.splitlines()
            if not re.search(r"\b(pin|otp|cvv|password|passcode|internet banking)\b", line, re.I)
        )
        detected_fields = []
        seen: set[str] = set()
        for line in text.splitlines():
            label = re.sub(r"[\s:._-]+$", "", line).strip()
            if 2 <= len(label) <= 80 and not re.search(r"\b(pin|otp|cvv|password|passcode)\b", label, re.I):
                key = re.sub(r"[^\w]+", "_", label.lower(), flags=re.UNICODE).strip("_")[:60]
                if not key:
                    key = f"detected_field_{len(detected_fields) + 1}"
                if key not in seen:
                    detected_fields.append({"id": key, "label": label})
                    seen.add(key)
        return {"text": text, "detected_fields": detected_fields}
    except HTTPException:
        raise
    except TESSERACT_NOT_FOUND_ERRORS as error:
        raise HTTPException(
            status_code=503,
            detail="Text recognition is not installed on this server. Install Tesseract OCR and try again.",
        ) from error
    except (UnidentifiedImageError, OSError, ValueError) as error:
        raise HTTPException(status_code=422, detail=f"Could not read the document: {error}") from error
    finally:
        path.unlink(missing_ok=True)


def parse_canara_amount_words(value: str) -> Decimal | None:
    text = value.strip().lower().replace(",", "").replace("₹", " ")
    direct_value = re.sub(r"\b(?:rupees?|only)\b", " ", text, flags=re.I).strip()
    if re.fullmatch(r"\d+(?:\.\d{1,2})?", direct_value):
        try:
            return Decimal(direct_value)
        except InvalidOperation:
            return None

    small_numbers = {
        "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
        "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
        "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
        "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
        "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40,
        "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
    }
    tokens = [token for token in re.findall(r"[a-z]+", text) if token not in {"and", "rupee", "rupees", "only"}]
    if not tokens:
        return None
    total = 0
    current = 0
    for token in tokens:
        if token in small_numbers:
            current += small_numbers[token]
        elif token == "hundred":
            current = max(current, 1) * 100
        elif token in {"thousand", "lakh", "lac", "lakhs", "crore", "crores"}:
            multiplier = 1000 if token == "thousand" else 100000 if token in {"lakh", "lac", "lakhs"} else 10000000
            total += max(current, 1) * multiplier
            current = 0
        else:
            return None
    return Decimal(total + current)


@app.post("/api/forms/validate")
def validate_form(request: ValidateRequest) -> dict:
    reject_sensitive_fields(request.fields, request.field_labels)
    form = get_form(request.form_id)
    if form is None:
        return {"valid": True, "missing_fields": [], "invalid_fields": []}
    missing = [
        {"id": field["id"], "label": field["label"]}
        for field in form["fields"]
        if field["required"] and not request.fields.get(field["id"], "").strip()
    ]
    invalid = []
    for field in form["fields"]:
        value = request.fields.get(field["id"], "").strip()
        if value and field["type"] == "email" and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
            invalid.append({"id": field["id"], "label": field["label"], "reason": "Enter a valid email address."})
        if value and field["type"] == "tel" and len(re.sub(r"\D", "", value)) < 7:
            invalid.append({"id": field["id"], "label": field["label"], "reason": "Enter a phone number with at least 7 digits."})
    if request.form_id == "canara-cash-deposit-demo":
        amount = None
        amount_text = request.fields.get("amount_in_figures", "").strip()
        if amount_text:
            try:
                amount = Decimal(re.sub(r"[₹,\s]", "", amount_text))
                if amount <= 0:
                    raise InvalidOperation
            except InvalidOperation:
                invalid.append({"id": "amount_in_figures", "label": "Amount in figures (INR)", "reason": "Enter a positive amount using digits."})

        word_amount = parse_canara_amount_words(request.fields.get("amount_in_words", ""))
        if amount is not None and word_amount is None:
            invalid.append({"id": "amount_in_words", "label": "Rupees in words", "reason": "Enter a recognizable amount in words so it can be checked against the figures."})
        elif amount is not None and amount.quantize(Decimal("0.01")) != word_amount.quantize(Decimal("0.01")):
            invalid.append({"id": "amount_in_words", "label": "Rupees in words", "reason": "Amount in words must match the amount in figures."})

        cash_quantity_ids = [f"cash_notes_{denomination}" for denomination in (500, 200, 100, 50, 20, 10, 5)] + ["cash_coins_count"]
        cash_entered = False
        for field_id in cash_quantity_ids:
            value = request.fields.get(field_id, "").strip()
            if not value:
                continue
            cash_entered = True
            try:
                quantity = Decimal(value)
                if quantity < 0 or quantity != quantity.to_integral_value():
                    raise InvalidOperation
            except InvalidOperation:
                field = next(item for item in form["fields"] if item["id"] == field_id)
                invalid.append({"id": field_id, "label": field["label"], "reason": "Enter a whole number of notes or coins, or leave it blank."})
        coin_amount_value = request.fields.get("cash_coins_amount", "").strip()
        if coin_amount_value:
            cash_entered = True
            try:
                if Decimal(coin_amount_value) < 0:
                    raise InvalidOperation
            except InvalidOperation:
                invalid.append({"id": "cash_coins_amount", "label": "Total value of coins (INR)", "reason": "Enter a non-negative coin value using digits."})

        cheque_entered = False
        cheque_total = Decimal("0")
        for cheque_number in (1, 2, 3):
            row_ids = [f"cheque_{cheque_number}_{suffix}" for suffix in ("number", "date", "bank_branch", "amount")]
            row_values = [request.fields.get(field_id, "").strip() for field_id in row_ids]
            if not any(row_values):
                continue
            cheque_entered = True
            for field_id, value in zip(row_ids, row_values):
                if not value:
                    field = next(item for item in form["fields"] if item["id"] == field_id)
                    missing.append({"id": field_id, "label": field["label"]})
            cheque_amount = row_values[-1]
            if cheque_amount:
                try:
                    cheque_total += Decimal(re.sub(r"[₹,\s]", "", cheque_amount))
                except InvalidOperation:
                    invalid.append({"id": row_ids[-1], "label": "Cheque amount", "reason": "Enter the cheque amount using digits."})

        if amount is not None and (cash_entered or cheque_entered):
            expected_total = Decimal(str(canara_cash_total(request.fields))) + cheque_total
            if amount.quantize(Decimal("0.01")) != expected_total.quantize(Decimal("0.01")):
                invalid.append({"id": "amount_in_figures", "label": "Amount in figures (INR)", "reason": "The amount must equal the entered cash denomination total plus cheque amounts."})
    return {"valid": not missing and not invalid, "missing_fields": missing, "invalid_fields": invalid}


SBI_NRI_SOURCE_PDF = Path(__file__).with_name("assets") / "sbi_nri_account_opening_original.pdf"
SBI_NRI_PRINT_POSITIONS: dict[str, tuple[int, float, float, float]] = {}
CANARA_PAYIN_SOURCE_PDF = Path(__file__).with_name("assets") / "canara_cash_deposit_payin_slip_original.pdf"
CANARA_PAYIN_PRINT_POSITIONS: dict[str, list[tuple[int, float, float, float]]] = {
    "branch_name": [(0, 100, 69, 145), (0, 610, 61, 135)],
    "deposit_date": [(0, 160, 83, 90), (0, 691, 50, 98)],
    "account_number_or_credit_card_number": [(0, 62, 128, 188), (0, 576, 99, 153)],
    "depositor_name": [(0, 120, 143, 155), (0, 508, 121, 274)],
    "depositor_phone": [(0, 110, 160, 164), (0, 540, 139, 244)],
    "depositor_email": [(0, 110, 177, 163), (0, 540, 157, 244)],
    "amount_in_words": [(0, 102, 205, 145), (0, 535, 166, 151)],
    "amount_in_figures": [(0, 174, 182, 61), (0, 680, 170, 106)],
    "cash_notes_500": [(0, 329, 115, 37)], "cash_amount_500": [(0, 379, 115, 49)],
    "cash_notes_200": [(0, 329, 126, 37)], "cash_amount_200": [(0, 379, 126, 49)],
    "cash_notes_100": [(0, 329, 137, 37)], "cash_amount_100": [(0, 379, 137, 49)],
    "cash_notes_50": [(0, 329, 148, 37)], "cash_amount_50": [(0, 379, 148, 49)],
    "cash_notes_20": [(0, 329, 159, 37)], "cash_amount_20": [(0, 379, 159, 49)],
    "cash_notes_10": [(0, 329, 170, 37)], "cash_amount_10": [(0, 379, 170, 49)],
    "cash_notes_5": [(0, 329, 181, 37)], "cash_amount_5": [(0, 379, 181, 49)],
    "cash_coins_count": [(0, 329, 192, 37)], "cash_coins_amount": [(0, 379, 192, 49)],
    "cash_table_total": [(0, 379, 210, 49)],
    "cheque_table_total": [(0, 212, 285, 35), (0, 726, 250, 61)],
    "cheque_1_number": [(0, 62, 241, 38), (0, 439, 211, 48)],
    "cheque_1_date": [(0, 101, 241, 37), (0, 488, 211, 47)],
    "cheque_1_bank_branch": [(0, 138, 241, 67), (0, 536, 211, 157)],
    "cheque_1_amount": [(0, 211, 241, 36), (0, 726, 211, 61)],
    "cheque_2_number": [(0, 62, 254, 38), (0, 439, 224, 48)],
    "cheque_2_date": [(0, 101, 254, 37), (0, 488, 224, 47)],
    "cheque_2_bank_branch": [(0, 138, 254, 67), (0, 536, 224, 157)],
    "cheque_2_amount": [(0, 211, 254, 36), (0, 726, 224, 61)],
    "cheque_3_number": [(0, 62, 267, 38), (0, 439, 237, 48)],
    "cheque_3_date": [(0, 101, 267, 37), (0, 488, 237, 47)],
    "cheque_3_bank_branch": [(0, 138, 267, 67), (0, 536, 237, 157)],
    "cheque_3_amount": [(0, 211, 267, 36), (0, 726, 237, 61)],
    "remitter_name": [(1, 160, 114, 337)],
    "remitter_phone": [(1, 168, 163, 330)],
    "remitter_email": [(1, 160, 210, 350)],
}


def canara_cash_total(answers: dict[str, str]) -> float:
    total = 0.0
    for denomination in (500, 200, 100, 50, 20, 10, 5):
        try:
            quantity = max(0, int(float(answers.get(f"cash_notes_{denomination}", "0") or 0)))
            total += denomination * quantity
        except (TypeError, ValueError):
            continue
    try:
        total += float(answers.get("cash_coins_amount", "0") or 0)
    except ValueError:
        pass
    return total


def add_nri_applicant_positions(number: int, page_index: int, y_offset: float = 0) -> None:
    prefix = f"applicant{number}_"
    positions = {
        "customer_type": (90, 92, 230), "residency_status": (120, 106, 340),
        "full_name": (135, 126, 360), "guardian_name": (165, 147, 350),
        "date_of_birth": (108, 164, 100), "gender": (245, 164, 60),
        "nationality": (405, 173, 150), "mothers_maiden_name": (110, 190, 250),
        "marital_status": (360, 190, 190), "pan_number": (90, 210, 260),
        "overseas_address": (65, 228, 480), "overseas_city": (80, 258, 155),
        "overseas_postal_code": (310, 258, 110), "overseas_country": (450, 258, 100),
        "overseas_telephone": (100, 275, 125), "overseas_mobile": (285, 275, 125),
        "overseas_fax": (465, 275, 100), "indian_address": (65, 310, 480),
        "indian_city": (80, 344, 155), "indian_pin": (310, 344, 110),
        "indian_telephone": (430, 344, 135), "indian_mobile": (100, 367, 150),
        "indian_fax": (345, 367, 160), "email": (70, 391, 475),
        "passport_number": (90, 438, 110), "passport_issue_date": (205, 438, 80),
        "passport_place_of_issue": (285, 438, 120), "passport_nationality": (410, 438, 75),
        "passport_valid_until": (490, 438, 70), "visa_number": (95, 478, 120),
        "visa_issue_date": (225, 478, 90), "visa_place_of_issue": (325, 478, 175),
        "visa_valid_until": (505, 478, 60), "identity_documents": (105, 515, 325),
        "overseas_address_documents": (350, 515, 195), "additional_branch_documents": (470, 515, 100),
        "document_attestation": (90, 585, 430), "income_usd": (145, 610, 120),
        "income_frequency": (300, 610, 115), "assets_usd": (450, 610, 105),
        "religion": (145, 627, 130), "category": (420, 627, 130),
        "qualification": (140, 645, 230), "designation_profession": (420, 645, 135),
        "occupation_type": (150, 663, 400), "marketing_preferences": (90, 704, 420),
        "marketing_date": (80, 723, 95), "place": (170, 723, 140),
    }
    for suffix, (x, y, width) in positions.items():
        SBI_NRI_PRINT_POSITIONS[prefix + suffix] = (page_index, x, y + y_offset, width)


add_nri_applicant_positions(1, 2)
add_nri_applicant_positions(2, 3, -10)
SBI_NRI_PRINT_POSITIONS.update({
    "requested_branch": (2, 175, 67, 360),
    "nominee_branch": (1, 35, 388, 510), "nominee_deposit_type": (1, 60, 432, 330),
    "nominee_deposit_account_number": (1, 405, 432, 145), "nominee_name": (1, 40, 475, 500),
    "nominee_relationship": (1, 40, 497, 270), "nominee_age": (1, 300, 497, 70),
    "nominee_date_of_birth": (1, 420, 497, 140), "nominee_address": (1, 40, 521, 500),
    "nominee_city": (1, 35, 544, 155), "nominee_pin": (1, 205, 544, 120),
    "nominee_state": (1, 350, 544, 105), "nominee_country": (1, 40, 563, 150),
    "nominee_minor_guardian": (1, 155, 583, 290), "nominee_minor_guardian_age": (1, 460, 583, 75),
    "nominee_minor_residing_at": (1, 65, 600, 480), "nominee_date": (1, 55, 621, 100),
    "nominee_place": (1, 55, 640, 110),
    "account_nre_deposit_type": (4, 210, 160, 220), "account_nre_amount": (4, 460, 160, 70),
    "account_nre_period": (4, 525, 160, 60), "account_nro_deposit_type": (4, 210, 184, 220),
    "account_nro_amount": (4, 460, 184, 70), "account_nro_period": (4, 525, 184, 60),
    "account_fcnr_deposit_type": (4, 210, 208, 220), "account_fcnr_currency": (4, 365, 208, 80),
    "account_fcnr_amount": (4, 460, 208, 70), "account_fcnr_period": (4, 525, 208, 60),
    "applicant1_card_type": (4, 115, 350, 155), "applicant1_card_name": (4, 310, 350, 230),
    "applicant2_card_type": (4, 115, 370, 155), "applicant2_card_name": (4, 310, 370, 230),
    "linked_account_one": (4, 55, 393, 505), "linked_account_two": (4, 55, 415, 505),
    "linked_account_three": (4, 55, 437, 505), "internet_banking_viewing": (4, 205, 464, 150),
    "internet_banking_transaction": (4, 405, 464, 145), "sms_alerts": (4, 285, 485, 180),
    "email_alerts": (4, 95, 505, 120), "cheque_book": (4, 315, 505, 105),
    "tele_banking_kit": (4, 425, 505, 125), "mode_of_operation": (4, 100, 550, 450),
    "existing_sbi_nre_nro_type": (5, 90, 154, 80), "existing_sbi_account_number": (5, 270, 154, 200),
    "remittance_mode": (5, 80, 178, 240), "remittance_amount": (5, 105, 199, 180),
    "remittance_currency": (5, 355, 199, 100), "remittance_date": (5, 460, 199, 95),
    "remitting_bank": (5, 175, 220, 380), "tdr_interest_payment_instruction": (5, 45, 275, 500),
    "tdr_renewal_instruction": (5, 45, 340, 500),
})


@app.get("/api/forms/account-opening-demo/preview-layout")
def get_sbi_nri_preview_layout() -> dict[str, dict[str, float | int]]:
    layout = {
        field_id: {"page": page + 1, "x": x, "top": top, "width": width}
        for field_id, (page, x, top, width) in SBI_NRI_PRINT_POSITIONS.items()
    }
    preview_only_positions = {
        "applicant1_senior_citizen": (2, 360, 105, 105), "applicant1_minor": (2, 450, 105, 95),
        "applicant1_title": (2, 108, 126, 70), "applicant1_guardian_title": (2, 115, 147, 70),
        "applicant1_communication_address": (2, 125, 322, 240),
        "account_types_requested": (4, 42, 154, 190),
        "applicant2_senior_citizen": (3, 360, 95, 105), "applicant2_minor": (3, 450, 95, 95),
        "applicant2_title": (3, 108, 116, 70), "applicant2_guardian_title": (3, 115, 137, 70),
        "applicant2_communication_address": (3, 125, 312, 240),
        "nomination_choice": (1, 40, 360, 500),
        "nominee_witness_one_name": (1, 45, 678, 235), "nominee_witness_one_address": (1, 300, 678, 240),
        "nominee_witness_two_name": (1, 45, 712, 235), "nominee_witness_two_address": (1, 300, 712, 240),
        "account_nre_currency": (4, 365, 160, 85), "account_nro_currency": (4, 365, 184, 85),
        "atm_debit_card": (4, 405, 324, 120), "declarations_acknowledged": (5, 35, 650, 520),
    }
    for field_id, (page, x, top, width) in preview_only_positions.items():
        layout.setdefault(field_id, {"page": page + 1, "x": x, "top": top, "width": width})
    return layout


@app.get("/api/forms/account-opening-demo/preview/{page_number}")
def get_sbi_nri_preview_page(page_number: int) -> Response:
    if page_number < 1 or page_number > 6:
        raise HTTPException(status_code=404, detail="This form has six preview pages.")
    if not SBI_NRI_SOURCE_PDF.is_file():
        raise HTTPException(status_code=503, detail="The supplied SBI NRI source PDF is missing from the server assets.")
    try:
        pypdfium2 = importlib.import_module("pypdfium2")
    except ImportError as error:
        raise HTTPException(status_code=503, detail="PDF preview rendering is unavailable on this server.") from error
    pdf = pypdfium2.PdfDocument(str(SBI_NRI_SOURCE_PDF))
    page = pdf[page_number - 1]
    bitmap = page.render(scale=1.4)
    image = bitmap.to_pil()
    preview = BytesIO()
    image.save(preview, format="PNG", optimize=True)
    image.close()
    bitmap.close()
    pdf.close()
    return Response(content=preview.getvalue(), media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/forms/canara-cash-deposit-demo/preview-layout")
def get_canara_payin_preview_layout() -> dict[str, list[dict[str, float | int]]]:
    return {
        field_id: [
            {"page": page + 1, "x": x, "top": top, "width": width}
            for page, x, top, width in positions
        ]
        for field_id, positions in CANARA_PAYIN_PRINT_POSITIONS.items()
    }


@app.get("/api/forms/canara-cash-deposit-demo/preview/{page_number}")
def get_canara_payin_preview_page(page_number: int) -> Response:
    if page_number < 1 or page_number > 2:
        raise HTTPException(status_code=404, detail="This Canara deposit slip has two preview pages.")
    if not CANARA_PAYIN_SOURCE_PDF.is_file():
        raise HTTPException(status_code=503, detail="The supplied Canara Bank source PDF is missing from the server assets.")
    try:
        pypdfium2 = importlib.import_module("pypdfium2")
    except ImportError as error:
        raise HTTPException(status_code=503, detail="PDF preview rendering is unavailable on this server.") from error
    pdf = pypdfium2.PdfDocument(str(CANARA_PAYIN_SOURCE_PDF))
    page = pdf[page_number - 1]
    bitmap = page.render(scale=1.4)
    image = bitmap.to_pil()
    preview = BytesIO()
    image.save(preview, format="PNG", optimize=True)
    image.close()
    bitmap.close()
    pdf.close()
    return Response(content=preview.getvalue(), media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})


def sbi_nri_pdf_overlay(
    page_index: int,
    page_size: tuple[float, float],
    crop_box: tuple[float, float, float, float],
    answers: dict[str, str],
) -> BytesIO:
    page_width, page_height = page_size
    crop_left, _, _, crop_top = crop_box
    stream = BytesIO()
    pdf_canvas = canvas.Canvas(stream, pagesize=page_size)
    pdf_canvas.saveState()
    if hasattr(pdf_canvas, "setFillAlpha"):
        pdf_canvas.setFillAlpha(0.18)
    pdf_canvas.setFillColor(colors.HexColor("#B33A3A"))
    pdf_canvas.setFont("Helvetica-Bold", 23)
    pdf_canvas.translate(page_width / 2, page_height / 2)
    pdf_canvas.rotate(38)
    pdf_canvas.drawCentredString(0, 0, "DEMO / SAMPLE - NOT SUBMITTED TO SBI")
    pdf_canvas.restoreState()

    for field_id, position in SBI_NRI_PRINT_POSITIONS.items():
        mapped_page, x, top, width = position
        value = str(answers.get(field_id, "")).strip()
        if mapped_page != page_index or not value:
            continue
        pdf_canvas.setFillColor(colors.HexColor("#142B3B"))
        font_size = 7.2
        while font_size > 5.0 and pdfmetrics.stringWidth(value, VOICE_FONT, font_size) > width:
            font_size -= 0.2
        pdf_canvas.setFont(VOICE_FONT, font_size)
        baseline = crop_top - top
        x += crop_left
        if field_id.endswith("_address") or field_id in {"remitting_bank", "tdr_interest_payment_instruction", "tdr_renewal_instruction"}:
            words = value.split()
            lines: list[str] = []
            current = ""
            for word in words:
                candidate = f"{current} {word}".strip()
                if current and pdfmetrics.stringWidth(candidate, VOICE_FONT, font_size) > width:
                    lines.append(current)
                    current = word
                else:
                    current = candidate
            if current:
                lines.append(current)
            for line_index, line in enumerate(lines[:2]):
                pdf_canvas.drawString(x, baseline - line_index * (font_size + 1), line)
        else:
            pdf_canvas.drawString(x, baseline, value)

    if page_index == 4:
        selected_accounts = answers.get("account_types_requested", "").upper()
        for account_name, y in (("NRE", 153), ("NRO", 177), ("FCNR", 201)):
            if account_name in selected_accounts:
                pdf_canvas.setFont("Helvetica-Bold", 9)
                pdf_canvas.drawString(crop_left + 61, crop_top - y, "X")
    pdf_canvas.save()
    stream.seek(0)
    return stream


def sbi_nri_supplement(form: dict, answers: dict[str, str]) -> BytesIO:
    buffer = BytesIO()
    styles = getSampleStyleSheet()
    styles["Normal"].fontName = VOICE_FONT
    styles["Normal"].fontSize = 8
    styles["Normal"].leading = 10
    styles["Title"].fontName = VOICE_FONT
    styles["Heading2"].fontName = VOICE_FONT
    styles["Heading3"].fontName = VOICE_FONT
    document = SimpleDocTemplate(buffer, pagesize=A4, rightMargin=42, leftMargin=42, topMargin=48, bottomMargin=45)
    story = [
        Paragraph("SBI NRI Account Opening Form - Completed Information Schedule", styles["Title"]),
        Paragraph("DEMO / SAMPLE - NOT SUBMITTED TO SBI", styles["Heading2"]),
        Paragraph("This continuation schedule accompanies the six-page supplied source form. Answers are retained here even when an original printed box is too small for the full value.", styles["Normal"]),
        Spacer(1, 10),
    ]
    grouped: dict[str, list[list[Paragraph]]] = {}
    value_style = styles["Normal"]
    for field in form["fields"]:
        group = field.get("group", "Applicant details")
        answer = str(answers.get(field["id"], "")).strip() or "Not provided"
        answer_markup = escape(answer).replace("\n", "<br/>")
        grouped.setdefault(group, []).append([
            Paragraph(escape(field["label"]), value_style),
            Paragraph(answer_markup, value_style),
        ])
    for group, rows in grouped.items():
        story.append(Paragraph(escape(group), styles["Heading3"]))
        table = LongTable([[Paragraph("Source form field", value_style), Paragraph("Entered value", value_style)], *rows], colWidths=[220, 290], repeatRows=1)
        table.setStyle(TableStyle([
            ("FONTNAME", (0, 0), (-1, -1), VOICE_FONT), ("FONTSIZE", (0, 0), (-1, -1), 8),
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1B4332")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#C9D2CC")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 6),
            ("RIGHTPADDING", (0, 0), (-1, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        story.extend([table, Spacer(1, 7)])
    story.append(Paragraph("Bank or branch staff only - leave the pre-labelled office-use sections on the original pages blank. These include CIF/account creation, branch stamps, verification, dispatch, card and authorised-signatory entries.", styles["Normal"]))
    story.append(Spacer(1, 6))
    story.append(Paragraph(escape(form["physical_completion_note"]), styles["Normal"]))

    def add_demo_footer(pdf_canvas: canvas.Canvas, _: SimpleDocTemplate) -> None:
        pdf_canvas.saveState()
        pdf_canvas.setFillColor(colors.HexColor("#9B2226"))
        pdf_canvas.setFont("Helvetica-Bold", 8)
        pdf_canvas.drawCentredString(A4[0] / 2, 22, "DEMO / SAMPLE - NOT SUBMITTED TO SBI")
        pdf_canvas.restoreState()

    document.build(story, onFirstPage=add_demo_footer, onLaterPages=add_demo_footer)
    buffer.seek(0)
    return buffer


def generate_sbi_nri_demo_pdf(request: PdfRequest, form: dict) -> Response:
    if not SBI_NRI_SOURCE_PDF.is_file():
        raise HTTPException(status_code=503, detail="The supplied SBI NRI source PDF is missing from the server assets.")
    source = PdfReader(str(SBI_NRI_SOURCE_PDF))
    if len(source.pages) != 6:
        raise HTTPException(status_code=503, detail="The SBI NRI source document must contain all six pages.")
    writer = PdfWriter()
    for page_index, page in enumerate(source.pages):
        page_size = (float(page.mediabox.width), float(page.mediabox.height))
        crop_box = tuple(float(value) for value in page.cropbox)
        overlay = PdfReader(sbi_nri_pdf_overlay(page_index, page_size, crop_box, request.fields)).pages[0]
        page.merge_page(overlay)
        writer.add_page(page)
    supplement = PdfReader(sbi_nri_supplement(form, request.fields))
    for page in supplement.pages:
        writer.add_page(page)
    output = BytesIO()
    writer.add_metadata({"/Title": "SBI NRI Account Opening Form - DEMO", "/Subject": "Not submitted to SBI or any bank"})
    writer.write(output)
    output.seek(0)
    return Response(content=output.getvalue(), media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="sbi-nri-account-opening-demo.pdf"'})


def canara_payin_pdf_overlay(page_index: int, page_size: tuple[float, float], crop_box: tuple[float, float, float, float], answers: dict[str, str]) -> BytesIO:
    page_width, page_height = page_size
    crop_left, _, _, crop_top = crop_box
    stream = BytesIO()
    pdf_canvas = canvas.Canvas(stream, pagesize=page_size)
    pdf_canvas.saveState()
    if hasattr(pdf_canvas, "setFillAlpha"):
        pdf_canvas.setFillAlpha(0.08)
    pdf_canvas.setFillColor(colors.HexColor("#9B2226"))
    pdf_canvas.setFont("Helvetica-Bold", 12)
    pdf_canvas.translate(page_width / 2, page_height / 2)
    pdf_canvas.rotate(18)
    pdf_canvas.drawCentredString(0, 0, "DEMO / SAMPLE - NOT SUBMITTED TO CANARA BANK")
    pdf_canvas.restoreState()

    values = dict(answers)
    for denomination in (500, 200, 100, 50, 20, 10, 5):
        try:
            quantity = int(float(values.get(f"cash_notes_{denomination}", "0") or 0))
        except (ValueError, TypeError):
            quantity = 0
        if quantity > 0:
            values[f"cash_amount_{denomination}"] = str(quantity * denomination)
    values["cash_table_total"] = f"{canara_cash_total(answers):.2f}".rstrip("0").rstrip(".")
    cheque_total = sum(
        float(answers.get(f"cheque_{row}_amount", "0") or 0)
        for row in (1, 2, 3)
        if re.fullmatch(r"\s*\d+(?:\.\d{1,2})?\s*", answers.get(f"cheque_{row}_amount", ""))
    )
    values["cheque_table_total"] = f"{cheque_total:.2f}".rstrip("0").rstrip(".") if cheque_total else ""

    for field_id, positions in CANARA_PAYIN_PRINT_POSITIONS.items():
        value = str(values.get(field_id, "")).strip()
        if not value:
            continue
        if field_id.endswith("_date") or field_id == "deposit_date":
            try:
                value = datetime.strptime(value, "%Y-%m-%d").strftime("%d/%m/%Y")
            except ValueError:
                pass
        for mapped_page, x, top, width in positions:
            if mapped_page != page_index:
                continue
            display_value = value.replace("\n", " ")
            font_size = 7.0
            while font_size > 4.8 and pdfmetrics.stringWidth(display_value, "Helvetica", font_size) > width:
                font_size -= 0.2
            pdf_canvas.setFillColor(colors.HexColor("#17231D"))
            pdf_canvas.setFont("Helvetica", font_size)
            pdf_canvas.drawString(crop_left + x, crop_top - top, display_value)

    pdf_canvas.save()
    stream.seek(0)
    return stream


def canara_payin_supplement(form: dict, answers: dict[str, str]) -> BytesIO:
    buffer = BytesIO()
    styles = getSampleStyleSheet()
    styles["Normal"].fontName = "Helvetica"
    styles["Normal"].fontSize = 8
    styles["Normal"].leading = 10
    document = SimpleDocTemplate(buffer, pagesize=A4, rightMargin=42, leftMargin=42, topMargin=48, bottomMargin=45)
    story = [
        Paragraph("Canara Bank Cash Deposit / Pay-in Slip - Completed Information", styles["Title"]),
        Paragraph("DEMO / SAMPLE - NOT SUBMITTED TO CANARA BANK", styles["Heading2"]),
        Paragraph("This schedule preserves entered values that may not fit in the original slip's printed boxes. It is attached to the unchanged two-page source form.", styles["Normal"]),
        Spacer(1, 10),
    ]
    grouped: dict[str, list[list[Paragraph]]] = {}
    for field in form["fields"]:
        group = field.get("group", "Deposit details")
        answer = str(answers.get(field["id"], "")).strip() or "Not provided"
        grouped.setdefault(group, []).append([Paragraph(escape(field["label"]), styles["Normal"]), Paragraph(escape(answer).replace("\n", "<br/>"), styles["Normal"])])
    for group, rows in grouped.items():
        story.append(Paragraph(escape(group), styles["Heading3"]))
        table = LongTable([["Source field", "Entered value"], *rows], colWidths=[220, 290], repeatRows=1)
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1B4332")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#C9D2CC")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"), ("FONTSIZE", (0, 0), (-1, -1), 8),
            ("LEFTPADDING", (0, 0), (-1, -1), 6), ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        story.extend([table, Spacer(1, 7)])
    cash_total = canara_cash_total(answers)
    cheque_total = sum(float(answers.get(f"cheque_{row}_amount", "0") or 0) for row in (1, 2, 3) if re.fullmatch(r"\s*\d+(?:\.\d{1,2})?\s*", answers.get(f"cheque_{row}_amount", "")))
    story.append(Paragraph(f"Calculated cash denomination total: INR {cash_total:,.2f} &nbsp; | &nbsp; Calculated cheque total: INR {cheque_total:,.2f}", styles["Normal"]))
    story.append(Spacer(1, 8))
    story.append(Paragraph("Bank staff only: leave Transaction ID and Officer / Cashier / CSA details blank for bank staff. The depositor signature must be handwritten on the printed slip.", styles["Normal"]))
    story.append(Spacer(1, 6))
    story.append(Paragraph("This is a demonstration copy only. It has not been sent to Canara Bank and no deposit has been made.", styles["Normal"]))

    def add_demo_footer(pdf_canvas: canvas.Canvas, _: SimpleDocTemplate) -> None:
        pdf_canvas.saveState()
        pdf_canvas.setFillColor(colors.HexColor("#9B2226"))
        pdf_canvas.setFont("Helvetica-Bold", 8)
        pdf_canvas.drawCentredString(A4[0] / 2, 22, "DEMO / SAMPLE - NOT SUBMITTED TO CANARA BANK")
        pdf_canvas.restoreState()

    document.build(story, onFirstPage=add_demo_footer, onLaterPages=add_demo_footer)
    buffer.seek(0)
    return buffer


def generate_canara_payin_demo_pdf(request: PdfRequest, form: dict) -> Response:
    if not CANARA_PAYIN_SOURCE_PDF.is_file():
        raise HTTPException(status_code=503, detail="The supplied Canara Bank source PDF is missing from the server assets.")
    source = PdfReader(str(CANARA_PAYIN_SOURCE_PDF))
    if len(source.pages) != 2:
        raise HTTPException(status_code=503, detail="The Canara Bank source slip must contain both pages.")
    writer = PdfWriter()
    for page_index, page in enumerate(source.pages):
        page_size = (float(page.mediabox.width), float(page.mediabox.height))
        crop_box = tuple(float(value) for value in page.cropbox)
        overlay = PdfReader(canara_payin_pdf_overlay(page_index, page_size, crop_box, request.fields)).pages[0]
        page.merge_page(overlay)
        writer.add_page(page)
    supplement = PdfReader(canara_payin_supplement(form, request.fields))
    for page in supplement.pages:
        writer.add_page(page)
    output = BytesIO()
    writer.add_metadata({"/Title": "Canara Bank Cash Deposit / Pay-in Slip - DEMO", "/Subject": "Not submitted to Canara Bank; no deposit completed"})
    writer.write(output)
    output.seek(0)
    return Response(content=output.getvalue(), media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="canara-cash-deposit-demo.pdf"'})


@app.post("/api/forms/pdf")
def generate_pdf(request: PdfRequest) -> Response:
    if not request.confirmed:
        raise HTTPException(status_code=400, detail="Review and confirm your answers before creating a PDF.")
    reject_sensitive_fields(request.fields, request.field_labels)
    form = get_form(request.form_id)
    labels = {field["id"]: field["label"] for field in form["fields"]} if form else {}
    labels.update(request.field_labels)
    title = request.title or (form["title"] if form else "Paper Form")
    if form:
        validation = validate_form(ValidateRequest(
            form_id=request.form_id,
            fields=request.fields,
            field_labels=request.field_labels,
        ))
        if not validation["valid"]:
            raise HTTPException(status_code=422, detail={"message": "Complete the required fields before creating a PDF.", **validation})
        if request.form_id == "account-opening-demo":
            return generate_sbi_nri_demo_pdf(request, form)
        if request.form_id == "canara-cash-deposit-demo":
            return generate_canara_payin_demo_pdf(request, form)
    elif not request.fields:
        raise HTTPException(status_code=422, detail="Add at least one field before creating a PDF.")
    buffer = io.BytesIO()
    styles = getSampleStyleSheet()
    if TELUGU_FONT:
        for style_name in ("Normal", "Title", "Heading2"):
            styles[style_name].fontName = "VoiceBankingTelugu"
    document = SimpleDocTemplate(buffer, pagesize=A4, rightMargin=48, leftMargin=48, topMargin=55, bottomMargin=48)
    story = [
        Paragraph("DEMO / DRAFT — NOT SUBMITTED TO A BANK", styles["Heading2"]),
        Spacer(1, 10),
        Paragraph(title, styles["Title"]),
        Paragraph(f"Date of preparation: {date.today().strftime('%d %B %Y')}", styles["Normal"]),
        Spacer(1, 24),
    ]
    rows = [["Field", "Completed value"]]
    rows.extend([[labels.get(key, key.replace("_", " ").title()), value or "—"] for key, value in request.fields.items()])
    table = Table(rows, colWidths=[180, 300], repeatRows=1)
    table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), "VoiceBankingTelugu" if TELUGU_FONT else "Helvetica"),
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1B4332")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#D7DDD8")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#FAF8F2")]),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 9),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
    ]))
    story.extend([table, Spacer(1, 20), Paragraph("Please review this draft carefully. It has not been sent to or submitted to any bank.", styles["Normal"])])

    def add_watermark(pdf_canvas: canvas.Canvas, _: SimpleDocTemplate) -> None:
        pdf_canvas.saveState()
        pdf_canvas.setFillColor(colors.HexColor("#E8ECE8"))
        pdf_canvas.setFont("Helvetica-Bold", 34)
        pdf_canvas.translate(A4[0] / 2, A4[1] / 2)
        pdf_canvas.rotate(35)
        pdf_canvas.drawCentredString(0, 0, "DEMO / DRAFT")
        pdf_canvas.restoreState()

    document.build(story, onFirstPage=add_watermark, onLaterPages=add_watermark)
    buffer.seek(0)
    return StreamingResponse(
        buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="voicebanking-draft.pdf"'},
    )
