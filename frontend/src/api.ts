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

// ---------------------------------------------------------------- Sarvam assist turn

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
}

export interface HistoryItem {
  user: string;
  reply: string;
}

export interface AssistResponse {
  transcript: string;
  detected_language: string | null;
  reply_language: string;
  intent: TurnResponse["intent"] | "answer" | "clarify";
  actions: TurnAction[];
  rejected: TurnResponse["rejected"];
  missing_required: string[];
  reply_text: string;
  reply_source: "template" | "llm";
  reply_audio_b64: string | null;
  tts_model: string | null;
  timings_ms: Record<string, number>;
  engine: string;
  error: string | null;
  notes: string[];
}

export async function assistTurn(opts: {
  audio?: { blob: Blob; filename: string };
  transcript?: string;
  language: string;
  page: PageContext;
  history: HistoryItem[];
}): Promise<AssistResponse> {
  const fd = new FormData();
  if (opts.audio) fd.append("audio", opts.audio.blob, opts.audio.filename);
  if (opts.transcript) fd.append("transcript", opts.transcript);
  fd.append("language", opts.language);
  fd.append("page", JSON.stringify(opts.page));
  fd.append("history", JSON.stringify(opts.history.slice(-3)));
  const r = await fetch("/api/assist/turn", { method: "POST", body: fd });
  if (!r.ok) {
    let detail = `HTTP ${r.status}`;
    try {
      const j = (await r.json()) as { detail?: unknown };
      if (j.detail) detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch {
      /* keep status */
    }
    throw new Error(`assist turn failed: ${detail}`);
  }
  return (await r.json()) as AssistResponse;
}
