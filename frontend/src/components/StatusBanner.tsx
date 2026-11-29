import type { Health } from "../api";

interface Props {
  health: Health | null;
  error: string | null;
}

export function StatusBanner({ health, error }: Props) {
  if (error) {
    return (
      <div role="alert" className="border-l-4 border-red-700 bg-red-50 px-4 py-2 text-sm text-red-900">
        Backend not reachable ({error}). The form still works by hand.
      </div>
    );
  }
  if (!health) {
    return <div className="px-4 py-2 text-sm text-slate-600">Checking backend…</div>;
  }
  if (!health.sarvam_key_set) {
    return (
      <div
        role="status"
        className="border-l-4 border-amber-600 bg-amber-50 px-4 py-2 text-sm text-amber-950"
      >
        <strong>Demo Mode</strong> — SARVAM_API_KEY not set. Using browser speech + rule-based
        parser. Add a key to unlock Sarvam Indic voice.
      </div>
    );
  }
  return (
    <div
      role="status"
      className="border-l-4 border-emerald-700 bg-emerald-50 px-4 py-2 text-sm text-emerald-950"
    >
      <strong>Sarvam mode</strong> — {health.models.stt} → {health.models.llm} → {health.models.tts}
    </div>
  );
}
