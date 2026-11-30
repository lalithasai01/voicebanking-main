import { useEffect, useMemo, useRef, useState } from "react";
import { API_URL, api } from "../services/api";
import type { Field, Language } from "../types/forms";

type PreviewPosition = { page: number; x: number; top: number; width: number };

type Props = {
  fields: Field[];
  answers: Record<string, string>;
  activeField?: Field;
  language: Language;
};

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;

export default function SbiNriPreview({ fields, answers, activeField, language }: Props) {
  const [layout, setLayout] = useState<Record<string, PreviewPosition>>({});
  const [pageOverride, setPageOverride] = useState<{ fieldId: string; page: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [previewOpen, setPreviewOpen] = useState(true);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    let mounted = true;
    void api<Record<string, PreviewPosition>>("/api/forms/account-opening-demo/preview-layout")
      .then((positions) => { if (mounted) setLayout(positions); })
      .catch(() => undefined);
    return () => { mounted = false; };
  }, []);

  const activePosition = activeField ? layout[activeField.id] : undefined;
  const fallbackPage = useMemo(() => {
    const group = activeField?.group?.toLocaleLowerCase() ?? "";
    if (activeField?.id.startsWith("nominee_") || group.includes("nomination")) return 2;
    if (group.includes("account selection") || group.includes("services")) return 5;
    if (group.includes("declaration") || group.includes("remittance") || group.includes("payment")) return 6;
    if (group.includes("applicant 2")) return 4;
    return 3;
  }, [activeField]);
  const page = pageOverride?.fieldId === (activeField?.id ?? "") ? pageOverride.page : activePosition?.page ?? fallbackPage;

  useEffect(() => {
    pageRefs.current[page - 1]?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [page]);

  const copy = language === "te"
    ? { title: "అసలు SBI ఫారం ప్రత్యక్ష ప్రివ్యూ", previous: "మునుపటి పేజీ", next: "తదుపరి పేజీ", zoomOut: "చిన్నది", zoomIn: "పెద్దది", active: "ప్రస్తుత ఫీల్డ్", show: "ఫారం చూపించు", hide: "ఫారం దాచు", page: "పేజీ", loading: "అసలు ఫారం లోడ్ అవుతోంది…", completed: "పూర్తయినవి" }
    : language === "hi"
      ? { title: "मूल SBI फ़ॉर्म का लाइव प्रीव्यू", previous: "पिछला पृष्ठ", next: "अगला पृष्ठ", zoomOut: "छोटा करें", zoomIn: "बड़ा करें", active: "वर्तमान फ़ील्ड", show: "फ़ॉर्म दिखाएँ", hide: "फ़ॉर्म छिपाएँ", page: "पृष्ठ", loading: "मूल फ़ॉर्म लोड हो रहा है…", completed: "पूरे हुए" }
      : { title: "Original SBI form · Live preview", previous: "Previous Page", next: "Next Page", zoomOut: "Zoom out", zoomIn: "Zoom in", active: "Current field", show: "Show form preview", hide: "Hide form preview", page: "Page", loading: "Loading original form…", completed: "completed" };

  const answeredCount = fields.filter((field) => Boolean(answers[field.id]?.trim())).length;

  return <aside className={`sbi-preview-panel ${previewOpen ? "" : "sbi-preview-closed"}`} aria-label={copy.title}>
    <div className="sbi-preview-heading">
      <div><span className="eyebrow">SBI NRI · DEMO</span><h2>{copy.title}</h2></div>
      <button className="button button-quiet sbi-mobile-toggle" onClick={() => setPreviewOpen((open) => !open)}>{previewOpen ? copy.hide : copy.show}</button>
    </div>
    <div className="sbi-preview-toolbar">
      <button className="button button-quiet" disabled={page <= 1} onClick={() => setPageOverride({ fieldId: activeField?.id ?? "", page: Math.max(1, page - 1) })}>← {copy.previous}</button>
      <strong>{copy.page} {page} / 6</strong>
      <button className="button button-quiet" disabled={page >= 6} onClick={() => setPageOverride({ fieldId: activeField?.id ?? "", page: Math.min(6, page + 1) })}>{copy.next} →</button>
      <div className="sbi-zoom-controls">
        <button className="button button-quiet" aria-label={copy.zoomOut} disabled={zoom <= 0.8} onClick={() => setZoom((value) => Math.max(0.8, Number((value - 0.2).toFixed(1))))}>−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button className="button button-quiet" aria-label={copy.zoomIn} disabled={zoom >= 1.8} onClick={() => setZoom((value) => Math.min(1.8, Number((value + 0.2).toFixed(1))))}>+</button>
      </div>
    </div>
    {activeField && <div className="sbi-active-field" aria-live="polite">
      <span>{copy.active}</span>
      <strong>{activeField.label}</strong>
      {answers[activeField.id]?.trim() && <p>{answers[activeField.id]}</p>}
    </div>}
    <div className="sbi-page-viewport" onScroll={(event) => {
      const center = event.currentTarget.getBoundingClientRect().top + event.currentTarget.clientHeight / 2;
      const nearestPage = pageRefs.current.reduce<{ page: number; distance: number } | null>((nearest, element, index) => {
        if (!element) return nearest;
        const rect = element.getBoundingClientRect();
        const distance = Math.abs((rect.top + rect.bottom) / 2 - center);
        return !nearest || distance < nearest.distance ? { page: index + 1, distance } : nearest;
      }, null)?.page;
      if (nearestPage && nearestPage !== page) setPageOverride({ fieldId: activeField?.id ?? "", page: nearestPage });
    }}>
      <div className="sbi-page-stack" style={{ width: `${zoom * 100}%` }}>
        {Array.from({ length: 6 }, (_, index) => {
          const pageNumber = index + 1;
          const pageFields = fields.filter((field) => layout[field.id]?.page === pageNumber);
          return <div className="sbi-page-stage" key={pageNumber} ref={(element) => { pageRefs.current[index] = element; }}>
            <img src={`${API_URL}/api/forms/account-opening-demo/preview/${pageNumber}`} alt={`Page ${pageNumber} of the original SBI NRI account opening form`} loading={pageNumber > 3 ? "lazy" : "eager"} />
            {pageFields.map((field) => {
              const position = layout[field.id];
              const answer = answers[field.id]?.trim();
              const isActive = activeField?.id === field.id;
              if (!position || (!answer && !isActive)) return null;
              return <div
                className={`sbi-field-overlay ${isActive ? "is-active" : "is-complete"} ${isActive && answer ? "is-flashing" : ""}`}
                key={`${field.id}-${answer ?? "active"}`}
                style={{ left: `${(position.x / PAGE_WIDTH) * 100}%`, top: `${(position.top / PAGE_HEIGHT) * 100}%`, width: `${(position.width / PAGE_WIDTH) * 100}%` }}
                title={`${field.label}: ${answer || ""}`}
                aria-label={`${field.label}${answer ? `: ${answer}` : ""}`}
              >{answer || field.label}</div>;
            })}
          </div>;
        })}
      </div>
    </div>
    <div className="sbi-preview-footer"><span>{answeredCount} {copy.completed}</span><span>DEMO / SAMPLE · NOT SUBMITTED</span></div>
  </aside>;
}
