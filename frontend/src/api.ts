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

export interface TurnAction {
  field: string;
  op: "set" | "clear";
  value: string;
}

export interface TurnResponse {
  transcript: string;
  detected_language: string;
  intent: "fill" | "correct" | "review" | "readback" | "clear" | "help" | "unknown";
  actions: TurnAction[];
  rejected: { field: string; value: unknown; reason: string; code?: string }[];
  readback_text: string;
  readback_audio_b64: string | null;
  missing_required: string[];
  timings_ms: Record<string, number>;
  engine: string;
  notes?: string[];
}

export async function textTurn(
  transcript: string,
  language: string,
  formState: Record<string, string>,
): Promise<TurnResponse> {
  const r = await fetch("/api/voice/text-turn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transcript, language, form_state: formState }),
  });
  if (!r.ok) throw new Error(`text-turn failed: HTTP ${r.status}`);
  return (await r.json()) as TurnResponse;
}
