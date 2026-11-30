# VoiceBanking

VoiceBanking is a voice-first banking form assistant for English, Telugu, and Hindi speakers. It provides demo form templates and a paper-form workflow with OCR, guided answers, review, and draft PDF export. Telugu and Hindi answers are converted to English form values through the backend translation integration; names and sensitive identifiers are shown for confirmation before use. It does not connect to banks or submit forms.

## Run locally

In one terminal, start the FastAPI backend:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
uvicorn main:app --reload
```

In another terminal, start the Vite frontend:

```powershell
cd frontend
npm install
npm run dev
```

The frontend uses `http://127.0.0.1:8000` by default. Set `VITE_API_URL` before starting Vite to use a different backend URL.

## Telugu and Hindi voice setup

Install backend requirements so the Azure Speech SDK is available (`python -m pip install -r backend/requirements.txt`). Create an Azure Speech resource and set `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` in the **FastAPI process environment** before starting/restarting the backend. The frontend never receives these credentials. In Voice Mode, Telugu and Hindi speech output always uses Azure neural voices: `te-IN-ShrutiNeural` / `te-IN-MohanNeural` and `hi-IN-AnanyaNeural` / `hi-IN-AaravNeural`. Open **Voice diagnostics** to select a female or male voice and preview it. The preference lasts for the current application session. English keeps the existing browser voice behavior and uses Azure only when no matching browser voice is available.

The synthesis endpoint returns MP3 audio, applies a gentle speaking rate with short sentence pauses, and supports stopping in-progress synthesis when Voice Mode is interrupted. Only fixed voice-preview clips are cached; form questions, answers, and summaries are not cached. Verify the selected voice names are enabled for the Speech resource's region. To translate Telugu/Hindi answers into English form values and transliterate names, set `AZURE_TRANSLATOR_KEY` and `AZURE_TRANSLATOR_REGION` in the backend environment. Optionally set `AZURE_TRANSLATOR_ENDPOINT` when using a custom Translator resource endpoint. Never put provider credentials in frontend environment variables.

When translation credentials are available, missing Telugu/Hindi labels and instructions (including labels from uploaded paper forms) are translated for guidance; curated translations in the SBI template remain preferred. When credentials are unavailable, native Telugu/Hindi answers that need translation are not saved as English form values, and the UI reports the missing service instead of silently treating the answer as English. Local number normalization and yes/no mapping can still run without the translation provider.

## OCR setup

Image OCR and scanned-PDF OCR require the Tesseract OCR executable in the backend server's `PATH` (`tesseract --version` should work). The Python package `pytesseract` does not install that executable. Text-based PDFs can be read without Tesseract. Scanned PDF rendering uses `pypdfium2`.

Uploaded files are limited to 10 MB, held in temporary storage, and deleted after extraction. Form templates are initialized in SQLite; user answers are not written to the database.

## Safety and output

Never enter an ATM PIN, OTP, CVV, password, or internet banking credential. PDFs are marked **DEMO / DRAFT** and are not submitted to any bank. Review and explicitly confirm answers before creating a PDF.
