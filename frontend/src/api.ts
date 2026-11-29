// All backend calls use relative /api/... URLs (nginx or Vite dev proxy).

export type FieldType = "text" | "textarea" | "email" | "radio" | "select" | "captcha";

export interface FieldSchema {
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  format?: string;
  pattern?: string;
  options?: string[];
  options_endpoint?: string;
  depends_on?: string;
  default?: string;
  inputmode?: "numeric" | "text";
  max_length?: number;
  auto_fill?: boolean;
}

export interface FormSchema {
  form_id: string;
  title: string;
  source_url: string;
  fields: FieldSchema[];
  fill_order: string[];
  states: string[];
}

export interface Health {
  status: string;
  sarvam_key_set: boolean;
  models: Record<string, string>;
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return (await r.json()) as T;
}

export const getHealth = () => getJson<Health>("/api/health");
export const getSchema = () => getJson<FormSchema>("/api/forms/cpgrams/schema");
export const getDistricts = (state: string) =>
  getJson<{ state: string; districts: string[] }>(
    `/api/forms/cpgrams/districts?state=${encodeURIComponent(state)}`,
  ).then((d) => d.districts);
