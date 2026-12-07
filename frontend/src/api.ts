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

export interface Rejected {
  field: string;
  value: unknown;
  reason: string;
  code?: string;
}

export interface PageField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  format?: string;
  options?: string[];
  value: string;
}

export interface PageContext {
  url: string;
  title: string;
  text: string;
  fields: PageField[];
  /** "cpgrams-replica": the backend applies the CPGRAMS rules (state → district list). */
  form?: string;
}

export interface HistoryItem {
  user: string;
  reply: string;
}

/** A failed step: `status` 503 = no Sarvam key, 502 = Sarvam failed. */
export class StepError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function postStep<T>(url: string, init: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) {
    let detail = `HTTP ${r.status}`;
    try {
      const j = (await r.json()) as { error?: string; detail?: unknown };
      const d = j.error ?? j.detail;
      if (d) detail = typeof d === "string" ? d : JSON.stringify(d);
    } catch {
      /* keep the status text */
    }
    throw new StepError(detail, r.status);
  }
  return (await r.json()) as T;
}

// ---------------------------------------------------------------- 1) speech-to-text

export interface SttResponse {
  transcript: string;
  language: string;
  language_probability: number | null;
  model: string;
  timings_ms: { stt: number };
}

export function sttStep(audio: Blob, filename: string, language: string, state?: string) {
  const fd = new FormData();
  fd.append("audio", audio, filename);
  fd.append("language", language);
  if (state) fd.append("state", state);
  return postStep<SttResponse>("/api/stt", { method: "POST", body: fd });
}

// ---------------------------------------------------------------- 2) brain

export type Intent = "fill" | "correct" | "question" | "clarify" | "review" | "readback" | "help" | "ack";

export interface BrainResponse {
  transcript: string;
  intent: Intent;
  actions: TurnAction[];
  rejected: Rejected[];
  reply_text: string;
  reply_source: "template" | "template+llm" | "llm";
  language: string;
  missing_required: string[];
  engine: "sarvam" | "sarvam-fallback-rules" | "demo-rules";
  model: string;
  timings_ms: { llm: number; brain: number };
  notes: string[];
}

export function brainStep(body: {
  transcript: string;
  language: string;
  page_context: PageContext;
  form_state: Record<string, string>;
  history: HistoryItem[];
}) {
  return postStep<BrainResponse>("/api/brain", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, history: body.history.slice(-3) }),
  });
}

// ---------------------------------------------------------------- 3) text-to-speech

export interface TtsResponse {
  audio_b64: string;
  model: string;
  language: string;
  timings_ms: { tts: number };
}

export function ttsStep(text: string, language: string) {
  return postStep<TtsResponse>("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, language }),
  });
}
