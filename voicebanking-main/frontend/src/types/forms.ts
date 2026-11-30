export type Language = "en" | "te" | "hi";

export type Field = {
  id: string;
  label: string;
  label_te?: string;
  label_hi?: string;
  explanation?: string;
  explanation_te?: string;
  explanation_hi?: string;
  group?: string;
  show_if?: string;
  pdf_page?: number;
  pdf_x?: number;
  pdf_y?: number;
  pdf_width?: number;
  required: boolean;
  type: string;
};

export type FormTemplate = {
  id: string;
  original_language?: string;
  title: string;
  title_te: string;
  title_hi?: string;
  purpose?: string;
  purpose_te?: string;
  purpose_hi?: string;
  office_use_sections?: string[];
  physical_completion_note?: string;
  bank_name?: string;
  category?: string;
  account_type?: string;
  form_type?: string;
  original_pdf?: string;
  original_pages?: number;
  fields: Field[];
};
