import { useEffect, useMemo, useRef, useState } from "react";
import { API_URL, api } from "../services/api";
import type { Field, Language } from "../types/forms";

type PreviewPosition = { page: number; x: number; top: number; width: number };
type Props = {
  fields: Field[];
  answers: Record<string, string>;
  activeField?: Field;
  language: Language;
  fieldLabel: (field: Field) => string;
};

const PAGE_WIDTH = 836.22;
const PAGE_HEIGHT = 340.157;
const CASH_DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5];

export default function CanaraPayInPreview({ fields, answers, activeField, language, fieldLabel }: Props) {
  const [layout, setLayout] = useState<Record<string, PreviewPosition[]>>({});
  const [pageOverride, setPageOverride] = useState<{ fieldId: string; page: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [previewOpen, setPreviewOpen] = useState(true);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    let mounted = true;
    void api<Record<string, PreviewPosition[]>>("/api/forms/canara-cash-deposit-demo/preview-layout")
      .then((positions) => { if (mounted) setLayout(positions); })
      .catch(() => undefined);
    return () => { mounted = false; };
  }, []);

  const activePosition = activeField ? layout[activeField.id]?.[0] : undefined;
  const page = pageOverride?.fieldId === (activeField?.id ?? "") ? pageOverride.page : activePosition?.page ?? 1;
  useEffect(() => {
    pageRefs.current[page - 1]?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [page]);

  const previewValues = useMemo(() => {
    const values = { ...answers };
    let cashTotal = 0;
    for (const denomination of CASH_DENOMINATIONS) {
      const quantity = Number(answers[`cash_notes_${denomination}`] || 0);
      if (Number.isFinite(quantity) && quantity > 0) {
        const rowTotal = denomination * quantity;
        values[`cash_amount_${denomination}`] = String(rowTotal);
        cashTotal += rowTotal;
      }
    }
    const coins = Number(answers.cash_coins_amount || 0);
    if (Number.isFinite(coins) && coins > 0) cashTotal += coins;
    values.cash_table_total = cashTotal > 0 ? String(cashTotal) : "";
    const chequeTotal = [1, 2, 3].reduce((sum, row) => sum + (Number(answers[`cheque_${row}_amount`] || 0) || 0), 0);
    values.cheque_table_total = chequeTotal > 0 ? String(chequeTotal) : "";
    return values;
  }, [answers]);

  const copy = language === "te"
    ? { title: "అసలు కెనరా పే-ఇన్ స్లిప్ · ప్రత్యక్ష ప్రివ్యూ", previous: "మునుపటి పేజీ", next: "తదుపరి పేజీ", zoomOut: "చిన్నది", zoomIn: "పెద్దది", active: "ప్రస్తుత ఫీల్డ్", show: "ఫారం చూపించు", hide: "ఫారం దాచు", page: "పేజీ", completed: "పూర్తయినవి" }
    : language === "hi"
      ? { title: "मूल केनरा पे-इन स्लिप · लाइव प्रीव्यू", previous: "पिछला पृष्ठ", next: "अगला पृष्ठ", zoomOut: "छोटा करें", zoomIn: "बड़ा करें", active: "वर्तमान फ़ील्ड", show: "फ़ॉर्म दिखाएँ", hide: "फ़ॉर्म छिपाएँ", page: "पृष्ठ", completed: "पूरे हुए" }
      : { title: "Original Canara slip · Live preview", previous: "Previous Page", next: "Next Page", zoomOut: "Zoom out", zoomIn: "Zoom in", active: "Current field", show: "Show form preview", hide: "Hide form preview", page: "Page", completed: "completed" };

  const answeredCount = fields.filter((field) => Boolean(answers[field.id]?.trim())).length;
  const overlayIds = [...fields.map((field) => field.id), ...CASH_DENOMINATIONS.map((denomination) => `cash_amount_${denomination}`), "cash_table_total", "cheque_table_total"];

  return <aside className={`sbi-preview-panel ${previewOpen ? "" : "sbi-preview-closed"}`} aria-label={copy.title}>
    <div className="sbi-preview-heading">
      <div><span className="eyebrow">CANARA BANK · DEMO</span><h2>{copy.title}</h2></div>
      <button className="button button-quiet sbi-mobile-toggle" onClick={() => setPreviewOpen((open) => !open)}>{previewOpen ? copy.hide : copy.show}</button>
    </div>
    <div className="sbi-preview-toolbar">
      <button className="button button-quiet" disabled={page <= 1} onClick={() => setPageOverride({ fieldId: activeField?.id ?? "", page: Math.max(1, page - 1) })}>← {copy.previous}</button>
      <strong>{copy.page} {page} / 2</strong>
      <button className="button button-quiet" disabled={page >= 2} onClick={() => setPageOverride({ fieldId: activeField?.id ?? "", page: Math.min(2, page + 1) })}>{copy.next} →</button>
      <div className="sbi-zoom-controls">
        <button className="button button-quiet" aria-label={copy.zoomOut} disabled={zoom <= 0.8} onClick={() => setZoom((value) => Math.max(0.8, Number((value - 0.2).toFixed(1))))}>−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button className="button button-quiet" aria-label={copy.zoomIn} disabled={zoom >= 1.8} onClick={() => setZoom((value) => Math.min(1.8, Number((value + 0.2).toFixed(1))))}>+</button>
      </div>
    </div>
    {activeField && <div className="sbi-active-field" aria-live="polite">
      <span>{copy.active}</span><strong>{fieldLabel(activeField)}</strong>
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
        {[1, 2].map((pageNumber) => <div className="sbi-page-stage" key={pageNumber} ref={(element) => { pageRefs.current[pageNumber - 1] = element; }}>
          <img src={`${API_URL}/api/forms/canara-cash-deposit-demo/preview/${pageNumber}`} alt={`Page ${pageNumber} of the original Canara Bank deposit slip`} loading={pageNumber === 1 ? "eager" : "lazy"} />
          {overlayIds.flatMap((fieldId) => {
            const value = previewValues[fieldId]?.trim();
            if (!value) return [];
            return (layout[fieldId] ?? []).filter((position) => position.page === pageNumber).map((position, index) => {
              const field = fields.find((item) => item.id === fieldId);
              const isActive = activeField?.id === fieldId;
              const label = field ? fieldLabel(field) : fieldId.startsWith("cash_amount_") ? "Calculated denomination amount" : fieldId === "cheque_table_total" ? "Calculated cheque total" : "Calculated cash total";
              return <div
                className={`sbi-field-overlay ${isActive ? "is-active" : "is-complete"}`}
                key={`${fieldId}-${index}`}
                style={{ left: `${(position.x / PAGE_WIDTH) * 100}%`, top: `${(position.top / PAGE_HEIGHT) * 100}%`, width: `${(position.width / PAGE_WIDTH) * 100}%` }}
                title={`${label}: ${value}`}
                aria-label={`${label}: ${value}`}
              >{value}</div>;
            });
          })}
        </div>)}
      </div>
    </div>
    <div className="sbi-preview-footer"><span>{answeredCount} {copy.completed}</span><span>DEMO / SAMPLE · NOT SUBMITTED</span></div>
  </aside>;
}
