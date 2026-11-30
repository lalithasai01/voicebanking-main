import type { FormTemplate, Language } from "../types/forms";

const HINDI_TITLES: Record<string, string> = {
  "basic-account": "बुनियादी खाता जानकारी फ़ॉर्म",
  "address-update": "पता बदलने का फ़ॉर्म",
  "contact-update": "संपर्क जानकारी बदलने का फ़ॉर्म",
  nominee: "नामांकित व्यक्ति की जानकारी का फ़ॉर्म",
  "customer-information": "ग्राहक जानकारी फ़ॉर्म",
  "account-opening-demo": "SBI NRI खाता खोलने का फ़ॉर्म (डेमो)",
  "debit-card-demo": "डेबिट कार्ड अनुरोध का नमूना फ़ॉर्म",
  "cheque-book-demo": "चेक बुक अनुरोध का नमूना फ़ॉर्म",
  "loan-enquiry-demo": "ऋण पूछताछ का नमूना फ़ॉर्म",
  "scholarship-demo": "छात्रवृत्ति पूछताछ का नमूना फ़ॉर्म",
};

type Props = {
  templates: FormTemplate[];
  language: Language;
  error: string;
  copy: {
    back: string;
    sample: string;
    selectTemplate: string;
    templateNote: string;
    noTemplate: string;
    loading: string;
  };
  onBack: () => void;
  onSelect: (template: FormTemplate) => void;
};

function OnlineTemplates({ templates, language, error, copy, onBack, onSelect }: Props) {
  return (
    <section className="workflow-page">
      <button className="back-link" onClick={onBack}>← {copy.back}</button>
      <span className="eyebrow">{copy.sample}</span>
      <h1>{copy.selectTemplate}</h1>
      <p className="workflow-intro">{copy.templateNote}</p>
      {error && <p className="alert alert-error" role="alert">{error || copy.noTemplate}</p>}
      {templates.length === 0 && !error && <p>{copy.loading}</p>}
      <div className="template-grid">
        {templates.map((template) => (
          <button className="template-card" key={template.id} onClick={() => onSelect(template)}>
            <span className="template-symbol">▤</span>
            <span className="template-title">{language === "te" ? template.title_te : language === "hi" ? template.title_hi ?? HINDI_TITLES[template.id] ?? template.title : template.title}</span>
            <span className="template-badge">{copy.sample}</span>
            <span className="template-arrow">→</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export default OnlineTemplates;
