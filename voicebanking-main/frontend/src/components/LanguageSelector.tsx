import type { Language } from "../types/forms";

type Props = {
  language: Language;
  label: string;
  onChange: (language: Language) => void;
  showLabel?: boolean;
};

function LanguageSelector({ language, label, onChange, showLabel = false }: Props) {
  return (
    <label className={`language-picker${showLabel ? " in-page" : ""}`}>
      {showLabel ? <span>{label}</span> : <span className="visually-hidden">{label}</span>}
      <select value={language} onChange={(event) => onChange(event.target.value as Language)} aria-label={label}>
        <option value="en">English</option>
        <option value="te">తెలుగు</option>
        <option value="hi">हिन्दी</option>
      </select>
    </label>
  );
}

export default LanguageSelector;
