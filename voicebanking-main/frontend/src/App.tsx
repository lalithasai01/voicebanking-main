import { useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import LanguageSelector from "./components/LanguageSelector";
import SbiNriPreview from "./components/SbiNriPreview";
import CanaraPayInPreview from "./components/CanaraPayInPreview";
import OnlineTemplates from "./pages/OnlineTemplates";
import { api, API_URL } from "./services/api";
import { recordSpeechWav } from "./services/recordSpeechWav";
import type { Field, FormTemplate, Language } from "./types/forms";
type RecognitionResult = {
  resultIndex: number;
  results: ArrayLike<{ length: number; [index: number]: { transcript: string; confidence?: number }; isFinal?: boolean }>;
};
type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionResult) => void) | null;
  onerror: ((event: { error: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type RecognitionConstructor = {
  new (): RecognitionLike;
  available?: (options: { langs: string[]; processLocally?: boolean }) => Promise<"available" | "unavailable" | "downloadable" | "downloading">;
};
type BackendSpeechInfo = {
  backend_speech_provider: string | null;
  backend_speech_configured: boolean;
  backend_recognition_locales: string[];
  backend_speech_output_locales: string[];
  backend_translation_provider?: string | null;
  backend_translation_configured?: boolean;
  backend_translation_locales?: string[];
};
type PendingAnswerConfirmation = {
  fieldId: string;
  fieldStep: number;
  resumeStep: number;
  sourceText: string;
  englishValue: string;
  reason: string;
  awaitingCorrection: boolean;
  advanceAfterConfirm: boolean;
};
type FormSuggestion = { id: string; title: string; title_te: string; title_hi?: string; purpose: string; purpose_te: string; purpose_hi?: string; demo: boolean };

declare global {
  interface Window {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  }
}

const COPY = {
  en: {
    home: "Home", paper: "Paper Form", online: "Online Form", how: "How It Works", help: "Help",
    headline: "Banking Forms Made Simple, Just by Speaking.",
    intro: "Complete banking forms easily with voice guidance, simple explanations, and step-by-step assistance.",
    startPaper: "Start Paper Form", startOnline: "Start Online Form", services: "Choose the help you need",
    paperTitle: "Paper Form Assistance", paperText: "Upload a form photo or PDF. We’ll find possible fields so you can fill and review them.",
    onlineTitle: "Online Form Assistance", onlineText: "Choose a clearly marked sample template and complete it at your own pace.",
    voiceTitle: "Voice-led guidance", voiceText: "Listen to each question, speak your answer, then review the recognized words before saving.",
    languageTitle: "English, Telugu & Hindi", languageText: "Choose English, Telugu, or Hindi for spoken prompts and field explanations.",
    fiveSteps: "Five simple steps", chooseForm: "Choose a form", languageStep: "Select your language", speak: "Speak or type your answers",
    review: "Review your information", download: "Download your completed draft", helpText: "Need help? You can type every answer instead of speaking. If cloud speech or translation is configured, voice audio and Telugu/Hindi answers are sent to that provider for processing. VoiceBanking does not save them to an account.",
    sample: "Demo / Sample Form Template", selectTemplate: "Choose a sample form", language: "Language",
    back: "Back to home", next: "Next field", previous: "Previous field", listen: "Start listening", stop: "Stop listening",
    repeat: "Repeat question", clear: "Clear answer", useAnswer: "Use recognized answer", typeAnswer: "Your answer",
    voiceMode: "Voice mode", manualMode: "Manual mode", pauseVoice: "Pause voice", resumeVoice: "Resume voice", startConversation: "Tell me what you need", voiceSearch: "Speak what you need help with", searchPlaceholder: "For example: I want to open a bank account", search: "Find a form", continue: "Continue", cancel: "Cancel", commandListening: "Listening for your request…", noMatch: "I could not find an exact match. These are the closest demo forms; none are official bank forms.", foundForm: "I found a matching demonstration form. Would you like to continue?", yes: "Yes, continue", no: "No, thanks", sessionPaused: "Your form is still here. You can resume when you are ready.", commandHelp: "You can say “go back”, “repeat”, “next”, or “cancel” while filling a form.", languageUnsupported: "This browser's recognition engine does not support the selected locale. Configure Azure Speech on the backend or select a supported language; it will not switch to English.", downloadReady: "Your draft PDF is ready and downloading.",
    required: "Required", optional: "Optional", reviewTitle: "Review your answers", fixMissing: "Please complete the highlighted required fields.",
    reviewIntro: "Your form is completed. I will show you the details now. Please review them before submitting.",
    reviewReady: "Ready for your review", confirmSubmission: "Are all the details correct? Should I submit the form?",
    demoSubmission: "This is a demonstration form. Nothing is submitted to a real bank. I can prepare a draft PDF, but downloading or printing it does not submit it.",
    missingReview: "Some required details need attention. Say correct my name, change my address, or go back and edit.",
    confirm: "I have reviewed these answers and want to create a draft PDF.", createPdf: "Create draft PDF",
    downloadPdf: "Download PDF", print: "Print form", addField: "Add a field", formName: "Form name",
    upload: "Choose a PDF or image", uploadHint: "PDF, JPG, JPEG, or PNG · up to 10 MB", extracting: "Reading your document…",
    privacy: "Never enter an ATM PIN, OTP, CVV, password, or internet banking credential.",
    unavailable: "Voice input is not supported by this browser. Try Chrome or Edge on localhost or a secure (HTTPS) connection, then allow microphone access. You can also type your answer.", speakUnavailable: "Spoken prompts are not available in this browser.",
    micDenied: "Microphone access was not allowed. Please type your answer instead.",
    speechNoSpeech: "I didn't catch that. Please repeat your answer.",
    speechFilled: "Answer filled in. Check it below and edit if needed.",
    speechNetwork: "Speech recognition needs an internet connection in this browser. Check your connection or type your answer.",
    speechAudio: "The browser couldn't access a microphone. Check that one is connected and enabled, or type your answer.",
    speechError: "Voice recognition could not start. Check the microphone and browser, then try again.",
    speechServiceUnavailable: "This browser's speech service is unavailable. Configure Azure Speech on the backend or try another browser.",
    speechOutputUnavailable: "No matching speech voice is available. Install a voice for the selected language or configure Azure Speech. Voice Mode is paused because the question could not be spoken.",
    recognitionStateError: "Speech recognition was already starting or could not be reset. Pause Voice Mode, then resume it.",
    noTemplate: "Could not load sample forms. Please check that the VoiceBanking service is running and try again.",
    ready: "Your sample form is ready.", uploadError: "We could not read this document. Please check it and try again.",
    extracted: "Document read. Check the field names and fill in your answers below.", confirmError: "Review and confirm your answers before creating a PDF.",
    noFields: "No likely field labels were found. Add fields manually, or try a clearer image.",
    homeLabel: "Banking made accessible", templateNote: "These are demonstration templates only. They are not official bank forms.",
    draftNote: "Draft only — this form has not been sent to or submitted to any bank.",
    continueReview: "Review answers", loading: "Loading forms…", processing: "Preparing…",
  },
  te: {
    home: "హోమ్", paper: "పేపర్ ఫారం", online: "ఆన్‌లైన్ ఫారం", how: "ఎలా పనిచేస్తుంది", help: "సహాయం",
    headline: "మాట్లాడుతూ బ్యాంకింగ్ ఫారాలను సులభంగా నింపండి.",
    intro: "వాయిస్ మార్గదర్శకత్వం, సరళమైన వివరణలు మరియు దశలవారీ సహాయంతో బ్యాంకింగ్ ఫారాలను సులభంగా నింపండి.",
    startPaper: "పేపర్ ఫారం ప్రారంభించండి", startOnline: "ఆన్‌లైన్ ఫారం ప్రారంభించండి", services: "మీకు కావలసిన సహాయాన్ని ఎంచుకోండి",
    paperTitle: "పేపర్ ఫారం సహాయం", paperText: "ఫారం ఫోటో లేదా PDF అప్‌లోడ్ చేయండి. గుర్తించిన ఫీల్డ్‌లను పరిశీలించి నింపండి.",
    onlineTitle: "ఆన్‌లైన్ ఫారం సహాయం", onlineText: "నమూనా ఫారాన్ని ఎంచుకుని మీకు అనుకూలంగా నింపండి.",
    voiceTitle: "వాయిస్ మార్గదర్శకత్వం", voiceText: "ప్రతి ప్రశ్న వినండి, సమాధానం చెప్పండి, దాన్ని సేవ్ చేసే ముందు సరిచూడండి.",
    languageTitle: "ఇంగ్లీష్, తెలుగు & హిందీ", languageText: "వాయిస్ సూచనలు మరియు ఫీల్డ్ వివరణల కోసం భాషను ఎంచుకోండి.",
    fiveSteps: "ఐదు సులభమైన దశలు", chooseForm: "ఫారాన్ని ఎంచుకోండి", languageStep: "భాషను ఎంచుకోండి", speak: "మాట్లాడండి లేదా టైప్ చేయండి",
    review: "మీ సమాచారాన్ని సరిచూడండి", download: "పూర్తి చేసిన డ్రాఫ్ట్ డౌన్‌లోడ్ చేయండి", helpText: "సహాయం కావాలా? ప్రతి సమాధానాన్ని టైప్ చేయవచ్చు. క్లౌడ్ స్పీచ్ లేదా అనువాదం అమర్చితే, వాయిస్ ఆడియో మరియు తెలుగు/హిందీ సమాధానాలు ప్రాసెసింగ్ కోసం ఆ సేవకు పంపబడతాయి. VoiceBanking వాటిని ఖాతాలో సేవ్ చేయదు.",
    sample: "డెమో / నమూనా ఫారం", selectTemplate: "నమూనా ఫారాన్ని ఎంచుకోండి", language: "భాష",
    back: "హోమ్‌కు వెనక్కి", next: "తదుపరి ఫీల్డ్", previous: "మునుపటి ఫీల్డ్", listen: "వినడం ప్రారంభించండి", stop: "వినడం ఆపండి",
    repeat: "ప్రశ్నను మళ్లీ వినండి", clear: "సమాధానాన్ని తొలగించండి", useAnswer: "గుర్తించిన సమాధానాన్ని ఉపయోగించండి", typeAnswer: "మీ సమాధానం",
    voiceMode: "వాయిస్ మోడ్", manualMode: "మాన్యువల్ మోడ్", pauseVoice: "వాయిస్ ఆపండి", resumeVoice: "వాయిస్ కొనసాగించండి", startConversation: "మీకు ఏమి కావాలో చెప్పండి", voiceSearch: "మీకు కావలసిన సహాయాన్ని చెప్పండి", searchPlaceholder: "ఉదాహరణ: నాకు బ్యాంకు ఖాతా కావాలి", search: "ఫారం వెతకండి", continue: "కొనసాగించండి", cancel: "రద్దు చేయండి", commandListening: "మీ అభ్యర్థన వింటున్నాం…", noMatch: "సరిగ్గా సరిపోయే ఫారం దొరకలేదు. ఇవి దగ్గరగా ఉన్న నమూనా ఫారాలు; అధికారిక బ్యాంకు ఫారాలు కావు.", foundForm: "మీ అభ్యర్థనకు సరిపోయే నమూనా ఫారం దొరికింది. కొనసాగించాలా?", yes: "అవును, కొనసాగించండి", no: "వద్దు, ధన్యవాదాలు", sessionPaused: "మీ ఫారం అలాగే ఉంది. సిద్ధమైనప్పుడు కొనసాగించండి.", commandHelp: "ఫారం నింపేటప్పుడు “వెనక్కి”, “మళ్లీ చెప్పు”, “తదుపరి”, లేదా “రద్దు” అని చెప్పవచ్చు.", languageUnsupported: "ఈ బ్రౌజర్ గుర్తింపు ఇంజిన్ ఎంచుకున్న భాషకు మద్దతు ఇవ్వడం లేదు. FastAPI సర్వర్‌లో Azure Speech అమర్చండి లేదా మరో భాషను ఎంచుకోండి. గుర్తింపు ఇంగ్లీష్‌కు మారదు.", downloadReady: "మీ డ్రాఫ్ట్ PDF సిద్ధమైంది, డౌన్‌లోడ్ అవుతోంది.",
    required: "తప్పనిసరి", optional: "ఐచ్ఛికం", reviewTitle: "మీ సమాధానాలను సరిచూడండి", fixMissing: "హైలైట్ చేసిన తప్పనిసరి ఫీల్డ్‌లను పూర్తి చేయండి.",
    reviewIntro: "మీ ఫారం పూర్తయింది. వివరాలను ఇప్పుడు చూపిస్తాను. పంపించే ముందు దయచేసి సరిచూడండి.",
    reviewReady: "మీ పరిశీలనకు సిద్ధంగా ఉంది", confirmSubmission: "అన్ని వివరాలు సరిగ్గా ఉన్నాయా? ఫారాన్ని పంపించాలా?",
    demoSubmission: "ఇది నమూనా ఫారం మాత్రమే. నిజమైన బ్యాంకుకు ఏదీ పంపబడదు. డ్రాఫ్ట్ PDF సిద్ధం చేయగలను; డౌన్‌లోడ్ చేయడం లేదా ప్రింట్ చేయడం ఫారాన్ని పంపించినట్లు కాదు.",
    missingReview: "కొన్ని తప్పనిసరి వివరాలు కావాలి. నా పేరు సరిచేయండి, చిరునామా మార్చండి, లేదా వెనక్కి వెళ్లి సవరించండి అని చెప్పండి.",
    confirm: "ఈ సమాధానాలను సరిచూసి డ్రాఫ్ట్ PDF సృష్టించాలనుకుంటున్నాను.", createPdf: "డ్రాఫ్ట్ PDF సృష్టించండి",
    downloadPdf: "PDF డౌన్‌లోడ్", print: "ఫారం ప్రింట్", addField: "ఫీల్డ్ జోడించండి", formName: "ఫారం పేరు",
    upload: "PDF లేదా చిత్రాన్ని ఎంచుకోండి", uploadHint: "PDF, JPG, JPEG లేదా PNG · గరిష్టంగా 10 MB", extracting: "మీ పత్రాన్ని చదువుతోంది…",
    privacy: "ATM PIN, OTP, CVV, పాస్‌వర్డ్ లేదా ఇంటర్నెట్ బ్యాంకింగ్ వివరాలను ఎప్పుడూ నమోదు చేయవద్దు.",
    unavailable: "ఈ బ్రౌజర్‌లో వాయిస్ ఇన్‌పుట్‌కు మద్దతు లేదు. Chrome లేదా Edgeలో localhost లేదా సురక్షిత HTTPS కనెక్షన్ ఉపయోగించి మైక్రోఫోన్ అనుమతించండి. లేదా సమాధానాన్ని టైప్ చేయండి.", speakUnavailable: "ఈ బ్రౌజర్‌లో వాయిస్ సూచనలు అందుబాటులో లేవు.",
    micDenied: "మైక్రోఫోన్ అనుమతి లేదు. దయచేసి సమాధానాన్ని టైప్ చేయండి.",
    speechNoSpeech: "మీ మాటలు స్పష్టంగా వినిపించలేదు. దయచేసి మీ సమాధానాన్ని మళ్లీ చెప్పండి.",
    speechFilled: "సమాధానం ఫారంలో నింపబడింది. దాన్ని పరిశీలించి అవసరమైతే సవరించండి.",
    speechNetwork: "ఈ బ్రౌజర్‌లో వాయిస్ గుర్తింపుకు ఇంటర్నెట్ అవసరం. కనెక్షన్‌ను తనిఖీ చేయండి లేదా సమాధానాన్ని టైప్ చేయండి.",
    speechAudio: "బ్రౌజర్ మైక్రోఫోన్‌ను ఉపయోగించలేకపోయింది. మైక్రోఫోన్ కనెక్ట్ అయి, ప్రారంభించబడిందో చూసుకోండి లేదా సమాధానాన్ని టైప్ చేయండి.",
    speechError: "వాయిస్ గుర్తింపును ప్రారంభించలేకపోయాం. మైక్రోఫోన్, బ్రౌజర్‌ను తనిఖీ చేసి మళ్లీ ప్రయత్నించండి.",
    speechServiceUnavailable: "ఈ బ్రౌజర్ వాయిస్ సేవ అందుబాటులో లేదు. FastAPI సర్వర్‌లో Azure Speech అమర్చండి లేదా మరో బ్రౌజర్‌ను ప్రయత్నించండి.",
    speechOutputUnavailable: "ఈ పరికరంలో ఎంచుకున్న భాషకు వాయిస్ లేదు. ఆ భాష వాయిస్‌ను ఇన్‌స్టాల్ చేయండి లేదా FastAPI సర్వర్‌లో Azure Speech అమర్చండి. ప్రశ్న వినిపించకపోవడంతో Voice Mode ఆపబడింది.",
    recognitionStateError: "వాయిస్ గుర్తింపు ఇప్పటికే ప్రారంభమవుతోంది లేదా నిలిచిపోయింది. Voice Mode ఆపి మళ్లీ ప్రారంభించండి.",
    noTemplate: "నమూనా ఫారాలను లోడ్ చేయలేకపోయాం. VoiceBanking సర్వీస్ నడుస్తోందో చూసి మళ్లీ ప్రయత్నించండి.",
    ready: "మీ నమూనా ఫారం సిద్ధంగా ఉంది.", uploadError: "ఈ పత్రాన్ని చదవలేకపోయాం. దయచేసి తనిఖీ చేసి మళ్లీ ప్రయత్నించండి.",
    extracted: "పత్రం చదివాం. ఫీల్డ్ పేర్లను తనిఖీ చేసి సమాధానాలు నింపండి.", confirmError: "PDF సృష్టించే ముందు సమాధానాలను సరిచూసి నిర్ధారించండి.",
    noFields: "ఫీల్డ్ పేర్లు గుర్తించబడలేదు. ఫీల్డ్‌లను జోడించండి లేదా స్పష్టమైన చిత్రాన్ని ప్రయత్నించండి.",
    homeLabel: "అందరికీ సులభమైన బ్యాంకింగ్", templateNote: "ఇవి ప్రదర్శన కోసం మాత్రమే. ఇవి అధికారిక బ్యాంకు ఫారాలు కావు.",
    draftNote: "డ్రాఫ్ట్ మాత్రమే — ఈ ఫారం ఏ బ్యాంకుకూ పంపబడలేదు.",
    continueReview: "సమాధానాలను సరిచూడండి", loading: "ఫారాలు లోడ్ అవుతున్నాయి…", processing: "సిద్ధం చేస్తోంది…",
  },
} as const;

const HINDI_COPY: Partial<Record<keyof typeof COPY.en, string>> = {
  home: "होम", paper: "कागज़ी फ़ॉर्म", online: "ऑनलाइन फ़ॉर्म", how: "यह कैसे काम करता है", help: "सहायता",
  headline: "बैंक के फ़ॉर्म अब बोलकर भरें।", intro: "आवाज़ में मार्गदर्शन और आसान चरणों के साथ फ़ॉर्म भरें।",
  startPaper: "कागज़ी फ़ॉर्म शुरू करें", startOnline: "ऑनलाइन फ़ॉर्म शुरू करें", services: "अपनी ज़रूरत चुनें",
  paperTitle: "कागज़ी फ़ॉर्म सहायता", paperText: "फ़ॉर्म की तस्वीर या PDF अपलोड करें और पहचाने गए फ़ील्ड जाँचें।",
  onlineTitle: "ऑनलाइन फ़ॉर्म सहायता", onlineText: "नमूना फ़ॉर्म चुनें और अपनी गति से भरें।",
  voiceTitle: "आवाज़ से मार्गदर्शन", voiceText: "प्रश्न सुनें, जवाब बोलें और पहचाने गए शब्द जाँचें।",
  languageTitle: "अंग्रेज़ी, तेलुगु और हिंदी", languageText: "बोले गए प्रश्नों और फ़ील्ड के लिए भाषा चुनें।",
  fiveSteps: "पाँच आसान चरण", chooseForm: "फ़ॉर्म चुनें", languageStep: "भाषा चुनें", speak: "जवाब बोलें या लिखें",
  review: "जानकारी जाँचें", download: "ड्राफ़्ट डाउनलोड करें", helpText: "आप बोलने के बजाय जवाब लिख सकते हैं। क्लाउड स्पीच या अनुवाद सेवा कॉन्फ़िगर होने पर आवाज़ और तेलुगु/हिंदी जवाब उस सेवा को प्रोसेसिंग के लिए भेजे जाते हैं। VoiceBanking इन्हें किसी खाते में सेव नहीं करता।",
  sample: "डेमो / नमूना फ़ॉर्म", selectTemplate: "नमूना फ़ॉर्म चुनें", language: "भाषा",
  back: "होम पर वापस", next: "अगला प्रश्न", previous: "पिछला प्रश्न", listen: "सुनना शुरू करें", stop: "सुनना रोकें",
  repeat: "प्रश्न दोहराएँ", clear: "जवाब मिटाएँ", useAnswer: "पहचाना जवाब इस्तेमाल करें", typeAnswer: "आपका जवाब",
  voiceMode: "आवाज़ मोड", manualMode: "मैन्युअल मोड", pauseVoice: "आवाज़ रोकें", resumeVoice: "आवाज़ जारी रखें",
  startConversation: "बताइए आपको क्या चाहिए", voiceSearch: "अपनी ज़रूरत बोलें", searchPlaceholder: "उदाहरण: मुझे नया बैंक खाता खोलना है",
  search: "फ़ॉर्म खोजें", continue: "जारी रखें", cancel: "रद्द करें", commandListening: "आपकी बात सुन रहे हैं…",
  noMatch: "सटीक फ़ॉर्म नहीं मिला। ये सबसे मिलते-जुलते डेमो फ़ॉर्म हैं, आधिकारिक बैंक फ़ॉर्म नहीं।",
  foundForm: "आपकी ज़रूरत से मिलता डेमो फ़ॉर्म मिला। क्या जारी रखें?", yes: "हाँ, जारी रखें", no: "नहीं, धन्यवाद",
  sessionPaused: "आपका फ़ॉर्म यहीं सुरक्षित है। तैयार होने पर फिर से शुरू करें।",
  commandHelp: "आप “पीछे जाएँ”, “दोहराएँ”, “अगला”, या “रद्द करें” कह सकते हैं।",
  required: "ज़रूरी", optional: "वैकल्पिक", reviewTitle: "अपने जवाब जाँचें", fixMissing: "कृपया ज़रूरी फ़ील्ड भरें।",
  confirm: "मैंने जवाब जाँच लिए हैं और ड्राफ़्ट PDF बनाना चाहता/चाहती हूँ।", createPdf: "ड्राफ़्ट PDF बनाएँ",
  downloadPdf: "PDF डाउनलोड करें", print: "फ़ॉर्म प्रिंट करें", addField: "फ़ील्ड जोड़ें", formName: "फ़ॉर्म का नाम",
  upload: "PDF या तस्वीर चुनें", uploadHint: "PDF, JPG, JPEG या PNG · अधिकतम 10 MB", extracting: "दस्तावेज़ पढ़ रहे हैं…",
  privacy: "ATM PIN, OTP, CVV, पासवर्ड या इंटरनेट बैंकिंग जानकारी कभी न दें।",
  unavailable: "इस ब्राउज़र में आवाज़ पहचान उपलब्ध नहीं है। Chrome या Edge में localhost या सुरक्षित HTTPS खोलें और माइक्रोफ़ोन की अनुमति दें।",
  speakUnavailable: "इस ब्राउज़र में बोलकर प्रश्न सुनाना उपलब्ध नहीं है।", micDenied: "माइक्रोफ़ोन की अनुमति नहीं मिली।",
  speechNoSpeech: "आपकी बात समझ नहीं आई। कृपया अपना जवाब फिर से बोलें।", speechFilled: "जवाब भर दिया है। जाँचें और ज़रूरत हो तो बदलें।",
  speechNetwork: "आवाज़ पहचान के लिए इंटरनेट चाहिए। कनेक्शन जाँचें।", speechAudio: "ब्राउज़र माइक्रोफ़ोन तक नहीं पहुँच सका।",
  speechError: "आवाज़ पहचान शुरू नहीं हो पाई। माइक्रोफ़ोन और ब्राउज़र जाँचकर फिर कोशिश करें।",
  speechServiceUnavailable: "इस ब्राउज़र की आवाज़ सेवा उपलब्ध नहीं है। FastAPI backend पर Azure Speech सेट करें या दूसरा ब्राउज़र आज़माएँ।",
  speechOutputUnavailable: "इस डिवाइस में चुनी भाषा की आवाज़ उपलब्ध नहीं है। उस भाषा की आवाज़ इंस्टॉल करें या FastAPI backend पर Azure Speech सेट करें। सवाल सुनाई न देने के कारण Voice Mode रोक दिया गया है।",
  recognitionStateError: "आवाज़ पहचान पहले से शुरू हो रही है या अटक गई है। Voice Mode रोककर फिर से शुरू करें।",
  noTemplate: "नमूना फ़ॉर्म लोड नहीं हुए। सेवा जाँचकर फिर कोशिश करें।",
  ready: "नमूना फ़ॉर्म तैयार है।", uploadError: "दस्तावेज़ पढ़ नहीं पाए। जाँचकर फिर कोशिश करें।",
  extracted: "दस्तावेज़ पढ़ लिया। फ़ील्ड जाँचें और जवाब भरें।", confirmError: "PDF बनाने से पहले जवाब जाँचकर पुष्टि करें।",
  noFields: "फ़ील्ड नाम नहीं मिले। फ़ील्ड खुद जोड़ें या साफ़ तस्वीर दें।",
  homeLabel: "सबके लिए आसान बैंकिंग", templateNote: "ये केवल डेमो हैं, आधिकारिक बैंक फ़ॉर्म नहीं।",
  draftNote: "केवल ड्राफ़्ट — यह किसी बैंक को नहीं भेजा गया।", continueReview: "जवाब जाँचें", loading: "फ़ॉर्म लोड हो रहे हैं…", processing: "तैयार कर रहे हैं…",
  languageUnsupported: "इस ब्राउज़र का पहचान इंजन चुने गए locale को समर्थन नहीं देता। FastAPI backend पर Azure Speech सेट करें या दूसरी भाषा चुनें; पहचान अंग्रेज़ी पर नहीं बदलेगी।",
  downloadReady: "ड्राफ़्ट PDF तैयार है और डाउनलोड हो रही है।",
  reviewIntro: "आपका फ़ॉर्म पूरा हो गया है। मैं अब विवरण दिखाऊँगा/दिखाऊँगी। भेजने से पहले कृपया जाँच लें।",
  reviewReady: "आपकी जाँच के लिए तैयार", confirmSubmission: "क्या सभी जानकारी सही है? क्या मैं फ़ॉर्म जमा करूँ?",
  demoSubmission: "यह केवल एक डेमो फ़ॉर्म है। किसी असली बैंक को कुछ भी नहीं भेजा जाता। मैं ड्राफ़्ट PDF बना सकता/सकती हूँ, लेकिन डाउनलोड या प्रिंट करना फ़ॉर्म जमा करना नहीं है।",
  missingReview: "कुछ ज़रूरी जानकारी अधूरी है। मेरा नाम सुधारें, पता बदलें, या वापस जाकर बदलाव करें कहें।",
};

const FIELD_PROMPTS: Record<"te" | "hi", Record<string, { label: string; explanation?: string }>> = {
  te: {
    full_name: { label: "పూర్తి పేరు", explanation: "మీ గుర్తింపు పత్రంలో ఉన్నట్లుగా మీ పేరు చెప్పండి." },
    account_holder: { label: "ఖాతాదారు పేరు" }, date_of_birth: { label: "పుట్టిన తేదీ", explanation: "మీ పుట్టిన తేదీ చెప్పండి." },
    occupation: { label: "వృత్తి", explanation: "మీరు చేసే పని చెప్పండి." }, address: { label: "నివాస చిరునామా", explanation: "మీరు ప్రస్తుతం నివసిస్తున్న చిరునామా చెప్పండి." },
    new_address: { label: "కొత్త చిరునామా", explanation: "మీ కొత్త చిరునామా చెప్పండి." }, city: { label: "పట్టణం లేదా గ్రామం" }, postal_code: { label: "పిన్ కోడ్" },
    phone_number: { label: "ఫోన్ నంబర్" }, contact_phone: { label: "సంప్రదింపు ఫోన్ నంబర్" }, email: { label: "ఈమెయిల్ చిరునామా" },
    nominee_name: { label: "నామినీ పేరు" }, relationship: { label: "నామినీతో సంబంధం" }, nominee_address: { label: "నామినీ చిరునామా" },
    delivery_address: { label: "డెలివరీ చిరునామా" }, loan_purpose: { label: "రుణం ఎందుకోసం కావాలి?" }, student_name: { label: "విద్యార్థి పేరు" },
    school_name: { label: "పాఠశాల లేదా కళాశాల" }, course: { label: "కోర్సు లేదా తరగతి" },
    branch_name: { label: "శాఖ పేరు" }, deposit_date: { label: "డిపాజిట్ తేదీ" },
    account_number_or_credit_card_number: { label: "ఖాతా నంబర్ లేదా క్రెడిట్ కార్డు నంబర్" },
    depositor_name: { label: "డిపాజిట్ చేసే వ్యక్తి పేరు" }, depositor_phone: { label: "ఫోన్ / మొబైల్ నంబర్" },
    depositor_email: { label: "ఈమెయిల్ ఐడీ" }, amount_in_figures: { label: "అంకెల్లో మొత్తం (రూపాయలు)" },
    amount_in_words: { label: "అక్షరాల్లో మొత్తం" },
    cash_notes_500: { label: "₹500 నోట్ల సంఖ్య" }, cash_notes_200: { label: "₹200 నోట్ల సంఖ్య" },
    cash_notes_100: { label: "₹100 నోట్ల సంఖ్య" }, cash_notes_50: { label: "₹50 నోట్ల సంఖ్య" },
    cash_notes_20: { label: "₹20 నోట్ల సంఖ్య" }, cash_notes_10: { label: "₹10 నోట్ల సంఖ్య" },
    cash_notes_5: { label: "₹5 నోట్ల సంఖ్య" }, cash_coins_count: { label: "నాణేల సంఖ్య" },
    cash_coins_amount: { label: "నాణేల మొత్తం విలువ (రూపాయలు)" },
    cheque_1_number: { label: "మొదటి చెక్కు నంబర్" }, cheque_1_date: { label: "మొదటి చెక్కు తేదీ" },
    cheque_1_bank_branch: { label: "మొదటి చెక్కు బ్యాంక్, శాఖ" }, cheque_1_amount: { label: "మొదటి చెక్కు మొత్తం" },
    cheque_2_number: { label: "రెండవ చెక్కు నంబర్" }, cheque_2_date: { label: "రెండవ చెక్కు తేదీ" },
    cheque_2_bank_branch: { label: "రెండవ చెక్కు బ్యాంక్, శాఖ" }, cheque_2_amount: { label: "రెండవ చెక్కు మొత్తం" },
    cheque_3_number: { label: "మూడవ చెక్కు నంబర్" }, cheque_3_date: { label: "మూడవ చెక్కు తేదీ" },
    cheque_3_bank_branch: { label: "మూడవ చెక్కు బ్యాంక్, శాఖ" }, cheque_3_amount: { label: "మూడవ చెక్కు మొత్తం" },
    remitter_name: { label: "రిమిటర్ పేరు" }, remitter_phone: { label: "రిమిటర్ ఫోన్ / మొబైల్ నంబర్" },
    remitter_email: { label: "రిమిటర్ ఈమెయిల్ ఐడీ" },
  },
  hi: {
    full_name: { label: "पूरा नाम", explanation: "अपना नाम पहचान पत्र के अनुसार बताइए।" },
    account_holder: { label: "खाताधारक का नाम" }, date_of_birth: { label: "जन्म तिथि", explanation: "अपनी जन्म तिथि बताइए।" },
    occupation: { label: "पेशा", explanation: "आप क्या काम करते हैं?" }, address: { label: "घर का पता", explanation: "आप जहाँ अभी रहते हैं, वह पता बताइए।" },
    new_address: { label: "नया पता", explanation: "अपना नया पता बताइए।" }, city: { label: "शहर या गाँव" }, postal_code: { label: "डाक पिन कोड" },
    phone_number: { label: "फ़ोन नंबर" }, contact_phone: { label: "संपर्क फ़ोन नंबर" }, email: { label: "ईमेल पता" },
    nominee_name: { label: "नामांकित व्यक्ति का नाम" }, relationship: { label: "नामांकित व्यक्ति से रिश्ता" }, nominee_address: { label: "नामांकित व्यक्ति का पता" },
    delivery_address: { label: "डिलीवरी का पता" }, loan_purpose: { label: "ऋण किस काम के लिए चाहिए?" }, student_name: { label: "विद्यार्थी का नाम" },
    school_name: { label: "स्कूल या कॉलेज" }, course: { label: "पाठ्यक्रम या कक्षा" },
    branch_name: { label: "शाखा का नाम" }, deposit_date: { label: "जमा करने की तारीख" },
    account_number_or_credit_card_number: { label: "खाता नंबर या क्रेडिट कार्ड नंबर" },
    depositor_name: { label: "जमा करने वाले का नाम" }, depositor_phone: { label: "टेलीफ़ोन / मोबाइल नंबर" },
    depositor_email: { label: "ईमेल आईडी" }, amount_in_figures: { label: "अंकों में राशि (₹)" },
    amount_in_words: { label: "शब्दों में रुपये" },
    cash_notes_500: { label: "₹500 के नोटों की संख्या" }, cash_notes_200: { label: "₹200 के नोटों की संख्या" },
    cash_notes_100: { label: "₹100 के नोटों की संख्या" }, cash_notes_50: { label: "₹50 के नोटों की संख्या" },
    cash_notes_20: { label: "₹20 के नोटों की संख्या" }, cash_notes_10: { label: "₹10 के नोटों की संख्या" },
    cash_notes_5: { label: "₹5 के नोटों की संख्या" }, cash_coins_count: { label: "सिक्कों की संख्या" },
    cash_coins_amount: { label: "सिक्कों का कुल मूल्य (₹)" },
    cheque_1_number: { label: "पहले चेक का नंबर" }, cheque_1_date: { label: "पहले चेक की तारीख" },
    cheque_1_bank_branch: { label: "पहले चेक का बैंक और शाखा" }, cheque_1_amount: { label: "पहले चेक की राशि" },
    cheque_2_number: { label: "दूसरे चेक का नंबर" }, cheque_2_date: { label: "दूसरे चेक की तारीख" },
    cheque_2_bank_branch: { label: "दूसरे चेक का बैंक और शाखा" }, cheque_2_amount: { label: "दूसरे चेक की राशि" },
    cheque_3_number: { label: "तीसरे चेक का नंबर" }, cheque_3_date: { label: "तीसरे चेक की तारीख" },
    cheque_3_bank_branch: { label: "तीसरे चेक का बैंक और शाखा" }, cheque_3_amount: { label: "तीसरे चेक की राशि" },
    remitter_name: { label: "प्रेषक का नाम" }, remitter_phone: { label: "प्रेषक का फ़ोन / मोबाइल नंबर" },
    remitter_email: { label: "प्रेषक की ईमेल आईडी" },
  },
};

const localizedFallbackFieldId = (field: Field) => {
  const sourceLabel = field.label.toLocaleLowerCase();
  return /student/.test(sourceLabel) ? "student_name"
    : /nominee/.test(sourceLabel) && /address/.test(sourceLabel) ? "nominee_address"
      : /nominee/.test(sourceLabel) && /relation/.test(sourceLabel) ? "relationship"
        : /nominee/.test(sourceLabel) ? "nominee_name"
          : /school|college/.test(sourceLabel) ? "school_name"
            : /course|class/.test(sourceLabel) ? "course"
              : /date|birth/.test(sourceLabel) ? "date_of_birth"
                : /occupation|profession|work/.test(sourceLabel) ? "occupation"
                  : /postal|zip|pin code/.test(sourceLabel) ? "postal_code"
                    : /city|town|village/.test(sourceLabel) ? "city"
                      : /address/.test(sourceLabel) ? "address"
                        : /phone|mobile|contact number/.test(sourceLabel) ? "phone_number"
                          : /email/.test(sourceLabel) ? "email"
                            : /loan|purpose/.test(sourceLabel) ? "loan_purpose"
                              : /name/.test(sourceLabel) ? "full_name" : field.id;
};

const FORM_NAMES_HI: Record<string, string> = {
  "basic-account": "बुनियादी खाता जानकारी फ़ॉर्म", "address-update": "पता बदलने का फ़ॉर्म",
  "contact-update": "संपर्क जानकारी बदलने का फ़ॉर्म", nominee: "नामांकित व्यक्ति की जानकारी का फ़ॉर्म",
  "customer-information": "ग्राहक जानकारी फ़ॉर्म", "account-opening-demo": "SBI NRI खाता खोलने का फ़ॉर्म (डेमो)",
  "debit-card-demo": "डेबिट कार्ड अनुरोध का नमूना फ़ॉर्म", "cheque-book-demo": "चेक बुक अनुरोध का नमूना फ़ॉर्म",
  "loan-enquiry-demo": "ऋण पूछताछ का नमूना फ़ॉर्म", "scholarship-demo": "छात्रवृत्ति पूछताछ का नमूना फ़ॉर्म",
};

const FORM_PURPOSES_HI: Record<string, string> = {
  "account-opening-demo": "दिए गए SBI NRI खाते के फ़ॉर्म पर आधारित डेमो। SBI को जमा नहीं किया जाता।",
  "debit-card-demo": "मौजूदा खाताधारक के लिए डेमो अनुरोध। कोई कार्ड ऑर्डर नहीं भेजा जाएगा।",
  "cheque-book-demo": "मौजूदा खाते के लिए डेमो अनुरोध। बैंक को नहीं भेजा जाएगा।",
  "loan-enquiry-demo": "बैंक से बात करने से पहले जानकारी तैयार करने के लिए डेमो पूछताछ।",
  "scholarship-demo": "छात्रवृत्ति पूछताछ की जानकारी तैयार करने के लिए डेमो फ़ॉर्म।",
};

const hindiSearchAliases: Array<[RegExp, string]> = [
  [/(बैंक\s*खाता|नया\s*खाता|खाता\s*खोल|खाता\s*आवेदन)/i, "new bank account"],
  [/(पता\s*(बदल|अपडेट)|नया\s*पता)/i, "address update"],
  [/(मोबाइल|फ़ोन|फोन|संपर्क\s*नंबर)/i, "mobile number update"],
  [/(डेबिट\s*कार्ड|एटीएम\s*कार्ड)/i, "debit card"],
  [/(चेक\s*बुक|चेकबुक)/i, "cheque book"],
  [/(ऋण|लोन|कर्ज़)/i, "loan enquiry"],
  [/(छात्रवृत्ति|स्कॉलरशिप)/i, "scholarship"],
];

const normalizeSearchQuery = (query: string) =>
  hindiSearchAliases.find(([pattern]) => pattern.test(query))?.[1] ?? query;

const languageCommand = (command: string): Language | null => {
  const value = command.toLocaleLowerCase();
  if (/(continue in english|switch to english|speak english|ఇంగ్లీష్|ఆంగ్లం|अंग्रेज़ी|अंग्रेजी)/i.test(value)) return "en";
  if (/(continue in telugu|switch to telugu|speak telugu|తెలుగులో|తెలుగు భాష)/i.test(value)) return "te";
  if (/(continue in hindi|switch to hindi|speak hindi|हिंदी में|हिन्दी में|हिंदी भाषा)/i.test(value)) return "hi";
  return null;
};

const preferredSpeechTranscript = (result: RecognitionResult["results"][number], language: Language) => {
  const alternatives = Array.from({ length: result.length }, (_, index) => result[index]?.transcript?.trim() ?? "").filter(Boolean);
  if (!alternatives.length) return "";
  if (language === "te") return alternatives.reduce((best, value) => (value.match(/[\u0C00-\u0C7F]/g)?.length ?? 0) > (best.match(/[\u0C00-\u0C7F]/g)?.length ?? 0) ? value : best);
  if (language === "hi") return alternatives.reduce((best, value) => (value.match(/[\u0900-\u097F]/g)?.length ?? 0) > (best.match(/[\u0900-\u097F]/g)?.length ?? 0) ? value : best);
  return alternatives[0];
};

const normalizeSpokenAnswer = (transcript: string, field: Field, language: Language) => {
  let value = transcript.trim()
    .replace(/^(?:actually\s+)?(?:my\s+(?:name|address|phone number|email)\s+is|i am|it is|it's)\s+/i, "")
    .replace(/^(?:मेरा नाम|मेरा पता|मेरा फ़ोन नंबर|मेरा फोन नंबर|मेरी जन्म तिथि)\s*(?:है|:)?\s*/i, "")
    .replace(/^నా\s*(?:పేరు|చిరునామా|ఫోన్ నంబర్|పుట్టిన తేదీ)\s*(?:ఇది|:)?\s*/i, "");

  if (language === "hi" && /(?:name|student_name|nominee_name)/i.test(field.id)) value = value.replace(/\s+(?:है|हूँ|हूं)[।.]?$/i, "");
  if (language === "te" && /(?:name|student_name|nominee_name)/i.test(field.id)) value = value.replace(/\s+(?:అని|అవును)[।.]?$/i, "");

  if (field.type === "tel") {
    const words: Record<string, string> = language === "hi"
      ? { शून्य: "0", जीरो: "0", एक: "1", दो: "2", तीन: "3", चार: "4", पाँच: "5", पांच: "5", छह: "6", छः: "6", सात: "7", आठ: "8", नौ: "9" }
      : language === "te"
        ? { సున్నా: "0", ఒకటి: "1", రెండు: "2", మూడు: "3", నాలుగు: "4", ఐదు: "5", ఆరు: "6", ఏడు: "7", ఎనిమిది: "8", తొమ్మిది: "9" }
        : {};
    value = value.split(/\s+/).map((word) => words[word.replace(/[.,।]/g, "")] ?? word).join(" ");
  }
  return value;
};

function App() {
  const [language, setLanguage] = useState<Language>("en");
  const [templates, setTemplates] = useState<FormTemplate[]>([]);
  const [templateError, setTemplateError] = useState("");
  const [screen, setScreen] = useState<"home" | "online" | "paper" | "form" | "review">("home");
  const [template, setTemplate] = useState<FormTemplate | null>(null);
  const [fields, setFields] = useState<Field[]>([]);
  const [translatedFieldContent, setTranslatedFieldContent] = useState<Record<string, { locale: Language; sourceLabel: string; sourceExplanation?: string; label?: string; explanation?: string }>>({});
  const [fieldGuidanceUnavailable, setFieldGuidanceUnavailable] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);
  const [paperTitle, setPaperTitle] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewIsImage, setPreviewIsImage] = useState(false);
  const [extractedText, setExtractedText] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [recognized, setRecognized] = useState("");
  const [spokenAnswers, setSpokenAnswers] = useState<Record<string, string>>({});
  const [pendingTranslation, setPendingTranslation] = useState<PendingAnswerConfirmation | null>(null);
  const [translationBusy, setTranslationBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [pdfUrl, setPdfUrl] = useState("");
  const [validation, setValidation] = useState<{ valid: boolean; missing_fields: Array<{ id: string }>; invalid_fields: Array<{ id: string; reason: string }> } | null>(null);
  const [mode, setMode] = useState<"voice" | "manual">("voice");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<FormSuggestion[]>([]);
  const [pendingFormId, setPendingFormId] = useState("");
  const [assistantMessage, setAssistantMessage] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [voicePaused, setVoicePaused] = useState(false);
  const [backendSpeech, setBackendSpeech] = useState<BackendSpeechInfo | null>(null);
  const [voiceGender, setVoiceGender] = useState<"female" | "male">("female");
  const [speechVoices, setSpeechVoices] = useState<SpeechSynthesisVoice[]>(() => window.speechSynthesis?.getVoices() ?? []);
  const [, setSelectedOutputVoice] = useState("");
  const [, setMicrophonePermission] = useState("unknown");
  const [, setRecognitionStatus] = useState("idle");
  const [, setLastSpeechError] = useState("");
  const [, setBrowserLocaleSupport] = useState<{ locale: string; status: string } | null>(null);
  const [browserRecognitionAvailable] = useState(() => Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition));
  const languageRef = useRef(language);
  useEffect(() => { languageRef.current = language; }, [language]);
  const voiceActivatedRef = useRef(false);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const recognitionActiveRef = useRef(false);
  const recognitionAttemptRef = useRef(0);
  const backendCaptureAbortRef = useRef<AbortController | null>(null);
  const answerTranslationAbortRef = useRef<AbortController | null>(null);
  const speechRequestIdRef = useRef(0);
  const speechOutputAbortRef = useRef<AbortController | null>(null);
  const speechBackendRequestRef = useRef<string | null>(null);
  const audioOutputRef = useRef<HTMLAudioElement | null>(null);
  const voicePausedRef = useRef(false);
  const voiceModeRef = useRef(mode);
  const screenRef = useRef(screen);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const autoListenRef = useRef<() => void>(() => undefined);
  const scheduleAutoListenRef = useRef<() => void>(() => undefined);
  const startListeningRef = useRef<() => void>(() => undefined);
  const startCommandListeningRef = useRef<() => void>(() => undefined);
  const askQuestionRef = useRef<() => void>(() => undefined);
  const reviewAnswersRef = useRef<() => void>(() => undefined);
  const createPdfRef = useRef<(voiceApproved?: boolean) => void>(() => undefined);
  const returnToReviewAfterCorrectionRef = useRef(false);
  const stopRecognitionRef = useRef<(updateUi?: boolean) => void>(() => undefined);
  const stopSpeechRef = useRef<() => void>(() => undefined);
  const t = language === "hi" ? { ...COPY.en, ...HINDI_COPY } as typeof COPY.en : COPY[language];
  const currentField = fields[step];
  const locale = language === "te" ? "te-IN" : language === "hi" ? "hi-IN" : "en-IN";
  const selectedTemplateId = template?.id;
  const showSbiPreview = screen === "form" && template?.id === "account-opening-demo";
  const showCanaraPreview = screen === "form" && template?.id === "canara-cash-deposit-demo";
  const showBankFormPreview = showSbiPreview || showCanaraPreview;

  const fieldIsVisible = (field: Field, currentAnswers: Record<string, string>) => {
    const condition = field.show_if;
    if (!condition) return true;
    const value = (id: string) => (currentAnswers[id] ?? "").trim().toLocaleLowerCase();
    if (condition === "second_applicant") return !/(self\s+only|స్వయంగా\s+మాత్రమే|केवल\s+स्वयं)/i.test(value("mode_of_operation"));
    if (condition === "nomination") return !/(do\s+not|no\b|not\s+want|వద్దు|కాదు|నామినీ\s+వద్దు|नहीं|नहीं\s+चाहिए)/i.test(value("nomination_choice"));
    if (condition === "account_nre") return /\bnre\b/i.test(value("account_types_requested"));
    if (condition === "account_nro") return /\bnro\b/i.test(value("account_types_requested"));
    if (condition === "account_fcnr") return /\bfcnr\b/i.test(value("account_types_requested"));
    if (condition === "atm_card") return !/^(?:no\b|వద్దు|కాదు|नहीं)/i.test(value("atm_debit_card"));
    if (condition === "second_applicant_card") {
      const modeAnswer = value("mode_of_operation");
      return !/(self\s+only|స్వయంగా\s+మాత్రమే|केवल\s+स्वयं)/i.test(modeAnswer)
        && !/^(?:no\b|వద్దు|కాదు|नहीं)/i.test(value("atm_debit_card"));
    }
    return true;
  };

  const resolveVisibleStep = (requestedStep: number, currentAnswers = answers, direction: 1 | -1 = 1) => {
    let candidate = Math.max(0, Math.min(requestedStep, fields.length - 1));
    while (candidate >= 0 && candidate < fields.length && !fieldIsVisible(fields[candidate], currentAnswers)) candidate += direction;
    if (candidate >= 0 && candidate < fields.length) return candidate;
    let fallback = Math.max(0, Math.min(requestedStep, fields.length - 1));
    while (fallback >= 0 && fallback < fields.length && !fieldIsVisible(fields[fallback], currentAnswers)) fallback -= direction;
    return Math.max(0, Math.min(fallback, fields.length - 1));
  };

  const stopActiveRecognition = (updateUi = true) => {
    recognitionAttemptRef.current += 1;
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const active = recognitionRef.current;
    recognitionRef.current = null;
    recognitionActiveRef.current = false;
    if (active) {
      active.onresult = null;
      active.onerror = null;
      active.onend = null;
      try { active.stop(); } catch { /* The browser may already have ended it. */ }
    }
    backendCaptureAbortRef.current?.abort();
    backendCaptureAbortRef.current = null;
    setRecognitionStatus(voiceModeRef.current === "manual" ? "Manual mode · off" : "Idle");
    if (updateUi) setListening(false);
  };

  const cancelBackendSpeechOutput = () => {
    const requestId = speechBackendRequestRef.current;
    speechBackendRequestRef.current = null;
    if (!requestId) return;
    void fetch(`${API_URL}/api/voice/cancel`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request_id: requestId }),
    }).catch(() => undefined);
  };

  const stopSpeechOutput = () => {
    speechRequestIdRef.current += 1;
    cancelBackendSpeechOutput();
    speechOutputAbortRef.current?.abort();
    speechOutputAbortRef.current = null;
    const utterance = utteranceRef.current;
    if (utterance) {
      utterance.onend = null;
      utterance.onerror = null;
      utteranceRef.current = null;
    }
    window.speechSynthesis?.cancel();
    const audio = audioOutputRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      if (audio.src.startsWith("blob:")) URL.revokeObjectURL(audio.src);
      audioOutputRef.current = null;
    }
  };

  const pauseVoiceMode = () => {
    voicePausedRef.current = true;
    setVoicePaused(true);
    stopActiveRecognition();
    stopSpeechOutput();
    setRecognitionStatus("Paused");
  };

  const activateVoiceMode = () => {
    if (mode === "voice" && !voicePausedRef.current && voiceActivatedRef.current) return;
    const alreadyVoiceMode = mode === "voice";
    voiceModeRef.current = "voice";
    voiceActivatedRef.current = true;
    voicePausedRef.current = false;
    retryCountRef.current = 0;
    setVoicePaused(false);
    setMode("voice");
    window.setTimeout(() => {
      if (screenRef.current === "home") autoListenRef.current();
      else if (alreadyVoiceMode && screenRef.current === "form") askQuestionRef.current();
    }, 0);
  };

  const resumeVoiceMode = () => {
    voiceModeRef.current = "voice";
    voiceActivatedRef.current = true;
    voicePausedRef.current = false;
    retryCountRef.current = 0;
    setVoicePaused(false);
    setMode("voice");
  };

  const switchToManualMode = () => {
    answerTranslationAbortRef.current?.abort();
    answerTranslationAbortRef.current = null;
    setTranslationBusy(false);
    voiceModeRef.current = "manual";
    voiceActivatedRef.current = false;
    voicePausedRef.current = true;
    setVoicePaused(true);
    stopActiveRecognition();
    stopSpeechOutput();
    setRecognitionStatus("Manual mode · off");
    setMode("manual");
  };

  useEffect(() => {
    void api<FormTemplate[]>("/api/forms")
      .then(setTemplates)
      .catch(() => setTemplateError(COPY.en.noTemplate));
  }, []);

  useEffect(() => {
    void api<BackendSpeechInfo>("/api/voice/diagnostics").then(setBackendSpeech).catch(() => setBackendSpeech({
      backend_speech_provider: null, backend_speech_configured: false,
      backend_recognition_locales: [], backend_speech_output_locales: [],
      backend_translation_provider: null, backend_translation_configured: false, backend_translation_locales: [],
    }));

    if (!("speechSynthesis" in window)) return;
    const synthesis = window.speechSynthesis;
    const updateVoices = () => setSpeechVoices(synthesis.getVoices());
    const previousVoicesChanged = synthesis.onvoiceschanged;
    synthesis.onvoiceschanged = updateVoices;
    const voiceRefresh = window.setTimeout(updateVoices, 0);
    return () => {
      window.clearTimeout(voiceRefresh);
      if (synthesis.onvoiceschanged === updateVoices) synthesis.onvoiceschanged = previousVoicesChanged;
    };
  }, []);

  useEffect(() => {
    if (!["form", "review"].includes(screen) || language === "en" || !fields.length || fieldGuidanceUnavailable) {
      return;
    }
    const needed: Array<{ fieldId: string; part: "label" | "explanation"; text: string }> = [];
    for (const field of fields) {
      const staticTranslation = FIELD_PROMPTS[language][field.id] ?? FIELD_PROMPTS[language][localizedFallbackFieldId(field)];
      const labelTranslation = language === "te" ? field.label_te : field.label_hi;
      const explanationTranslation = language === "te" ? field.explanation_te : field.explanation_hi;
      const cached = translatedFieldContent[field.id];
      const cacheMatches = cached?.locale === language && cached.sourceLabel === field.label && cached.sourceExplanation === field.explanation;
      if (!labelTranslation && !staticTranslation?.label && field.label && !(cacheMatches && cached?.label)) needed.push({ fieldId: field.id, part: "label", text: field.label });
      if (!explanationTranslation && !staticTranslation?.explanation && field.explanation && !(cacheMatches && cached?.explanation)) needed.push({ fieldId: field.id, part: "explanation", text: field.explanation });
    }
    if (!needed.length) {
      return;
    }
    const controller = new AbortController();
    void api<{ translations: string[] }>("/api/voice/translate-form-text", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
      body: JSON.stringify({ locale: language === "te" ? "te-IN" : "hi-IN", texts: needed.map((item) => item.text) }),
    }).then((result) => {
      if (controller.signal.aborted) return;
      const translated: typeof translatedFieldContent = {};
      needed.forEach((item, index) => {
        const value = result.translations[index];
        if (!value) return;
        const sourceField = fields.find((field) => field.id === item.fieldId);
        if (!sourceField) return;
        translated[item.fieldId] ??= { locale: language, sourceLabel: sourceField.label, sourceExplanation: sourceField.explanation };
        translated[item.fieldId][item.part] = value;
      });
      setTranslatedFieldContent(translated);
      setFieldGuidanceUnavailable(false);
    }).catch((caught: unknown) => {
      if (controller.signal.aborted || (caught instanceof DOMException && caught.name === "AbortError")) return;
      console.warn("Optional form guidance translation unavailable", caught);
      setFieldGuidanceUnavailable(true);
    });
    return () => controller.abort();
  }, [fields, language, screen, translatedFieldContent, fieldGuidanceUnavailable]);

  useEffect(() => {
    if (!navigator.permissions?.query) {
      return;
    }
    let mounted = true;
    void navigator.permissions.query({ name: "microphone" as PermissionName }).then((permission) => {
      if (!mounted) return;
      setMicrophonePermission(permission.state);
      permission.onchange = () => { if (mounted) setMicrophonePermission(permission.state); };
    }).catch(() => setMicrophonePermission("unknown"));
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    voiceModeRef.current = mode;
    voicePausedRef.current = voicePaused;
    screenRef.current = screen;
  }, [mode, voicePaused, screen]);

  useEffect(() => () => {
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    recognitionActiveRef.current = false;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.stop();
    }
    if (utteranceRef.current) {
      utteranceRef.current.onend = null;
      utteranceRef.current.onerror = null;
      utteranceRef.current = null;
      window.speechSynthesis?.cancel();
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  }, [previewUrl, pdfUrl]);

  const openWorkflow = (kind: "paper" | "online") => {
    answerTranslationAbortRef.current?.abort();
    answerTranslationAbortRef.current = null;
    stopActiveRecognition();
    stopSpeechOutput();
    setListening(false);
    if (sessionId) void api(`/api/forms/session/${sessionId}`, { method: "DELETE" }).catch(() => undefined);
    setSessionId("");
    setScreen(kind);
    setTemplate(null);
    setFields([]);
    setAnswers({});
    setSpokenAnswers({});
    setPendingTranslation(null);
    setTranslationBusy(false);
    setStep(0);
    setPaperTitle("");
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl("");
    setPreviewIsImage(false);
    setMessage("");
    setError("");
    setConfirmed(false);
    setValidation(null);
    setExtractedText("");
    setRecognized("");
    setPdfUrl("");
  };

  const beginTemplate = async (item: FormTemplate) => {
    answerTranslationAbortRef.current?.abort();
    answerTranslationAbortRef.current = null;
    stopActiveRecognition();
    setListening(false);
    if (sessionId) void api(`/api/forms/session/${sessionId}`, { method: "DELETE" }).catch(() => undefined);
    let session: { session_id: string };
    try {
      session = await api<{ session_id: string }>("/api/forms/session", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ form_id: item.id }),
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.noTemplate);
      return;
    }
    setSessionId(session.session_id);
    setTemplate(item);
    setFields(item.fields);
    setTranslatedFieldContent({});
    setFieldGuidanceUnavailable(false);
    setAnswers({});
    setSpokenAnswers({});
    setPendingTranslation(null);
    setTranslationBusy(false);
    setStep(0);
    const activeLanguage = languageRef.current;
    setMessage(activeLanguage === "te" ? COPY.te.ready : activeLanguage === "hi" ? HINDI_COPY.ready ?? COPY.en.ready : COPY.en.ready);
    setError("");
    setRecognized("");
    setScreen("form");
    voiceActivatedRef.current = mode === "voice";
    setPendingFormId("");
    setSearchResults([]);
  };

  const goToStep = (nextStep: number) => {
    setRecognized("");
    setError("");
    setStep(resolveVisibleStep(nextStep, answers, nextStep < step ? -1 : 1));
  };

  const setAnswer = (id: string, value: string) => {
    if (/\b(atm\s*pin|otp|cvv|password|passcode|security code|internet banking)\b/i.test(value)) {
      setError(t.privacy);
      return false;
    }
    setAnswers((previous) => ({ ...previous, [id]: value }));
    setValidation(null);
    if (sessionId && template?.fields.some((field) => field.id === id)) {
      void api(`/api/forms/session/${sessionId}/answer`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ field_id: id, value }),
      }).catch(() => undefined);
    }
    return true;
  };

  const setManualAnswer = (id: string, value: string) => {
    const accepted = setAnswer(id, value);
    if (accepted) {
      setSpokenAnswers((previous) => {
        if (!previous[id]) return previous;
        const next = { ...previous };
        delete next[id];
        return next;
      });
      setPendingTranslation((previous) => previous?.fieldId === id ? null : previous);
    }
    return accepted;
  };

  const fieldLabels = () => Object.fromEntries(fields.map((field) => [field.id, field.label]));

  const runtimeFieldTranslation = (field: Field) => {
    const translated = translatedFieldContent[field.id];
    if (!translated || translated.locale !== language) return undefined;
    return {
      label: translated.sourceLabel === field.label ? translated.label : undefined,
      explanation: translated.sourceExplanation === field.explanation ? translated.explanation : undefined,
    };
  };

  const fieldLabel = (field: Field) => {
    if (language === "en") return field.label;
    const localized = FIELD_PROMPTS[language][field.id] ?? FIELD_PROMPTS[language][localizedFallbackFieldId(field)];
    const stored = language === "te" ? field.label_te : field.label_hi;
    return stored || localized?.label || runtimeFieldTranslation(field)?.label || field.label;
  };

  const fieldLocalizationMissing = (field: Field) => {
    if (language === "en") return false;
    const localized = FIELD_PROMPTS[language][field.id] ?? FIELD_PROMPTS[language][localizedFallbackFieldId(field)];
    const labelStored = language === "te" ? field.label_te : field.label_hi;
    const explanationStored = language === "te" ? field.explanation_te : field.explanation_hi;
    const translated = runtimeFieldTranslation(field);
    return Boolean((field.label && !labelStored && !localized?.label && !translated?.label)
      || (field.explanation && !explanationStored && !localized?.explanation && !translated?.explanation));
  };

  const fieldGuidanceBusy = language !== "en"
    && ["form", "review"].includes(screen)
    && !fieldGuidanceUnavailable
    && fields.some(fieldLocalizationMissing);

  const fieldExplanation = (field: Field) => {
    if (language === "en") return field.explanation;
    const localized = FIELD_PROMPTS[language][field.id] ?? FIELD_PROMPTS[language][localizedFallbackFieldId(field)];
    const stored = language === "te" ? field.explanation_te : field.explanation_hi;
    const explanation = stored || localized?.explanation || runtimeFieldTranslation(field)?.explanation || field.explanation;
    if (field.id === "account_types_requested") {
      const glossary = language === "te"
        ? "NRE, NRO, FCNR(B) అనేవి NRI ఖాతా రకాలు. మీకు సరిపోయే ఎంపికపై సందేహం ఉంటే బ్యాంకును అడగండి."
        : "NRE, NRO और FCNR(B), NRI खाते के प्रकार हैं। कौन सा विकल्प चुनना है, इसमें संदेह हो तो बैंक से पूछें।";
      return [explanation, glossary].filter(Boolean).join(" ");
    }
    return explanation;
  };

  const fieldPrompt = (field: Field) => {
    if (language === "en") return `${field.label}. ${field.explanation ?? ""}`.trim();
    const instruction = language === "te" ? `దయచేసి ${fieldLabel(field)} చెప్పండి.` : `कृपया ${fieldLabel(field)} बताइए।`;
    const explanation = fieldExplanation(field);
    return `${instruction} ${explanation ?? ""}`.trim();
  };

  const localizedValidationReason = (reason: string) => {
    if (/valid email address/i.test(reason)) return language === "te" ? "సరైన ఈమెయిల్ చిరునామా నమోదు చేయండి." : language === "hi" ? "मान्य ईमेल पता दर्ज करें।" : reason;
    if (/phone number with at least 7 digits/i.test(reason)) return language === "te" ? "కనీసం 7 అంకెల ఫోన్ నంబర్ నమోదు చేయండి." : language === "hi" ? "कम से कम 7 अंकों का फ़ोन नंबर दर्ज करें।" : reason;
    if (/amount in words must match/i.test(reason)) return language === "te" ? "అక్షరాల్లోని మొత్తం, అంకెల్లోని మొత్తానికి సరిపోవాలి." : language === "hi" ? "शब्दों में लिखी राशि अंकों वाली राशि से मेल खानी चाहिए।" : reason;
    if (/recognizable amount in words/i.test(reason)) return language === "te" ? "అంకెల మొత్తంతో సరిపోల్చడానికి మొత్తాన్ని స్పష్టమైన ఇంగ్లీష్ పదాల్లో రాయండి." : language === "hi" ? "अंकों वाली राशि से मिलान के लिए राशि को स्पष्ट अंग्रेज़ी शब्दों में लिखें।" : reason;
    if (/cash denomination total plus cheque amounts/i.test(reason)) return language === "te" ? "మొత్తం, నగదు నోట్ల విలువ మరియు చెక్కుల మొత్తానికి సమానంగా ఉండాలి." : language === "hi" ? "कुल राशि नकद नोटों और चेकों की राशि के बराबर होनी चाहिए।" : reason;
    if (/positive amount using digits/i.test(reason)) return language === "te" ? "సానుకూల మొత్తాన్ని అంకెల్లో నమోదు చేయండి." : language === "hi" ? "सकारात्मक राशि अंकों में दर्ज करें।" : reason;
    if (/whole number of notes or coins/i.test(reason)) return language === "te" ? "నోట్లు లేదా నాణేల పూర్తి సంఖ్యను నమోదు చేయండి లేదా ఖాళీగా వదలండి." : language === "hi" ? "नोटों या सिक्कों की पूरी संख्या दर्ज करें या खाली छोड़ें।" : reason;
    if (/non-negative coin value/i.test(reason)) return language === "te" ? "నాణేల మొత్తం విలువను సున్నా లేదా అంతకంటే ఎక్కువ అంకెల్లో నమోదు చేయండి." : language === "hi" ? "सिक्कों का कुल मूल्य शून्य या उससे अधिक अंकों में दर्ज करें।" : reason;
    if (/cheque amount using digits/i.test(reason)) return language === "te" ? "చెక్కు మొత్తాన్ని అంకెల్లో నమోదు చేయండి." : language === "hi" ? "चेक की राशि अंकों में दर्ज करें।" : reason;
    return reason;
  };

  const formTitle = (id: string, english: string, telugu?: string, hindi?: string) =>
    language === "te" ? telugu || english : language === "hi" ? hindi || FORM_NAMES_HI[id] || english : english;

  const speak = async (text: string, speakLanguage: Language = language, retryAfterSpeech = false, cachePreview = false) => {
    if (voiceModeRef.current !== "voice" || voicePausedRef.current || !voiceActivatedRef.current) return;
    stopActiveRecognition();
    cancelBackendSpeechOutput();
    const requestId = ++speechRequestIdRef.current;
    speechOutputAbortRef.current?.abort();
    speechOutputAbortRef.current = null;
    const previousAudio = audioOutputRef.current;
    if (previousAudio) {
      previousAudio.onended = null;
      previousAudio.onerror = null;
      previousAudio.pause();
      if (previousAudio.src.startsWith("blob:")) URL.revokeObjectURL(previousAudio.src);
      audioOutputRef.current = null;
    }
    const previous = utteranceRef.current;
    if (previous) {
      previous.onend = null;
      previous.onerror = null;
      utteranceRef.current = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    const outputLocale = speakLanguage === "te" ? "te-IN" : speakLanguage === "hi" ? "hi-IN" : "en-IN";
    const localePrefix = outputLocale.toLowerCase().split("-")[0];
    const findVoice = () => {
      const available = window.speechSynthesis?.getVoices() ?? speechVoices;
      return available.find((voice) => voice.lang.toLowerCase() === outputLocale.toLowerCase())
        ?? available.find((voice) => voice.lang.toLowerCase().split("-")[0] === localePrefix);
    };
    // Telugu and Hindi use Azure Neural voices exclusively; browser voice
    // inventories vary by device and can silently provide the wrong accent.
    const requiresAzureVoice = speakLanguage !== "en";
    let matchingVoice: SpeechSynthesisVoice | undefined;
    if (!requiresAzureVoice && "speechSynthesis" in window) {
      matchingVoice = findVoice();
      // Voice lists are often populated asynchronously after voiceschanged. Give
      // the browser time to expose the selected language before using the
      // configured backend fallback or reporting that no voice is installed.
      for (let attempt = 0; !matchingVoice && attempt < 12; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
        if (requestId !== speechRequestIdRef.current) return;
        matchingVoice = findVoice();
      }
    }

    let service = backendSpeech;
    if ((requiresAzureVoice || !matchingVoice) && !service) {
      try {
        service = await api<BackendSpeechInfo>("/api/voice/diagnostics");
        setBackendSpeech(service);
      } catch { /* Local system voices can still speak without the optional provider. */ }
    }
    if (requestId !== speechRequestIdRef.current || voiceModeRef.current !== "voice" || voicePausedRef.current) return;

    const reportOutputUnavailable = (details: string) => {
      setSelectedOutputVoice("Unavailable");
      setLastSpeechError(details);
      const activeCopy = languageRef.current === "te" ? COPY.te : languageRef.current === "hi" ? { ...COPY.en, ...HINDI_COPY } : COPY.en;
      setError(activeCopy.speechOutputUnavailable);
      pauseVoiceMode();
      setRecognitionStatus("Speech output unavailable");
    };
    const finish = () => {
      if (requestId !== speechRequestIdRef.current) return;
      utteranceRef.current = null;
      setRecognitionStatus("Idle");
      if (voiceModeRef.current === "voice" && voiceActivatedRef.current && !voicePausedRef.current) {
        if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          if (retryAfterSpeech) scheduleAutoListenRef.current();
          else autoListenRef.current();
        }, 350);
      }
    };

    if (requiresAzureVoice || !matchingVoice) {
      if (service?.backend_speech_configured && service.backend_speech_output_locales.includes(outputLocale)) {
        try {
          setSelectedOutputVoice(`${service.backend_speech_provider} · ${outputLocale} · ${voiceGender}`);
          setRecognitionStatus("Speaking");
          const outputController = new AbortController();
          speechOutputAbortRef.current = outputController;
          const backendRequestId = typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
          speechBackendRequestRef.current = backendRequestId;
          const response = await fetch(`${API_URL}/api/voice/synthesize`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ locale: outputLocale, text, gender: voiceGender, cache_preview: cachePreview, request_id: backendRequestId }),
            signal: outputController.signal,
          });
          if (speechBackendRequestRef.current === backendRequestId) speechBackendRequestRef.current = null;
          if (speechOutputAbortRef.current === outputController) speechOutputAbortRef.current = null;
          if (!response.ok) throw new Error(`Speech output service returned HTTP ${response.status}.`);
          const audioUrl = URL.createObjectURL(await response.blob());
          if (requestId !== speechRequestIdRef.current || voiceModeRef.current !== "voice" || voicePausedRef.current) {
            URL.revokeObjectURL(audioUrl);
            return;
          }
          const audio = new Audio(audioUrl);
          audioOutputRef.current = audio;
          audio.onended = () => { URL.revokeObjectURL(audioUrl); audioOutputRef.current = null; finish(); };
          audio.onerror = () => {
            URL.revokeObjectURL(audioUrl);
            audioOutputRef.current = null;
            reportOutputUnavailable("The configured speech output provider could not play this response.");
          };
          await audio.play();
          return;
        } catch (caught) {
          speechOutputAbortRef.current = null;
          speechBackendRequestRef.current = null;
          if (requestId !== speechRequestIdRef.current) return;
          reportOutputUnavailable(caught instanceof Error ? caught.message : "Speech output failed.");
          return;
        }
      }
      const languageName = speakLanguage === "te" ? "Telugu" : speakLanguage === "hi" ? "Hindi" : "English (India)";
      reportOutputUnavailable(requiresAzureVoice
        ? `Azure Speech is not configured or does not report ${outputLocale} output. Configure the backend Azure Speech resource; browser voices are intentionally not used for ${languageName}.`
        : `No matching ${languageName} speech voice is installed and Azure Speech is not configured.`);
      return;
    }

    if (!("speechSynthesis" in window)) {
      reportOutputUnavailable("Browser speech output is unavailable and no configured backend voice is available.");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = outputLocale;
    utterance.voice = matchingVoice;
    setSelectedOutputVoice(`${matchingVoice.name} · ${matchingVoice.lang}`);
    setRecognitionStatus("Speaking");
    const finished = () => {
      if (utteranceRef.current !== utterance) return;
      finish();
    };
    utterance.onend = finished;
    utterance.onerror = (event) => {
      if (utteranceRef.current !== utterance) return;
      utteranceRef.current = null;
      const details = `Text-to-speech error: ${event.error || "unknown"} (${outputLocale}).`;
      reportOutputUnavailable(details);
    };
    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
  };

  const previewSelectedVoice = () => {
    const preview = language === "te"
      ? "నమస్కారం. మీ బ్యాంకింగ్ దరఖాస్తును నెమ్మదిగా, జాగ్రత్తగా పూర్తి చేయడంలో నేను మీకు సహాయం చేస్తాను."
      : language === "hi"
        ? "नमस्ते। मैं आपका बैंकिंग आवेदन आराम से और सावधानी से पूरा करने में आपकी मदद करूँगा।"
        : "Hello. I will help you complete your banking form carefully and at a comfortable pace.";
    void speak(preview, language, false, true);
  };

  const searchForForm = async (query: string, autoStart = false) => {
    const cleaned = query.trim();
    if (!cleaned) return;
    setSearchQuery(cleaned);
    setBusy(true);
    setError("");
    setAssistantMessage("");
    try {
      const result = await api<{ matched: boolean; results: FormSuggestion[] }>("/api/forms/search", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: normalizeSearchQuery(cleaned) }),
      });
      setSearchResults(result.results);
      setPendingFormId(result.results[0]?.id ?? "");
      const best = result.results[0];
      const response = result.matched && best
        ? language === "te"
          ? `${best.title_te}. ${best.purpose_te} ఇది నమూనా ఫారం మాత్రమే. కొనసాగించాలా?`
          : language === "hi"
            ? `${best.title_hi || FORM_NAMES_HI[best.id] || best.title}. ${best.purpose_hi || FORM_PURPOSES_HI[best.id] || "यह केवल एक डेमो फ़ॉर्म है।"} यह आधिकारिक बैंक फ़ॉर्म नहीं है।`
            : `I found ${best.title}. ${best.purpose} This is a demonstration form, not an official bank form. Would you like to continue?`
        : t.noMatch;
      if (autoStart && result.matched && best) {
        const selected = templates.find((item) => item.id === best.id);
        if (selected) {
          await beginTemplate(selected);
          return;
        }
      }
      setAssistantMessage(response);
      speak(response);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.noTemplate);
    } finally {
      setBusy(false);
    }
  };

  const startBackendListening = (onTranscript: (transcript: string) => void) => {
    if (voiceModeRef.current !== "voice" || voicePausedRef.current || !voiceActivatedRef.current || recognitionActiveRef.current || recognitionRef.current) return;
    const controller = new AbortController();
    backendCaptureAbortRef.current = controller;
    recognitionActiveRef.current = true;
    setListening(true);
    setRecognitionStatus(`Requesting microphone · ${locale}`);
    setLastSpeechError("");
    setError("");
    void (async () => {
      try {
        const recording = await recordSpeechWav(controller.signal, () => {
          setMicrophonePermission("granted");
          setRecognitionStatus(`Listening · Azure Speech ${locale}`);
        });
        if (controller.signal.aborted || backendCaptureAbortRef.current !== controller) return;
        setRecognitionStatus(`Recognizing · Azure Speech ${locale}`);
        const payload = new FormData();
        payload.append("audio", recording, "voice-answer.wav");
        const response = await fetch(`${API_URL}/api/voice/transcribe?locale=${encodeURIComponent(locale)}`, {
          method: "POST", body: payload, signal: controller.signal,
        });
        if (!response.ok) {
          const body = await response.json().catch(() => null) as { detail?: string } | null;
          throw new Error(body?.detail ?? `Speech recognition service returned HTTP ${response.status}.`);
        }
        const result = await response.json() as { text?: string; locale?: string };
        const transcript = result.text?.trim();
        if (!transcript) throw new Error("No speech was recognized. Please repeat your answer.");
        if (controller.signal.aborted || backendCaptureAbortRef.current !== controller) return;
        recognitionActiveRef.current = false;
        backendCaptureAbortRef.current = null;
        setListening(false);
        setRecognitionStatus(`Recognized · ${result.locale ?? locale}`);
        retryCountRef.current = 0;
        onTranscript(transcript);
      } catch (caught) {
        if (controller.signal.aborted || (caught instanceof DOMException && caught.name === "AbortError")) return;
        const details = caught instanceof Error ? caught.message : t.speechError;
        setLastSpeechError(details);
        recognitionActiveRef.current = false;
        if (backendCaptureAbortRef.current === controller) backendCaptureAbortRef.current = null;
        setListening(false);
        if (/(permission|notallowed|denied)/i.test(details)) {
          setMicrophonePermission("denied");
          setRecognitionStatus("Microphone permission denied");
          setError(t.micDenied);
          pauseVoiceMode();
        } else if (/no speech|timed out/i.test(details)) {
          setRecognitionStatus("No speech detected");
          setError(t.speechNoSpeech);
          void speak(t.speechNoSpeech, language, true);
        } else if (/language|locale.*not supported|supported speech locales/i.test(details)) {
          setRecognitionStatus(`Unsupported · ${locale}`);
          setError(t.languageUnsupported);
          pauseVoiceMode();
        } else if (/HTTP 4\d\d|HTTP 5\d\d|temporarily unavailable|not configured/i.test(details)) {
          setRecognitionStatus(`Speech service error · ${locale}`);
          setError(t.speechServiceUnavailable);
          pauseVoiceMode();
        } else if (/network|fetch failed|failed to fetch/i.test(details)) {
          setRecognitionStatus(`Network error · ${locale}`);
          setError(t.speechNetwork);
          scheduleAutoListenRef.current();
        } else {
          setRecognitionStatus(`Error · ${locale}`);
          setError(`${t.speechError} (${locale})`);
          console.warn("Backend speech recognition failed", { locale, error: details });
          scheduleAutoListenRef.current();
        }
      } finally {
        if (backendCaptureAbortRef.current === controller) {
          backendCaptureAbortRef.current = null;
          recognitionActiveRef.current = false;
          setListening(false);
        }
      }
    })();
  };

  const runWithBrowserLocaleCheck = (
    Recognition: RecognitionConstructor,
    beginBrowserRecognition: () => void,
    unsupported: () => void,
  ) => {
    if (typeof Recognition.available !== "function") {
      setBrowserLocaleSupport({ locale, status: "Not exposed by this browser" });
      beginBrowserRecognition();
      return;
    }
    const attempt = ++recognitionAttemptRef.current;
    recognitionActiveRef.current = true;
    setRecognitionStatus(`Checking browser support · ${locale}`);
    void Recognition.available({ langs: [locale], processLocally: false }).then((support) => {
      if (attempt !== recognitionAttemptRef.current || voiceModeRef.current !== "voice" || voicePausedRef.current) return;
      recognitionActiveRef.current = false;
      setBrowserLocaleSupport({ locale, status: support });
      if (support === "unavailable") unsupported();
      else beginBrowserRecognition();
    }).catch((caught: unknown) => {
      if (attempt !== recognitionAttemptRef.current || voiceModeRef.current !== "voice" || voicePausedRef.current) return;
      recognitionActiveRef.current = false;
      setBrowserLocaleSupport({ locale, status: "Unknown · availability check failed" });
      console.warn("Speech locale availability check failed", { locale, error: caught instanceof Error ? caught.name : "unknown" });
      beginBrowserRecognition();
    });
  };

  const reportBrowserLocaleUnavailable = () => {
    setLastSpeechError(`language-not-supported (${locale}) · browser reports unavailable`);
    setRecognitionStatus(`Unsupported · ${locale}`);
    setError(t.languageUnsupported);
    pauseVoiceMode();
  };

  const startCommandListening = () => {
    if (voiceModeRef.current !== "voice" || voicePausedRef.current || !voiceActivatedRef.current || recognitionActiveRef.current || recognitionRef.current) return;
    if (!["home", "online", "paper", "form", "review"].includes(screenRef.current)) return;
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      if (backendSpeech?.backend_speech_configured) {
        startBackendListening((transcript) => {
          setSearchQuery(transcript);
          const handled = processVoiceCommand(transcript);
          if (!handled) { setAssistantMessage(transcript); void searchForForm(transcript); }
        });
      } else {
        setError(t.unavailable);
        setLastSpeechError("SpeechRecognition and webkitSpeechRecognition are not available; configure Azure Speech for backend recognition.");
        setRecognitionStatus("Unavailable");
        voicePausedRef.current = true;
        setVoicePaused(true);
      }
      return;
    }
    if (backendSpeech?.backend_speech_configured && (language !== "en" || !browserRecognitionAvailable)) {
      startBackendListening((transcript) => {
        setSearchQuery(transcript);
        const handled = processVoiceCommand(transcript);
        if (!handled) { setAssistantMessage(transcript); void searchForForm(transcript); }
      });
      return;
    }
    const beginBrowserRecognition = () => {
    try {
      stopSpeechOutput();
      const recognition = new Recognition();
      recognition.lang = locale;
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 3;
      let completed = false;
      let recoverableFailure = false;
      recognitionRef.current = recognition;
      recognitionActiveRef.current = true;
      recognition.onstart = () => {
        if (recognitionRef.current !== recognition) return;
        setListening(true);
        setMicrophonePermission("granted");
        setRecognitionStatus(`Listening · Web Speech ${locale}`);
        setError("");
        setAssistantMessage(t.commandListening);
      };
      recognition.onresult = (event) => {
        if (recognitionRef.current !== recognition) return;
        const transcript = Array.from(event.results).map((result) => preferredSpeechTranscript(result, language)).join(" ").trim();
        if (!transcript) return;
        completed = true;
        retryCountRef.current = 0;
        setSearchQuery(transcript);
        const handled = processVoiceCommand(transcript);
        completed = true;
        if (!handled && mode === "manual") speak(t.commandHelp);
        try { recognition.stop(); } catch { /* Recognition may already be ending. */ }
      };
      recognition.onerror = (event) => {
        if (recognitionRef.current !== recognition) return;
        recoverableFailure = true;
        setLastSpeechError(`${event.error}${event.message ? ` · ${event.message}` : ""} (${locale})`);
        setRecognitionStatus(`Error · ${event.error}`);
        if (event.error === "not-allowed") {
          setMicrophonePermission("denied");
          setError(t.micDenied);
          pauseVoiceMode();
        } else if (event.error === "no-speech") {
          recoverableFailure = true;
          setError(t.speechNoSpeech);
          speak(t.speechNoSpeech, language, true);
        }
        else if (event.error === "network") setError(t.speechNetwork);
        else if (event.error === "language-not-supported") { setError(t.languageUnsupported); pauseVoiceMode(); }
        else if (event.error === "service-not-allowed") { setError(t.speechServiceUnavailable); pauseVoiceMode(); }
        else if (event.error === "audio-capture") { setError(t.speechAudio); pauseVoiceMode(); }
        else if (event.error !== "aborted") setError(`${t.speechError} (${event.error})`);
      };
      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        recognitionRef.current = null;
        recognitionActiveRef.current = false;
        setListening(false);
        setRecognitionStatus(voiceModeRef.current === "manual" ? "Manual mode · off" : "Idle");
        if (!completed && !recoverableFailure) {
          setError(t.speechNoSpeech);
          speak(t.speechNoSpeech, language, true);
        } else if (!completed || voiceModeRef.current === "manual") scheduleAutoListenRef.current();
        else if (!utteranceRef.current && !voicePausedRef.current) scheduleAutoListenRef.current();
      };
      setError("");
      recognition.start();
    } catch (caught) {
      recognitionRef.current = null;
      recognitionActiveRef.current = false;
      setListening(false);
      const errorName = caught instanceof DOMException ? caught.name
        : caught && typeof caught === "object" && "name" in caught ? String(caught.name)
          : caught instanceof Error ? caught.name : "UnknownError";
      const rawMessage = caught instanceof Error ? caught.message : String(caught);
      const details = errorName === "NotAllowedError" || errorName === "SecurityError" ? t.micDenied
        : errorName === "NotSupportedError" ? t.languageUnsupported
          : errorName === "InvalidStateError" ? t.recognitionStateError
            : errorName === "NotFoundError" || errorName === "OverconstrainedError" ? t.speechAudio
              : errorName === "NetworkError" ? t.speechNetwork : `${t.speechError} (${errorName})`;
      setLastSpeechError(`${errorName}: ${rawMessage} (${locale})`);
      setRecognitionStatus(`Error · ${locale}`);
      setError(details);
      console.warn("Web Speech recognition start failed", { locale, errorName });
      if (["NotAllowedError", "SecurityError", "NotSupportedError", "InvalidStateError", "NotFoundError", "OverconstrainedError"].includes(errorName)) pauseVoiceMode();
      else scheduleAutoListenRef.current();
    }
    };
    const commandFallback = () => {
      if (backendSpeech?.backend_speech_configured) {
        startBackendListening((transcript) => {
          setSearchQuery(transcript);
          const handled = processVoiceCommand(transcript);
          if (!handled) { setAssistantMessage(transcript); void searchForForm(transcript); }
        });
      } else reportBrowserLocaleUnavailable();
    };
    runWithBrowserLocaleCheck(Recognition, beginBrowserRecognition, commandFallback);
  };

  const cancelCurrentForm = (keepVoiceActive = false) => {
    answerTranslationAbortRef.current?.abort();
    answerTranslationAbortRef.current = null;
    setTranslationBusy(false);
    if (keepVoiceActive) {
      voiceActivatedRef.current = true;
      voicePausedRef.current = false;
      setVoicePaused(false);
      stopActiveRecognition();
    } else {
      voiceActivatedRef.current = false;
      pauseVoiceMode();
    }
    if (sessionId) void api(`/api/forms/session/${sessionId}`, { method: "DELETE" }).catch(() => undefined);
    setSessionId("");
    setTemplate(null);
    setFields([]);
    setAnswers({});
    setSpokenAnswers({});
    setPendingTranslation(null);
    setStep(0);
    setConfirmed(false);
    setScreen("home");
    setAssistantMessage(t.sessionPaused);
    speak(t.sessionPaused);
  };

  const changeLanguage = (nextLanguage: Language) => {
    answerTranslationAbortRef.current?.abort();
    answerTranslationAbortRef.current = null;
    setTranslationBusy(false);
    stopActiveRecognition();
    stopSpeechOutput();
    setError("");
    setLastSpeechError("");
    setTranslatedFieldContent({});
    setFieldGuidanceUnavailable(false);
    setLanguage(nextLanguage);
  };

  const findField = (phrase: string) => {
    const targetPhrase = phrase.toLocaleLowerCase();
    return fields.find((field) => {
      const searchable = `${field.id} ${field.label} ${field.label_te ?? ""} ${field.label_hi ?? ""} ${FIELD_PROMPTS.te[field.id]?.label ?? ""} ${FIELD_PROMPTS.hi[field.id]?.label ?? ""}`.toLocaleLowerCase();
      return searchable.includes(targetPhrase)
        || (/(mobile|phone|ఫోన్|మొబైల్|फ़ोन|फोन|मोबाइल)/i.test(targetPhrase) && /(phone|mobile|contact|ఫోన్)/i.test(searchable))
        || (/(address|చిరునామా|पता)/i.test(targetPhrase) && /(address|చిరునామా|पता)/i.test(searchable))
        || (/(name|పేరు|नाम)/i.test(targetPhrase) && /(name|పేరు|नाम)/i.test(searchable));
    });
  };

  const translationConfirmationPrompt = (pending: PendingAnswerConfirmation) => {
    if (language === "te") {
      if (pending.reason === "official_spelling") return `మీరు చెప్పిన పేరు ${pending.englishValue} అని ఇంగ్లీష్‌లో రాశాను. పాస్‌పోర్టులో ఉన్న స్పెల్లింగ్ ఇదేనా? అవును లేదా కాదు అని చెప్పండి.`;
      if (pending.reason === "address_review") return `మీ చిరునామాను ఇంగ్లీష్‌లో ఇలా రాశాను: ${pending.englishValue}. ఇంటి నంబర్ మరియు ప్రాంతం పేర్లు సరిగ్గా ఉన్నాయా? అవును లేదా సవరించండి అని చెప్పండి.`;
      if (pending.reason === "identifier") return `గుర్తింపు లేదా ఖాతా నంబర్ ${pending.englishValue} అని నమోదు చేశాను. ప్రతి అంకె సరిగ్గా ఉందా? అవును లేదా కాదు అని చెప్పండి.`;
      return `ఇంగ్లీష్ ఫారంలో ${pending.englishValue} అని నమోదు చేయబోతున్నాను. ఇది సరైన తేదీనా? అవును లేదా సవరించండి అని చెప్పండి.`;
    }
    if (language === "hi") {
      if (pending.reason === "official_spelling") return `आपके बताए नाम को अंग्रेज़ी में ${pending.englishValue} लिखा है। क्या पासपोर्ट पर यही स्पेलिंग है? हाँ या नहीं कहें।`;
      if (pending.reason === "address_review") return `आपका पता अंग्रेज़ी में ${pending.englishValue} लिखा है। घर का नंबर और जगह का नाम जाँचें। सही हो तो हाँ, वरना सुधार बताएँ।`;
      if (pending.reason === "identifier") return `खाता या पहचान नंबर ${pending.englishValue} लिखा है। हर अंक सही है? हाँ या नहीं कहें।`;
      return `अंग्रेज़ी फ़ॉर्म में ${pending.englishValue} दर्ज होगा। क्या यह तारीख सही है? हाँ कहें या सुधार बताएँ।`;
    }
    return `The English form value is ${pending.englishValue}. Please confirm it or say the correction.`;
  };

  const acceptPendingTranslation = (pending = pendingTranslation) => {
    if (!pending || !setAnswer(pending.fieldId, pending.englishValue)) return;
    setSpokenAnswers((previous) => ({ ...previous, [pending.fieldId]: pending.sourceText }));
    setRecognized(pending.sourceText);
    setPendingTranslation(null);
    const updatedAnswers = { ...answers, [pending.fieldId]: pending.englishValue };
    if (returnToReviewAfterCorrectionRef.current) {
      returnToReviewAfterCorrectionRef.current = false;
      setScreen("review");
      window.setTimeout(() => reviewAnswersRef.current(), 0);
    } else if (pending.advanceAfterConfirm) {
      const nextStep = resolveVisibleStep(pending.fieldStep + 1, updatedAnswers, 1);
      if (nextStep > pending.fieldStep) setStep(nextStep);
      else window.setTimeout(() => reviewAnswersRef.current(), 0);
    } else {
      setStep(pending.resumeStep);
    }
  };

  const submitSpokenAnswer = async (
    sourceText: string,
    field: Field,
    fieldStep: number,
    options: { resumeStep?: number; advanceAfterConfirm?: boolean; advanceAfterApply?: boolean } = {},
  ) => {
    const cleanedAnswer = normalizeSpokenAnswer(sourceText, field, language);
    setRecognized(sourceText);
    setError("");
    let converted: { value: string; needs_confirmation: boolean; confirmation_reason: string | null };
    if (language === "en") {
      converted = { value: cleanedAnswer || sourceText, needs_confirmation: false, confirmation_reason: null };
    } else {
      answerTranslationAbortRef.current?.abort();
      const controller = new AbortController();
      answerTranslationAbortRef.current = controller;
      setTranslationBusy(true);
      try {
        converted = await api<typeof converted>("/api/voice/translate-answer", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
          body: JSON.stringify({
            locale: language === "te" ? "te-IN" : "hi-IN",
            field_id: field.id,
            field_label: field.label,
            field_type: field.type,
            text: cleanedAnswer || sourceText,
          }),
        });
        if (controller.signal.aborted || answerTranslationAbortRef.current !== controller) return;
      } catch (caught) {
        if (controller.signal.aborted || (caught instanceof DOMException && caught.name === "AbortError")) return;
        const message = language === "te"
          ? "ఈ సమాధానాన్ని ఇంగ్లీష్ ఫారంలోకి మార్చలేకపోయాను. సేవ సిద్ధమైన తర్వాత మళ్లీ చెప్పండి. మీ సమాధానం ఇంకా సేవ్ కాలేదు."
          : "इस जवाब को अंग्रेज़ी फ़ॉर्म में बदल नहीं पाए। अनुवाद सेवा उपलब्ध होने पर फिर से बोलें। आपका जवाब अभी सेव नहीं हुआ है।";
        console.warn("Spoken answer translation failed", caught);
        setError(message);
        setPendingTranslation(null);
        if (voiceModeRef.current === "voice") void speak(message, language, true);
        return;
      } finally {
        if (answerTranslationAbortRef.current === controller) {
          answerTranslationAbortRef.current = null;
          setTranslationBusy(false);
        }
      }
    }

    const resumeStep = options.resumeStep ?? fieldStep;
    const advanceAfterApply = options.advanceAfterApply ?? true;
    if (converted.needs_confirmation) {
      const pending: PendingAnswerConfirmation = {
        fieldId: field.id,
        fieldStep,
        resumeStep,
        sourceText,
        englishValue: converted.value,
        reason: converted.confirmation_reason ?? "date_review",
        awaitingCorrection: false,
        advanceAfterConfirm: options.advanceAfterConfirm ?? advanceAfterApply,
      };
      setPendingTranslation(pending);
      void speak(translationConfirmationPrompt(pending), language);
      return;
    }

    if (!setAnswer(field.id, converted.value)) {
      void speak(t.privacy);
      return;
    }
    setSpokenAnswers((previous) => ({ ...previous, [field.id]: sourceText }));
    if (returnToReviewAfterCorrectionRef.current) {
      returnToReviewAfterCorrectionRef.current = false;
      setScreen("review");
      window.setTimeout(() => reviewAnswersRef.current(), 0);
    } else if (advanceAfterApply) {
      const updatedAnswers = { ...answers, [field.id]: converted.value };
      const nextStep = resolveVisibleStep(fieldStep + 1, updatedAnswers, 1);
      if (nextStep > fieldStep) setStep(nextStep);
      else window.setTimeout(() => reviewAnswersRef.current(), 0);
    } else {
      setStep(resumeStep);
    }
  };

  const handlePendingTranslationTranscript = async (transcript: string) => {
    const pending = pendingTranslation;
    if (!pending) return false;
    const answer = transcript.trim();
    const affirmative = /^(?:yes|yeah|correct|that is right|हाँ|हां|हाँजी|ठीक है|అవును|అవునండి|సరే)(?:[\s.!?,।]|$)/i.test(answer);
    const negative = /^(?:no|nope|नहीं|नही|కాదు|వద్దు|లేదు)(?:[\s.!?,।]|$)/i.test(answer);
    if (affirmative) {
      acceptPendingTranslation(pending);
      return true;
    }
    if (negative && !pending.awaitingCorrection) {
      const updated = { ...pending, awaitingCorrection: true };
      setPendingTranslation(updated);
      const prompt = language === "te"
        ? "సరైన ఇంగ్లీష్ స్పెల్లింగ్ లేదా విలువ చెప్పండి. అవసరమైతే అక్షరాలుగా చెప్పండి."
        : language === "hi"
          ? "सही अंग्रेज़ी स्पेलिंग या मान बताएँ। ज़रूरत हो तो अक्षर बोलकर बताएँ।"
          : "Please say the correct English spelling or value.";
      void speak(prompt, language);
      return true;
    }
    if (pending.awaitingCorrection) {
      if (/[A-Za-z]/.test(answer)) {
        const corrected = { ...pending, englishValue: answer.replace(/[।.!?]+$/g, "").trim(), sourceText: pending.sourceText, awaitingCorrection: false };
        setPendingTranslation(corrected);
        void speak(translationConfirmationPrompt(corrected), language);
      } else {
        const field = fields.find((item) => item.id === pending.fieldId);
        if (field) {
          setPendingTranslation(null);
          void submitSpokenAnswer(answer, field, pending.fieldStep, {
            resumeStep: pending.resumeStep,
            advanceAfterConfirm: pending.advanceAfterConfirm,
            advanceAfterApply: false,
          });
        }
      }
      return true;
    }
    void speak(translationConfirmationPrompt(pending), language);
    return true;
  };

  const speakReviewSummary = (currentValidation = validation) => {
    const formName = template ? formTitle(template.id, template.title, template.title_te, template.title_hi) : paperTitle || t.paper;
    const purpose = template
      ? language === "te" ? template.purpose_te || "ఈ ఫారం మీ వివరాలను సిద్ధం చేయడానికి ఉపయోగపడుతుంది."
        : language === "hi" ? template.purpose_hi || FORM_PURPOSES_HI[template.id] || template.purpose || "यह फ़ॉर्म आपकी जानकारी तैयार करने के लिए है।"
          : template.purpose || "This form prepares your information for review."
      : language === "te" ? "మీరు అప్‌లోడ్ చేసిన పేపర్ ఫారం."
        : language === "hi" ? "आपके अपलोड किए गए कागज़ी फ़ॉर्म की जानकारी।" : "Your uploaded paper form.";
    const lines = fields.map((field) => {
      const label = fieldLabel(field);
      const value = answers[field.id]?.trim() || (language === "hi" ? "खाली" : language === "te" ? "ఖాళీ" : "empty");
      const source = spokenAnswers[field.id];
      if (!source || language === "en") return `${label}: ${value}`;
      const sourceLabel = language === "te" ? "మీరు చెప్పినది" : "आपने कहा";
      const formLabel = language === "te" ? "ఇంగ్లీష్ ఫారం విలువ" : "अंग्रेज़ी फ़ॉर्म मान";
      return `${label}. ${sourceLabel}: ${source}. ${formLabel}: ${value}`;
    });
    const missing = currentValidation?.missing_fields.map(({ id }) => {
      const field = fields.find((item) => item.id === id);
      return field ? fieldLabel(field) : id;
    }) ?? [];
    const invalid = currentValidation?.invalid_fields.map(({ id, reason }) => `${fields.find((item) => item.id === id) ? fieldLabel(fields.find((item) => item.id === id)!) : id}: ${localizedValidationReason(reason)}`) ?? [];
    const issues = [...missing.map((label) => `${label}: ${language === "te" ? "తప్పనిసరి సమాచారం లేదు" : language === "hi" ? "ज़रूरी जानकारी अधूरी है" : "required information is missing"}`), ...invalid];
    const intro = currentValidation?.valid === false
      ? language === "te" ? "మీ ఫారం వివరాలు ఇవి. దయచేసి పరిశీలించి లోపాలను సరిచేయండి."
        : language === "hi" ? "आपके फ़ॉर्म का विवरण यह है। कृपया जाँचें और अधूरी जानकारी ठीक करें।"
          : "Here are your form details. Please review them and correct the items that need attention."
      : t.reviewIntro;
    const parts = [intro, `${language === "te" ? "ఫారం" : language === "hi" ? "फ़ॉर्म" : "Form"}: ${formName}`, `${language === "te" ? "ఉద్దేశ్యం" : language === "hi" ? "उद्देश्य" : "Purpose"}: ${purpose}`, ...lines];
    if (issues.length) parts.push(`${language === "te" ? "సరిచేయాల్సినవి" : language === "hi" ? "सुधार की ज़रूरत" : "Needs attention"}: ${issues.join(". ")}`, t.missingReview);
    else parts.push(t.confirmSubmission);
    speak(parts.join(". "));
  };

  const processVoiceCommand = (rawCommand: string): boolean => {
    if (voiceModeRef.current !== "voice") return false;
    const rawVoiceCommand = rawCommand.trim().replace(/[.!?।]+$/g, "");
    const command = rawVoiceCommand.toLocaleLowerCase();
    if (!command) return false;

    const requestedLanguage = languageCommand(command);
    const continueVoice = /(continue in voice|switch to voice|resume voice|వాయిస్ మోడ్|వాయిస్‌లో కొనసాగించు|वॉइस मोड|आवाज़ मोड|वॉइस में जारी)/i.test(command);
    if (/^(stop listening|pause voice|ఆపు|వినడం ఆపు|సునना रोकें|सुनना रोकें)$/i.test(command)) {
      pauseVoiceMode();
      return true;
    }
    if (mode === "manual") {
      if (continueVoice || requestedLanguage) {
        if (requestedLanguage) changeLanguage(requestedLanguage);
        resumeVoiceMode();
        return true;
      }
      return false;
    }
    if (requestedLanguage) {
      changeLanguage(requestedLanguage);
      return true;
    }

    if (/(switch to manual|manual mode|మాన్యువల్ మోడ్|మాన్యువల్‌గా|मैन्युअल मोड|लिखकर भरना)/i.test(command)) {
      switchToManualMode();
      return true;
    }

    if (/(open paper form|paper form assistance|కాగితపు ఫారం|పేపర్ ఫారం|कागज़ी फ़ॉर्म|कागज का फ़ॉर्म)/i.test(command)) {
      openWorkflow("paper");
      speak(language === "hi" ? "कागज़ी फ़ॉर्म पढ़ने के लिए PDF या तस्वीर चुनें।" : language === "te" ? "పేపర్ ఫారాన్ని చదవడానికి PDF లేదా చిత్రాన్ని ఎంచుకోండి." : "Choose the PDF or image for paper form assistance.");
      return true;
    }
    if (/(open online form|online form assistance|ఆన్‌లైన్ ఫారం|ఆన్‌లైన్ ఫారం సహాయం|ऑनलाइन फ़ॉर्म)/i.test(command)) {
      openWorkflow("online");
      speak(language === "hi" ? "बताइए आपको कौन-सा फ़ॉर्म चाहिए।" : language === "te" ? "మీకు ఏ ఫారం కావాలో చెప్పండి." : "Tell me which form you need.");
      return true;
    }

    if (screen !== "review" && (/^(cancel|रद्द करें|రద్దు)$/i.test(command) || /(cancel (this )?(application|form|process)|start over|రద్దు|ప్రక్రియ ఆపు|आवेदन रद्द|फ़ॉर्म रद्द|रद्द करें|फिर से शुरू)/i.test(command))) {
      cancelCurrentForm(true);
      return true;
    }

    if (screen === "form") {
      if (/^(pause|stop listening|ఆపు|వినడం ఆపు|सुनना रोकें)$/i.test(command)) {
        pauseVoiceMode();
        return true;
      }
      if (/(show|review|completed form|my answers|చూపించు|సరిచూడండి|పూర్తి చేసిన ఫారం|जवाब दिखाएँ|जानकारी दिखाएँ|जाँचें)/i.test(command)) {
        reviewAnswersRef.current();
        return true;
      }
      if (/(generate|create|make).*(pdf|draft)|PDF.*(बनाएँ|बनाओ)|PDF.*(సృష్టించు|తయారు)/i.test(command)) {
        reviewAnswersRef.current();
        return true;
      }
      if (/^(?:(?:go\s+to|go)\s+)?(?:the\s+)?(?:back|previous|last question)|^(వెనక్కి|మునుపటి|మునుపటి ప్రశ్న)|^(पीछे|वापस|पिछला(?: सवाल| प्रश्न)?)/i.test(command)) {
        goToStep(Math.max(0, step - 1));
        return true;
      }
      if (/(repeat|say that again|మళ్లీ చెప్పు|మళ్ళీ|మళ్లీ ప్రశ్న|दोहराएँ|फिर से बोलें|प्रश्न दोहराएँ)/i.test(command)) {
        askQuestionRef.current();
        return true;
      }
      if (/(skip|దాటవేయి|వదిలేయి|छोड़ें|छोड़ दो|छोड़ दीजिए)/i.test(command)) {
        if (currentField?.required) {
          speak(language === "hi" ? "यह ज़रूरी जानकारी है। कृपया इसका जवाब दें।" : language === "te" ? "ఇది తప్పనిసరి సమాచారం. దయచేసి సమాధానం చెప్పండి." : "This field is required. Please answer it.");
        } else {
          const nextStep = resolveVisibleStep(step + 1, answers, 1);
          if (nextStep > step) setStep(nextStep);
          else reviewAnswersRef.current();
        }
        return true;
      }
      if (/^(?:(?:go\s+to|go)\s+)?(?:the\s+)?next(?:\s+(?:question|field))?|continue|తదుపరి|ముందుకు|అగला|अगला(?: सवाल| प्रश्न)?|आगे(?: बढ़ें)?$/i.test(command)) {
        const nextStep = resolveVisibleStep(step + 1, answers, 1);
        if (nextStep > step) setStep(nextStep);
        else reviewAnswersRef.current();
        return true;
      }
      const correction = rawVoiceCommand.match(/^(?:actually\s+)?(?:change|correct|update)\s+(?:my\s+)?(.+?)\s+to\s+(.+)$/i)
        ?? rawVoiceCommand.match(/^(?:मेरा|मेरी)\s*(नाम|पता|फोन नंबर)\s*(?:बदलें|बदलकर|है)\s*(.+)$/i)
        ?? rawVoiceCommand.match(/^నా\s*(పేరు|చిరునామా|ఫోన్ నంబర్)\s*(?:మార్చు|సరిచేయి|ఇలా)\s*(.+)$/i);
      if (correction) {
        const target = findField(correction[1]);
        if (target) {
          const replacement = correction[2].replace(/^(?:to|है|గా)\s*/i, "").trim();
          const targetStep = fields.findIndex((field) => field.id === target.id);
          if (targetStep >= 0) {
            const resumeStep = step;
            setStep(targetStep);
            void submitSpokenAnswer(replacement, target, targetStep, {
              resumeStep,
              advanceAfterConfirm: targetStep === resumeStep,
              advanceAfterApply: targetStep === resumeStep,
            });
          }
          return true;
        }
      }
      const correctionTarget = rawCommand.match(/^(?:correct|change|edit)\s+(?:my\s+)?(.+)$/i)
        ?? rawCommand.match(/^(?:मेरा|मेरी)\s*(नाम|पता|फोन नंबर)\s*(?:सुधारना|बदलना)\s*$/i)
        ?? rawCommand.match(/^నా\s*(పేరు|చిరునామా|ఫోన్ నంబర్)\s*(?:సరిచేయాలి|మార్చాలి)$/i);
      if (correctionTarget) {
        const index = fields.findIndex((field) => field.id === findField(correctionTarget[1])?.id);
        if (index >= 0) setStep(index);
        return true;
      }
      return false;
    }

    if (screen === "review") {
      if (/(cancel|don't submit|do not submit|wait|వద్దు|సబ్మిట్ చేయవద్దు|రద్దు|नहीं|रुकें|जमा न करें|रद्द)/i.test(command)) {
        setConfirmed(false);
        speak(language === "te" ? "సరే. పంపించడం రద్దు చేశాను. మీ వివరాలు డ్రాఫ్ట్‌గా అలాగే ఉన్నాయి." : language === "hi" ? "ठीक है। जमा करना रोक दिया है। आपकी जानकारी ड्राफ़्ट के रूप में सुरक्षित है।" : "Okay. Submission is cancelled. Your information remains here as a draft.");
        return true;
      }
      if (/^(?:no|no thanks|wait|not yet|వద్దు|ఆగండి|ఇంకా వద్దు|नहीं|रुकिए|अभी नहीं)$/i.test(command)) {
        speak(language === "te" ? "సరే. మీ ఫారం అలాగే ఉంటుంది. మార్చాలనుకున్న వివరాన్ని చెప్పండి లేదా వెనక్కి వెళ్లి సవరించండి." : language === "hi" ? "ठीक है। फ़ॉर्म यहीं रहेगा। जिस जानकारी को बदलना है, उसका नाम बताएँ या वापस जाकर संपादित करें।" : "Okay. I will keep the form here. Tell me which detail to correct, or say go back and edit.");
        return true;
      }
      if (/(?:read|say|repeat|show).*(?:my )?(?:details|answers|information|form)|(?:details|answers).*(?:again|read)|మళ్లీ.*(?:వివరాలు|చదవండి)|వివరాలు.*మళ్లీ|(?:जवाब|जानकारी|विवरण).*(?:फिर से|दोबारा|पढ़ें)/i.test(command)) {
        speakReviewSummary();
        return true;
      }
      const spokenTarget = rawCommand.match(/(?:my\s+)?(.+?)\s+(?:is incorrect|is wrong|is not correct|गलत है)/i)
        ?? rawCommand.match(/నా\s*(పేరు|చిరునామా|ఫోన్ నంబర్)\s*(?:తప్పుగా ఉంది|తప్పు|సరిగ్గా లేదు)/i)
        ?? rawCommand.match(/मेरा\s*(नाम|पता|फ़ोन नंबर|फोन नंबर)\s*(?:गलत है|सही नहीं है)/i);
      const correctionTarget = command.match(/^(?:correct|change|edit)\s+(?:my\s+)?(.+)$/i)
        ?? command.match(/^(?:मेरा|मेरी)\s*(नाम|पता|फ़ोन नंबर|फोन नंबर)\s*(?:सुधारें|बदलें|ठीक करें)$/i)
        ?? command.match(/^నా\s*(పేరు|చిరునామా|ఫోన్ నంబర్)\s*(?:సరిచేయండి|సరిచేయాలి|మార్చండి)$/i);
      if (spokenTarget || correctionTarget) {
        const target = findField((spokenTarget ?? correctionTarget)![1]);
        const index = target ? fields.findIndex((field) => field.id === target.id) : -1;
        if (index >= 0) {
          returnToReviewAfterCorrectionRef.current = true;
          setConfirmed(false);
          setScreen("form");
          setStep(index);
        } else speak(language === "te" ? "ఆ వివరాన్ని గుర్తించలేకపోయాను. పేరు, చిరునామా లేదా ఫోన్ నంబర్ చెప్పండి." : language === "hi" ? "उस जानकारी को पहचान नहीं पाया/पाई। नाम, पता या फ़ोन नंबर बताइए।" : "I could not identify that field. Please say name, address, or phone number.");
        return true;
      }
      if (/(go back and edit|edit answers|back to form|ఫారానికి తిరిగి|వెనక్కి వెళ్లి సవరించు|फ़ॉर्म पर वापस|वापस जाकर बदलें)/i.test(command)) {
        returnToReviewAfterCorrectionRef.current = true;
        setConfirmed(false);
        setStep(Math.max(0, fields.length - 1));
        setScreen("form");
        return true;
      }
      if (/^(yes|yes[, ]+submit(?: it| my form)?|i confirm|confirmed|submit my form|submit the form|everything is correct(?:[, .]+submit)?|all details are correct(?:[, .]+submit)?|हाँ(?:[, ]+(?:जमा|सबमिट)(?: करें| कर दें)?)?|मैं पुष्टि करता|मैं पुष्टि करती|सब जानकारी सही है(?:[, .]+जमा करें)?|सभी विवरण सही हैं.*(?:जमा|सबमिट)|అవును(?:[, ]+(?:సబ్మిట్|పంపించండి))?|అన్ని వివరాలు సరిగ్గా ఉన్నాయి(?:.*(?:సబ్మిట్ చేయండి|పంపించండి))?|వివరాలన్నీ సరిగ్గా ఉన్నాయి.*(?:సబ్మిట్ చేయండి|పంపించండి))$/i.test(command)) {
        if (validation && (validation.missing_fields.length > 0 || validation.invalid_fields.length > 0)) speakReviewSummary();
        else {
          setConfirmed(true);
          createPdfRef.current(true);
        }
        return true;
      }
      if (/(generate|create|make|download).*(pdf|draft)|PDF.*(बनाएँ|बनाओ)|PDF.*(సృష్టించు|తయారు)/i.test(command)) {
        if (!confirmed) speak(language === "te" ? "ముందుగా అన్ని వివరాలు సరిగ్గా ఉన్నాయని నిర్ధారించండి. ఆ తర్వాత డ్రాఫ్ట్ PDF తయారు చేస్తాను." : language === "hi" ? "पहले पुष्टि करें कि सभी जानकारी सही है। फिर मैं ड्राफ़्ट PDF बनाऊँगा/बनाऊँगी।" : "Please confirm that all details are correct first. Then I can prepare the draft PDF.");
        else createPdfRef.current(true);
        return true;
      }
      if (/(edit|change|back to form|మార్చు|ఫారానికి తిరిగి|बदलें|फ़ॉर्म पर वापस)/i.test(command)) {
        setScreen("form");
        return true;
      }
      if (/(show|read|review|సారాంశం|చదవండి|बताएँ|पढ़ें|जवाब सुनाएँ)/i.test(command)) {
        speakReviewSummary();
        return true;
      }
      return false;
    }

    if (screen === "paper") {
      if (/(back|home|వెనక్కి|హోమ్|वापस|होम)/i.test(command)) {
        setScreen("home");
        return true;
      }
      speak(language === "hi" ? "इस ब्राउज़र में फ़ाइल चुनने के लिए आपको स्क्रीन पर PDF या तस्वीर चुननी होगी।" : language === "te" ? "ఫైల్ ఎంచుకోవడానికి స్క్రీన్‌పై PDF లేదా చిత్రాన్ని ఎంచుకోవాలి." : "Choose the PDF or image on screen. Browsers require a user action to select a local file.");
      return true;
    }

    if (["home", "online"].includes(screen) && pendingFormId && /^(yes|yeah|okay|ok|అవును|సరే|हाँ|हाँ जारी रखें|ठीक है)/i.test(command)) {
      const selected = templates.find((item) => item.id === pendingFormId);
      if (selected) void beginTemplate(selected);
      return Boolean(selected);
    }
    if (["home", "online"].includes(screen) && pendingFormId && /^(no|వద్దు|కాదు|नहीं)/i.test(command)) {
      setPendingFormId("");
      setAssistantMessage(t.sessionPaused);
      speak(t.sessionPaused);
      return true;
    }
    if (screen === "home" || screen === "online") {
      void searchForForm(rawCommand, true);
      return true;
    }
    return false;
  };

  const askQuestion = () => {
    if (pendingTranslation) {
      void speak(translationConfirmationPrompt(pendingTranslation), language);
      return;
    }
    if (!currentField) return;
    if (fieldLocalizationMissing(currentField)) return;
    if (!("speechSynthesis" in window)) {
      setError(t.speakUnavailable);
      scheduleAutoListenRef.current();
      return;
    }
    speak(fieldPrompt(currentField));
  };

  const handleFormTranscript = async (transcript: string, field: Field, fieldStep: number) => {
    if (processVoiceCommand(transcript)) return;
    if (pendingTranslation && await handlePendingTranslationTranscript(transcript)) return;
    await submitSpokenAnswer(transcript, field, fieldStep);
  };

  const startListening = () => {
    if (!currentField || recognitionActiveRef.current || recognitionRef.current || voicePausedRef.current || voiceModeRef.current !== "voice") return;
    if (fieldLocalizationMissing(currentField)) return;
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      if (backendSpeech?.backend_speech_configured) {
        const activeField = currentField;
        const activeStep = step;
        startBackendListening((transcript) => handleFormTranscript(transcript, activeField, activeStep));
      } else {
        setError(t.unavailable);
        setLastSpeechError("SpeechRecognition and webkitSpeechRecognition are not available; configure Azure Speech for backend recognition.");
        setRecognitionStatus("Unavailable");
        pauseVoiceMode();
      }
      return;
    }
    if (backendSpeech?.backend_speech_configured && (language !== "en" || !browserRecognitionAvailable)) {
      const activeField = currentField;
      const activeStep = step;
      startBackendListening((transcript) => handleFormTranscript(transcript, activeField, activeStep));
      return;
    }

    const beginBrowserRecognition = () => {
    try {
      const recognition = new Recognition();
      let completed = false;
      recognition.lang = locale;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 3;
      recognitionRef.current = recognition;
      recognitionActiveRef.current = true;
      let recoverableFailure = false;

      recognition.onstart = () => {
        if (recognitionRef.current !== recognition) return;
        setListening(true);
        setMicrophonePermission("granted");
        setRecognitionStatus(`Listening · Web Speech ${locale}`);
        setRecognized("");
        setError("");
      };

      recognition.onresult = (event) => {
        if (recognitionRef.current !== recognition || completed) return;
        const results = Array.from(event.results);
        const finalTranscript = results.filter((result) => result.isFinal)
          .map((result) => preferredSpeechTranscript(result, language)).join(" ").trim();
        const interimTranscript = results.filter((result) => !result.isFinal)
          .map((result) => preferredSpeechTranscript(result, language)).join(" ").trim();
        if (!finalTranscript) {
          if (interimTranscript) setRecognized(interimTranscript);
          return;
        }

        completed = true;
        retryCountRef.current = 0;
        try { recognition.stop(); } catch { /* Recognition may already be ending. */ }
        handleFormTranscript(finalTranscript, currentField, step);
      };

      recognition.onerror = (event) => {
        if (recognitionRef.current !== recognition) return;
        recoverableFailure = true;
        setLastSpeechError(`${event.error}${event.message ? ` · ${event.message}` : ""} (${locale})`);
        setRecognitionStatus(`Error · ${event.error}`);
        if (event.error === "not-allowed") {
          setMicrophonePermission("denied");
          setError(t.micDenied);
          pauseVoiceMode();
        } else if (event.error === "no-speech") {
          recoverableFailure = true;
          setError(t.speechNoSpeech);
          speak(t.speechNoSpeech, language, true);
        }
        else if (event.error === "network") setError(t.speechNetwork);
        else if (event.error === "language-not-supported") { setError(t.languageUnsupported); pauseVoiceMode(); }
        else if (event.error === "service-not-allowed") { setError(t.speechServiceUnavailable); pauseVoiceMode(); }
        else if (event.error === "audio-capture") { setError(t.speechAudio); pauseVoiceMode(); }
        else if (event.error !== "aborted") setError(`${t.speechError} (${event.error})`);
      };

      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        recognitionRef.current = null;
        recognitionActiveRef.current = false;
        setListening(false);
        setRecognitionStatus(voiceModeRef.current === "manual" ? "Manual mode · off" : "Idle");
        if (!completed && !recoverableFailure) {
          setError(t.speechNoSpeech);
          speak(t.speechNoSpeech, language, true);
        } else if (!completed || voiceModeRef.current === "manual") scheduleAutoListenRef.current();
      };

      setError("");
      recognition.start();
    } catch (caught) {
      recognitionRef.current = null;
      recognitionActiveRef.current = false;
      setListening(false);
      const errorName = caught instanceof DOMException ? caught.name
        : caught && typeof caught === "object" && "name" in caught ? String(caught.name)
          : caught instanceof Error ? caught.name : "UnknownError";
      const rawMessage = caught instanceof Error ? caught.message : String(caught);
      const details = errorName === "NotAllowedError" || errorName === "SecurityError" ? t.micDenied
        : errorName === "NotSupportedError" ? t.languageUnsupported
          : errorName === "InvalidStateError" ? t.recognitionStateError
            : errorName === "NotFoundError" || errorName === "OverconstrainedError" ? t.speechAudio
              : errorName === "NetworkError" ? t.speechNetwork : `${t.speechError} (${errorName})`;
      setLastSpeechError(`${errorName}: ${rawMessage} (${locale})`);
      setRecognitionStatus(`Error · ${locale}`);
      setError(details);
      console.warn("Web Speech recognition start failed", { locale, errorName });
      if (["NotAllowedError", "SecurityError", "NotSupportedError", "InvalidStateError", "NotFoundError", "OverconstrainedError"].includes(errorName)) pauseVoiceMode();
      else scheduleAutoListenRef.current();
    }
    };
    const activeField = currentField;
    const activeStep = step;
    const fieldFallback = () => {
      if (backendSpeech?.backend_speech_configured) {
        startBackendListening((transcript) => handleFormTranscript(transcript, activeField, activeStep));
      } else reportBrowserLocaleUnavailable();
    };
    runWithBrowserLocaleCheck(Recognition, beginBrowserRecognition, fieldFallback);
  };

  const stopListening = pauseVoiceMode;

  useEffect(() => {
    startListeningRef.current = startListening;
    startCommandListeningRef.current = startCommandListening;
    askQuestionRef.current = askQuestion;
    stopRecognitionRef.current = stopActiveRecognition;
    stopSpeechRef.current = stopSpeechOutput;
    autoListenRef.current = () => {
      if (voiceModeRef.current !== "voice" || !voiceActivatedRef.current || voicePausedRef.current || utteranceRef.current) return;
      if (screenRef.current === "form") startListeningRef.current();
      else if (["home", "online", "paper", "review"].includes(screenRef.current)) startCommandListeningRef.current();
    };
    scheduleAutoListenRef.current = () => {
      if (voiceModeRef.current !== "voice" || !voiceActivatedRef.current || voicePausedRef.current) return;
      if (!["home", "online", "paper", "form", "review"].includes(screenRef.current)) return;
      if (retryTimerRef.current !== null) return;
      if (retryCountRef.current >= 5) {
        setError(t.speechError);
        pauseVoiceMode();
        return;
      }
      const delay = Math.min(500 * (2 ** retryCountRef.current), 8000);
      retryCountRef.current += 1;
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        autoListenRef.current();
      }, delay);
    };
  });

  useEffect(() => {
    if (mode !== "voice" || voicePaused || !voiceActivatedRef.current) {
      stopSpeechRef.current();
      stopRecognitionRef.current();
      return;
    }
    if (screen === "form" && currentField) askQuestionRef.current();
    else autoListenRef.current();
    return () => stopSpeechRef.current();
  }, [mode, voicePaused, screen, step, language, locale, currentField, translatedFieldContent, fieldGuidanceBusy, fieldGuidanceUnavailable]);


  const uploadDocument = async (file?: File) => {
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      setError(t.uploadHint);
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");
    setRecognized("");

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const isImage = file.type.startsWith("image/");
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    setPreviewIsImage(isImage);
    setPaperTitle(file.name.replace(/\.[^/.]+$/, "") || t.paperTitle);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const upload = await api<{ upload_id: string }>("/api/forms/upload", { method: "POST", body: formData });
      const result = await api<{
        detected_fields?: Array<{ id?: string; label?: string }>;
        text?: string;
      }>(`/api/forms/extract?upload_id=${encodeURIComponent(upload.upload_id)}`, { method: "POST" });

      const detectedFields: Field[] = (result.detected_fields ?? []).map((field, index) => ({
        id: field.id || `detected_field_${index + 1}`,
        label: field.label ?? "",
        required: false,
        type: "text",
      }));

      setFields(detectedFields);
      setTranslatedFieldContent({});
      setFieldGuidanceUnavailable(false);
      setAnswers({});
      setSpokenAnswers({});
      setPendingTranslation(null);
      setTranslationBusy(false);
      setStep(0);
      setTemplate(null);
      setConfirmed(false);
      setValidation(null);
      setExtractedText(result.text ?? "");
      setMessage(detectedFields.length > 0 ? t.extracted : t.noFields);
      setScreen("form");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.uploadError);
    } finally {
      setBusy(false);
    }
  };

  const addPaperField = () => {
    const id = `custom_field_${fields.length + 1}`;
    const field = { id, label: "", required: false, type: "text" };
    setFields((previous) => [...previous, field]);
    goToStep(fields.length);
  };

  const reviewAnswers = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ valid: boolean; missing_fields: Array<{ id: string }>; invalid_fields: Array<{ id: string; reason: string }> }>(
        "/api/forms/validate",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ form_id: selectedTemplateId, fields: answers, field_labels: fieldLabels() }) },
      );
      setValidation(result);
      setConfirmed(false);
      setScreen("review");
      if (!result.valid) {
        setError(t.fixMissing);
        if (mode === "voice" && voiceActivatedRef.current) speakReviewSummary(result);
      } else if (mode === "voice" && voiceActivatedRef.current) {
        speakReviewSummary(result);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.uploadError);
      if (mode === "voice" && voiceActivatedRef.current) speak(caught instanceof Error ? caught.message : t.uploadError);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    reviewAnswersRef.current = () => { void reviewAnswers(); };
  });

  const createPdf = async (voiceApproved = false) => {
    if (!confirmed && !voiceApproved) {
      setError(t.confirmError);
      return;
    }
    if (voiceApproved) setConfirmed(true);
    setBusy(true);
    setError("");
    try {
      const check = await api<{ valid: boolean; missing_fields: Array<{ id: string }>; invalid_fields: Array<{ id: string; reason: string }> }>(
        "/api/forms/validate",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ form_id: selectedTemplateId, fields: answers, field_labels: fieldLabels() }) },
      );
      setValidation(check);
      if (!check.valid) {
        setError(t.fixMissing);
        if (voiceApproved && mode === "voice" && voiceActivatedRef.current) speakReviewSummary(check);
        setBusy(false);
        return;
      }
      const response = await fetch(`${API_URL}/api/forms/pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          form_id: selectedTemplateId,
          title: template?.title ?? (paperTitle || "Paper Form"),
          fields: answers,
          field_labels: fieldLabels(),
          confirmed: confirmed || voiceApproved,
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { detail?: string | { message?: string } } | null;
        throw new Error(typeof body?.detail === "string" ? body.detail : body?.detail?.message ?? `Request failed (${response.status}).`);
      }
      const blob = await response.blob();
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      const url = URL.createObjectURL(blob);
      setPdfUrl(url);
      setError("");
      if (voiceApproved) {
        const download = document.createElement("a");
        download.href = url;
        download.download = "voicebanking-draft.pdf";
        download.click();
        speak(`${t.demoSubmission} ${t.downloadReady}`);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.uploadError);
      if (mode === "voice" && voiceActivatedRef.current) speak(caught instanceof Error ? caught.message : t.uploadError);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    createPdfRef.current = (voiceApproved = false) => { void createPdf(voiceApproved); };
  });

  const printPdf = () => {
    if (!pdfUrl) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      setError("Allow pop-ups to print the draft PDF, or download it and print from your device.");
      return;
    }
    printWindow.opener = null;
    const frame = printWindow.document.createElement("iframe");
    frame.title = "Draft form PDF";
    frame.src = pdfUrl;
    frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
    printWindow.document.body.append(frame);
    frame.addEventListener("load", () => printWindow.print(), { once: true });
  };

  const invalidById = useMemo(() => new Map(validation?.invalid_fields.map((item) => [item.id, item.reason]) ?? []), [validation]);
  return (
    <div className="app-shell" lang={language === "te" ? "te-IN" : language === "hi" ? "hi-IN" : "en-IN"}>
      <header className="navbar">
        <a className="brand" href="#home" onClick={() => setScreen("home")} aria-label="VoiceBanking home">
          <span className="brand-mark" aria-hidden="true">V</span><span>VoiceBanking</span>
        </a>
        <nav className="nav-links" aria-label="Main navigation">
          <a href="#home" onClick={() => setScreen("home")}>{t.home}</a>
          <button type="button" onClick={() => openWorkflow("paper")}>{t.paper}</button>
          <button type="button" onClick={() => openWorkflow("online")}>{t.online}</button>
          <a href="#how-it-works">{t.how}</a>
          <a href="#help">{t.help}</a>
        </nav>
        <div className="mode-switch" role="group" aria-label="Interaction mode">
          <button type="button" aria-pressed={mode === "voice"} className={mode === "voice" ? "mode-active" : ""} onClick={activateVoiceMode}>{t.voiceMode}</button>
          <button type="button" aria-pressed={mode === "manual"} className={mode === "manual" ? "mode-active" : ""} onClick={switchToManualMode}>{t.manualMode}</button>
        </div>
        {mode === "voice" && <details className="voice-settings">
          <summary>Voice settings</summary>
          <div className="voice-preferences">
            <label htmlFor="speech-voice-gender">Assistant voice</label>
            <select id="speech-voice-gender" value={voiceGender} onChange={(event) => setVoiceGender(event.target.value as "female" | "male")}>
              <option value="female">Female · {language === "te" ? "Shruti" : language === "hi" ? "Ananya" : "Neerja"}</option>
              <option value="male">Male · {language === "te" ? "Mohan" : language === "hi" ? "Aarav" : "Prabhat"}</option>
            </select>
            <button type="button" className="button button-primary voice-preview-button" onClick={previewSelectedVoice}>Preview voice</button>
            <small>Telugu and Hindi use Azure AI Speech. Voice selection stays active for this session.</small>
          </div>
        </details>}
        <LanguageSelector language={language} label={t.language} onChange={changeLanguage} />
      </header>

      <main>
        {screen === "home" && <>
          <section className="hero" id="home">
            <div className="hero-copy">
              <span className="eyebrow">{t.homeLabel}</span>
              <h1>{t.headline}</h1>
              <p>{t.intro}</p>
              <div className="hero-actions">
                <button className="button button-primary" onClick={() => openWorkflow("paper")}>▤&nbsp; {t.startPaper}</button>
                <button className="button button-outline" onClick={() => openWorkflow("online")}>▣&nbsp; {t.startOnline}</button>
              </div>
              <div className="voice-discovery" aria-label={t.startConversation}>
                <h2>{t.startConversation}</h2>
                <p>{language === "te" ? "ఉదాహరణ: కొత్త బ్యాంకు ఖాతా కావాలి." : language === "hi" ? "उदाहरण: मुझे नया बैंक खाता खोलना है।" : "Try: “I want to open a bank account.”"}</p>
                <div className="discovery-controls">
                  <input aria-label={t.voiceSearch} value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void searchForForm(searchQuery); }} placeholder={t.searchPlaceholder} />
                  {mode === "voice" && <button className={`button ${listening ? "button-danger" : "button-primary"}`} onClick={listening ? stopListening : activateVoiceMode} disabled={busy}>{listening ? t.stop : `◉ ${t.voiceSearch}`}</button>}
                  <button className="button button-outline" onClick={() => void searchForForm(searchQuery)} disabled={busy || !searchQuery.trim()}>{busy ? t.processing : t.search}</button>
                </div>
                {assistantMessage && <p className="assistant-message" role="status">{assistantMessage}</p>}
                {error && <p className="alert alert-error" role="alert">{error}</p>}
                {searchResults.length > 0 && <div className="suggestion-list">
                  {searchResults.map((suggestion) => {
                    const item = templates.find((candidate) => candidate.id === suggestion.id);
                    return <article className="suggestion-card" key={suggestion.id}>
                      <div><strong>{language === "te" ? suggestion.title_te : formTitle(suggestion.id, suggestion.title, suggestion.title_te, suggestion.title_hi)}</strong><p>{language === "te" ? suggestion.purpose_te : language === "hi" ? suggestion.purpose_hi || FORM_PURPOSES_HI[suggestion.id] || suggestion.purpose : suggestion.purpose}</p><small>{t.sample} · {language === "te" ? "నమూనా మాత్రమే" : language === "hi" ? "केवल नमूना" : "Demo only"}</small></div>
                      <button className="button button-primary" disabled={!item || busy} onClick={() => item && void beginTemplate(item)}>{t.continue}</button>
                    </article>;
                  })}
                </div>}
              </div>
              <p className="trust-note">✓ {t.privacy}</p>
            </div>
            <div className="hero-art" aria-label="Voice-led form assistance illustration">
              <div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" />
              <div className="voice-card">
                <div className="voice-icon" aria-hidden="true">◖</div>
                <span className="mini-label">VOICE ASSISTANT</span>
                <h2>{language === "te" ? "మీ మాటే చాలు" : language === "hi" ? "आपकी आवाज़ ही काफ़ी है" : "Your voice is enough"}</h2>
                <p>{language === "te" ? "మేము ప్రతి దశలో మీకు సహాయం చేస్తాము." : language === "hi" ? "हम हर सवाल में आपका मार्गदर्शन करेंगे।" : "We guide you through every step, one question at a time."}</p>
                <div className="waveform" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /><i /></div>
                <span className="ready-tag">●&nbsp; {language === "te" ? "సహాయం సిద్ధంగా ఉంది" : language === "hi" ? "मदद के लिए तैयार" : "Ready to help"}</span>
              </div>
              <span className="floating-leaf leaf-a" aria-hidden="true">✳</span>
              <span className="floating-leaf leaf-b" aria-hidden="true">✦</span>
            </div>
          </section>

          <section className="section services" id="services">
            <div className="section-heading"><span className="eyebrow">VOICEBANKING</span><h2>{t.services}</h2></div>
            <div className="service-grid">
              <article className="service-card"><span className="card-icon">▤</span><h3>{t.paperTitle}</h3><p>{t.paperText}</p><button className="text-link" onClick={() => openWorkflow("paper")}>{t.startPaper} <span>→</span></button></article>
              <article className="service-card"><span className="card-icon icon-sage">▣</span><h3>{t.onlineTitle}</h3><p>{t.onlineText}</p><button className="text-link" onClick={() => openWorkflow("online")}>{t.startOnline} <span>→</span></button></article>
              <article className="service-card"><span className="card-icon icon-beige">◖</span><h3>{t.voiceTitle}</h3><p>{t.voiceText}</p></article>
              <article className="service-card"><span className="card-icon icon-beige">అ</span><h3>{t.languageTitle}</h3><p>{t.languageText}</p></article>
            </div>
          </section>

          <section className="section steps-section" id="how-it-works">
            <div className="section-heading"><span className="eyebrow">{t.how}</span><h2>{t.fiveSteps}</h2></div>
            <ol className="steps-grid">
              {[t.chooseForm, t.languageStep, t.speak, t.review, t.download].map((stepText, index) =>
                <li className="step-card" key={stepText}><span className="step-number">0{index + 1}</span><p>{stepText}</p></li>,
              )}
            </ol>
          </section>
          <section className="help-strip" id="help"><span>♡</span><p>{t.helpText}</p></section>
        </>}

        {screen === "online" && <OnlineTemplates templates={templates} language={language} error={templateError} copy={t} onBack={() => setScreen("home")} onSelect={beginTemplate} />}

        {screen === "paper" && <section className="workflow-page">
          <button className="back-link" onClick={() => setScreen("home")}>← {t.back}</button>
          <span className="eyebrow">{t.paper}</span><h1>{t.paperTitle}</h1>
          <p className="workflow-intro">{t.paperText}</p>
          <div className="upload-layout">
            <label className="upload-box">
              <span className="upload-icon">↑</span><strong>{busy ? t.processing : t.upload}</strong><span>{t.uploadHint}</span>
              <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" disabled={busy} onChange={(event) => void uploadDocument(event.target.files?.[0])} />
            </label>
            {previewUrl && <div className="document-preview">
              <h2>{paperTitle}</h2>
              {previewIsImage ? <img src={previewUrl} alt="Uploaded form preview" /> : <p>{language === "te" ? "PDF అప్‌లోడ్ చేయబడింది. OCR ద్వారా చదివిన ఫీల్డ్‌లను పక్కనే పరిశీలించండి." : language === "hi" ? "PDF अपलोड हो गया है। OCR से मिले फ़ील्ड जाँचें।" : "PDF uploaded. Review the fields detected by OCR in the form."}</p>}
            </div>}
          </div>
          {error && <p className="alert alert-error" role="alert">{error}</p>}
          {message && <p className="alert alert-success" role="status">{message}</p>}
        </section>}

        {screen === "form" && <section className={`workflow-page ${showBankFormPreview ? "sbi-workflow-page" : ""}`}>
          <button className="back-link" onClick={() => setScreen(template ? "online" : "paper")}>← {t.back}</button>
          <div className="form-header">
            <div><span className="eyebrow">{template ? t.sample : t.paper}</span><h1>{template ? formTitle(template.id, template.title, template.title_te, template.title_hi) : paperTitle || t.paperTitle}</h1></div>
            <LanguageSelector language={language} label={t.language} onChange={changeLanguage} showLabel />
          </div>
          {language !== "en" && <p className="form-language-note">{language === "te" ? `మూల ఫారం భాష: ${template?.original_language?.toUpperCase() || "ENGLISH"}. సూచనలు తెలుగు భాషలో.` : `मूल फ़ॉर्म की भाषा: ${template?.original_language?.toUpperCase() || "ENGLISH"}। निर्देश हिंदी में।`}</p>}
          {fieldGuidanceBusy && <p className="translation-status" role="status">{language === "te" ? "ఫారం లేబుళ్లు, సూచనలను అనువదిస్తున్నాం…" : language === "hi" ? "फ़ॉर्म के लेबल और निर्देशों का अनुवाद हो रहा है…" : "Translating form labels and instructions…"}</p>}
          {fieldGuidanceUnavailable && <p className="alert alert-error" role="alert">{language === "te" ? "కొన్ని ఫారం లేబుళ్లు లేదా సూచనలను అనువదించలేకపోయాం. అనువాద సేవను అమర్చండి లేదా ఇంగ్లీష్ ఎంచుకోండి. అనువదించని ప్రశ్నలకు వాయిస్ వినికిడి నిలిపివేయబడింది." : "कुछ फ़ॉर्म लेबल या निर्देश अनुवाद नहीं हो पाए। अनुवाद सेवा सेट करें या अंग्रेज़ी चुनें। जिन प्रश्नों का अनुवाद नहीं हुआ है, उनके लिए वॉइस सुनना रोका गया है।"}</p>}
          {template?.id === "account-opening-demo" && <p className="alert alert-success" role="note">{language === "te" ? "ఇది SBI NRI ఫారంలోని ఆరు పేజీల ఆధారంగా రూపొందించిన నమూనా. ‘FOR OFFICE USE’ అని గుర్తించిన విభాగాలు బ్యాంక్ సిబ్బందికి మాత్రమే; వాటిని ఖాళీగా ఉంచండి." : language === "hi" ? "यह छह-पृष्ठीय SBI NRI फ़ॉर्म पर आधारित डेमो है। ‘FOR OFFICE USE’ वाले भाग बैंक कर्मचारियों के लिए हैं; उन्हें खाली छोड़ें।" : "This demo follows the supplied six-page SBI NRI form. Sections marked FOR OFFICE USE are for bank staff; leave them blank."}</p>}
          {template?.id === "canara-cash-deposit-demo" && <p className="alert alert-success" role="note">{language === "te" ? "ఇది అసలు కెనరా బ్యాంక్ పే-ఇన్ స్లిప్ ఆధారంగా రూపొందించిన డెమో మాత్రమే. Transaction ID, క్యాషియర్ వివరాలు బ్యాంక్ సిబ్బందికే. ముద్రించిన కాపీపై మీ సంతకాన్ని చేతితో చేయండి." : language === "hi" ? "यह मूल केनरा बैंक पे-इन स्लिप पर आधारित डेमो है। Transaction ID और कैशियर विवरण केवल बैंक कर्मचारियों के लिए हैं। प्रिंट की हुई प्रति पर हस्ताक्षर हाथ से करें।" : "This is a demo based on the original Canara Bank slip. Transaction ID and cashier details are bank staff only. Sign the printed copy by hand."}</p>}
          {fields.length > 0 && <div className="progress-line"><span style={{ width: `${((step + 1) / fields.length) * 100}%` }} /></div>}
          <div className={showBankFormPreview ? "sbi-live-layout" : !template && previewUrl ? "paper-guidance-layout" : undefined}>
          {currentField ? <div className="question-card">
            <div className="question-count">{language === "te" ? `దశ ${step + 1} / ${fields.length}` : language === "hi" ? `चरण ${step + 1} / ${fields.length}` : `STEP ${step + 1} OF ${fields.length}`}</div>
            <div className="field-label">
              {currentField.label ? fieldLabel(currentField) : <input className="custom-label-input" aria-label="Field name" placeholder={language === "te" ? "ఫీల్డ్ పేరు" : language === "hi" ? "फ़ील्ड का नाम" : "Name this field"} value={currentField.label} onChange={(event) => setFields((prev) => prev.map((field, index) => index === step ? { ...field, label: event.target.value } : field))} />}
              <span className={currentField.required ? "required-tag" : "optional-tag"}>{currentField.required ? t.required : t.optional}</span>
            </div>
            {fieldExplanation(currentField) && <p className="field-help">{fieldExplanation(currentField)}</p>}
            <label className="visually-hidden" htmlFor={`answer-${currentField.id}`}>{t.typeAnswer}: {currentField.label}</label>
            {currentField.type === "textarea" ? <textarea id={`answer-${currentField.id}`} rows={4} value={answers[currentField.id] ?? ""} placeholder={t.typeAnswer} onChange={(event) => setManualAnswer(currentField.id, event.target.value)} />
                : <input id={`answer-${currentField.id}`} type={["email", "tel", "date", "number"].includes(currentField.type) ? currentField.type : "text"} step={currentField.type === "number" ? "any" : undefined} value={answers[currentField.id] ?? ""} placeholder={t.typeAnswer} onChange={(event) => setManualAnswer(currentField.id, event.target.value)} />}
            {recognized && <div className="recognized-box">
              <strong>{language === "te" ? "మీరు చెప్పినది:" : language === "hi" ? "आपने कहा:" : "You said:"}</strong>
              <p>{recognized}</p>
              {spokenAnswers[currentField.id] && answers[currentField.id] && <p className="english-form-value"><strong>{language === "te" ? "ఇంగ్లీష్ ఫారం విలువ:" : language === "hi" ? "अंग्रेज़ी फ़ॉर्म मान:" : "English form value:"}</strong> {answers[currentField.id]}</p>}
              {mode === "voice" && answers[currentField.id] !== recognized && <button className="button button-small button-primary" disabled={translationBusy} onClick={() => void submitSpokenAnswer(recognized, currentField, step)}>{translationBusy ? t.processing : t.useAnswer}</button>}
            </div>}
            {translationBusy && <p className="translation-status" role="status">{language === "te" ? "సమాధానాన్ని ఇంగ్లీష్ ఫారానికి మార్చుతున్నాను…" : language === "hi" ? "जवाब को अंग्रेज़ी फ़ॉर्म के लिए बदल रहे हैं…" : "Converting your answer for the English form…"}</p>}
            {pendingTranslation?.fieldId === currentField.id && <div className="translation-confirmation" role="group" aria-label={language === "te" ? "అనువాదాన్ని నిర్ధారించండి" : language === "hi" ? "अनुवाद की पुष्टि करें" : "Confirm translated form value"}>
              <strong>{language === "te" ? "ఇంగ్లీష్ ఫారంలో నమోదు చేయబోయే విలువ" : language === "hi" ? "अंग्रेज़ी फ़ॉर्म में दर्ज होने वाला मान" : "Value for the English form"}</strong>
              <p className="source-answer">{language === "te" ? "మీరు చెప్పినది:" : language === "hi" ? "आपने कहा:" : "You said:"} {pendingTranslation.sourceText}</p>
              <p className="english-form-value">{pendingTranslation.englishValue}</p>
              <p>{translationConfirmationPrompt(pendingTranslation)}</p>
              <div className="translation-actions">
                <button className="button button-small button-primary" onClick={() => acceptPendingTranslation()}>{language === "te" ? "సరైనది" : language === "hi" ? "सही है" : "Confirm"}</button>
                <button className="button button-small button-outline" onClick={() => { setPendingTranslation({ ...pendingTranslation, awaitingCorrection: true }); if (mode === "manual") document.getElementById(`answer-${currentField.id}`)?.focus(); else void speak(language === "te" ? "సరైన ఇంగ్లీష్ విలువను చెప్పండి." : language === "hi" ? "सही अंग्रेज़ी मान बताएँ।" : "Please say the correct English value.", language); }}>{language === "te" ? "సవరించు" : language === "hi" ? "सुधारें" : "Correct"}</button>
              </div>
            </div>}
            <div className="voice-controls">
              {mode === "voice" && <button className={`button ${voicePaused ? "button-primary" : "button-danger"}`} onClick={voicePaused ? resumeVoiceMode : stopListening}>{voicePaused ? t.resumeVoice : t.pauseVoice}</button>}
              {mode === "voice" && <button className="button button-outline" onClick={askQuestion}>↻&nbsp; {t.repeat}</button>}
              <button className="button button-quiet" onClick={() => { setAnswer(currentField.id, ""); setRecognized(""); }}>{t.clear}</button>
            </div>
            {mode === "voice" && <p className="voice-command-help">{t.commandHelp}</p>}
            <div className="step-controls">
              <button className="button button-outline" disabled={step === 0} onClick={() => goToStep(Math.max(0, step - 1))}>← {t.previous}</button>
              {step < fields.length - 1 ? <button className="button button-primary" onClick={() => goToStep(Math.min(fields.length - 1, step + 1))}>{t.next} →</button>
                : <button className="button button-primary" onClick={() => void reviewAnswers()} disabled={busy}>{busy ? t.processing : t.continueReview} →</button>}
            </div>
          </div> : <div className="question-card empty-fields"><p>{t.noFields}</p><button className="button button-primary" onClick={addPaperField}>＋ {t.addField}</button></div>}
          {showSbiPreview ? <SbiNriPreview fields={fields} answers={answers} activeField={currentField} language={language} /> : showCanaraPreview ? <CanaraPayInPreview fields={fields} answers={answers} activeField={currentField} language={language} fieldLabel={fieldLabel} /> : !template && previewUrl && <aside className="document-preview guided-document">
            <h2>{language === "te" ? "అప్‌లోడ్ చేసిన ఫారం" : language === "hi" ? "अपलोड किया गया फ़ॉर्म" : "Uploaded form"}</h2>
            {previewIsImage ? <img src={previewUrl} alt="Uploaded form preview" /> : <iframe src={previewUrl} title="Uploaded PDF form preview" />}
          </aside>}
          </div>
          {!template && fields.length > 0 && <button className="text-link add-field-link" onClick={addPaperField}>＋ {t.addField}</button>}
          {extractedText && <details className="ocr-details"><summary>{language === "te" ? "సేకరించిన పూర్తి పాఠ్యాన్ని చూడండి" : language === "hi" ? "निकाला गया पूरा पाठ देखें" : "View all extracted text"}</summary><pre>{extractedText}</pre></details>}
          {error && <p className="alert alert-error" role="alert">{error}</p>}
          {message && <p className="alert alert-success" role="status">{message}</p>}
          <p className="privacy-note">{t.privacy}</p>
        </section>}

        {screen === "review" && <section className="workflow-page review-page">
          <button className="back-link" onClick={() => setScreen("form")}>← {t.previous}</button>
          <span className="eyebrow">{template ? t.sample : t.paper}</span><h1>{t.reviewTitle}</h1>
          {fieldGuidanceBusy && <p className="translation-status" role="status">{language === "te" ? "ఫారం లేబుళ్లు, సూచనలను అనువదిస్తున్నాం…" : language === "hi" ? "फ़ॉर्म के लेबल और निर्देशों का अनुवाद हो रहा है…" : "Translating form labels and instructions…"}</p>}
          {fieldGuidanceUnavailable && <p className="alert alert-error" role="alert">{language === "te" ? "కొన్ని ఫారం లేబుళ్లు లేదా సూచనలను అనువదించలేకపోయాం. అనువాద సేవను అమర్చండి లేదా ఇంగ్లీష్ ఎంచుకోండి." : "कुछ फ़ॉर्म लेबल या निर्देश अनुवाद नहीं हो पाए। अनुवाद सेवा सेट करें या अंग्रेज़ी चुनें।"}</p>}
          <p className="workflow-intro">{t.draftNote}</p>
          <h2>{template ? formTitle(template.id, template.title, template.title_te, template.title_hi) : paperTitle || t.paper}</h2>
          {template && <p>{language === "te" ? template.purpose_te || "ఈ ఫారం మీ వివరాలను సిద్ధం చేయడానికి ఉపయోగపడుతుంది." : language === "hi" ? template.purpose_hi || FORM_PURPOSES_HI[template.id] || template.purpose || "यह फ़ॉर्म आपकी जानकारी तैयार करने के लिए है।" : template.purpose || "This form prepares your information for review."}</p>}
          {template?.id === "account-opening-demo" && <details className="ocr-details"><summary>{language === "te" ? "బ్యాంక్ సిబ్బంది పూరించాల్సిన విభాగాలు" : language === "hi" ? "बैंक कर्मचारियों के लिए अनुभाग" : "Bank staff only sections"}</summary><ul>{template.office_use_sections?.map((section) => <li key={section}>{section}</li>)}</ul><p>{template.physical_completion_note}</p></details>}
          {template?.id === "canara-cash-deposit-demo" && <details className="ocr-details"><summary>{language === "te" ? "బ్యాంక్ సిబ్బంది / చేతితో పూర్తి చేయాల్సిన వివరాలు" : language === "hi" ? "बैंक स्टाफ / हाथ से भरने वाले विवरण" : "Bank staff / physical completion details"}</summary><ul>{template.office_use_sections?.map((section) => <li key={section}>{section}</li>)}</ul><p>{language === "te" ? "ముద్రించిన స్లిప్‌పై డిపాజిటర్ సంతకాన్ని చేతితో చేయాలి. VoiceBanking ద్వారా సంతకం నమోదు చేయవద్దు." : language === "hi" ? "प्रिंट की हुई स्लिप पर जमाकर्ता के हस्ताक्षर हाथ से करें। VoiceBanking में हस्ताक्षर दर्ज न करें।" : template.physical_completion_note}</p></details>}
          <p className={`alert ${validation?.valid ? "alert-success" : "alert-error"}`} role="status">{validation?.valid ? t.reviewReady : t.fixMissing}</p>
          {validation && validation.missing_fields.length > 0 && <p className="alert alert-error" role="alert">{t.fixMissing}</p>}
          <div className="review-list">
            {fields.map((field, index) => <div className={`review-row ${validation?.missing_fields.some((item) => item.id === field.id) ? "review-missing" : ""}`} key={`${field.id}-${index}`}>
              <label htmlFor={`review-${field.id}-${index}`}>{field.label ? fieldLabel(field) : (language === "te" ? "ఫీల్డ్ పేరు" : language === "hi" ? "फ़ील्ड का नाम" : "Field name")} {field.required && <span className="required-tag">{t.required}</span>}</label>
              {!template && !field.label && <input aria-label="Field name" placeholder="Field name" value={field.label} onChange={(event) => setFields((prev) => prev.map((item, current) => current === index ? { ...item, label: event.target.value } : item))} />}
              {field.type === "textarea" ? <textarea id={`review-${field.id}-${index}`} rows={2} value={answers[field.id] ?? ""} onChange={(event) => setManualAnswer(field.id, event.target.value)} />
                : <input id={`review-${field.id}-${index}`} type={["email", "tel", "date", "number"].includes(field.type) ? field.type : "text"} step={field.type === "number" ? "any" : undefined} value={answers[field.id] ?? ""} onChange={(event) => setManualAnswer(field.id, event.target.value)} />}
              {spokenAnswers[field.id] && <p className="review-source-answer"><span>{language === "te" ? "మీరు చెప్పినది" : language === "hi" ? "आपने कहा" : "Source answer"}:</span> {spokenAnswers[field.id]}<br /><span>{language === "te" ? "ఇంగ్లీష్ ఫారం" : language === "hi" ? "अंग्रेज़ी फ़ॉर्म" : "English form value"}:</span> {answers[field.id]}</p>}
              {invalidById.get(field.id) && <span className="field-error">{localizedValidationReason(invalidById.get(field.id)!)}</span>}
            </div>)}
          </div>
          <label className="confirm-row"><input type="checkbox" checked={confirmed} onChange={(event) => { setConfirmed(event.target.checked); setError(""); }} /><span>{t.confirm}</span></label>
          <div className="review-actions"><button className="button button-primary" onClick={() => void createPdf()} disabled={busy || !confirmed}>{busy ? t.processing : t.createPdf}</button></div>
          {pdfUrl && <div className="pdf-actions alert alert-success" role="status">
            <p>{t.draftNote}</p>
            <a className="button button-primary" href={pdfUrl} download="voicebanking-draft.pdf">{t.downloadPdf}</a>
            <button className="button button-outline" onClick={printPdf}>{t.print}</button>
          </div>}
          {error && <p className="alert alert-error" role="alert">{error}</p>}
        </section>}
      </main>
      <footer className="footer">
        <a className="brand footer-brand" href="#home" onClick={() => setScreen("home")}><span className="brand-mark">V</span><span>VoiceBanking</span></a>
        <p>{t.draftNote}</p><span>{t.privacy}</span>
      </footer>
    </div>
  );
}

export default App;
