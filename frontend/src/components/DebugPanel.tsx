import { useState } from "react";
import type { Health, Rejected, TurnAction } from "../api";
import { SAMPLES, type LangCode } from "../languages";

/** One turn as shown in the log, whichever endpoint produced it. */
export interface DisplayTurn {
  transcript: string;
  intent: string;
  engine: string;
  language: string;
  actions: TurnAction[];
  rejected: Rejected[];
  missing_required: string[];
  reply: string;
  reply_source?: string;
  timings_ms: Record<string, number>;
  /** Which model answered each step, e.g. {stt: "saaras:v4", brain: "sarvam-105b"}. */
  models?: Record<string, string>;
  notes?: string[];
  error?: string | null;
}

export interface LogEntry {
  at: string;
  kind: "info" | "error" | "turn";
  text: string;
  turn?: DisplayTurn;
  fillErrors?: string[];
}

interface Props {
  health: Health | null;
  log: LogEntry[];
  busy: boolean;
  onText: (text: string, lang?: LangCode) => void;
}

/** Developer panel: transcript, JSON actions, per-step latency, typed input. */
export function DebugPanel({ health, log, busy, onText }: Props) {
  const [typed, setTyped] = useState("");
  const last = log.find((e) => e.turn)?.turn;

  return (
    <details className="rounded border border-slate-300 bg-slate-900 text-slate-100" open>
      <summary className="cursor-pointer px-3 py-2 text-sm font-semibold focus-visible:ring-4 focus-visible:ring-blue-400">
        Debug panel
      </summary>
      <div className="space-y-3 px-3 pb-3 text-xs">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!typed.trim()) return;
            onText(typed.trim());
            setTyped("");
          }}
        >
          <label htmlFor="tf-type" className="sr-only">
            Type instead of speaking
          </label>
          <input
            id="tf-type"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Type instead… e.g. pincode 506001"
            className="min-w-0 flex-1 rounded border border-slate-500 bg-slate-800 px-2 py-1.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-blue-400"
          />
          <button
            type="submit"
            disabled={busy || !typed.trim()}
            className="rounded bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500 focus-visible:ring-4 focus-visible:ring-blue-300 disabled:opacity-50"
          >
            Send
          </button>
        </form>

        <div>
          <p className="mb-1 font-semibold text-slate-300">Sample utterances</p>
          <div className="flex flex-wrap gap-1.5">
            {SAMPLES.map((s) => (
              <button
                key={s.label}
                type="button"
                disabled={busy}
                onClick={() => onText(s.text, s.lang)}
                title={s.text}
                className="rounded border border-slate-500 px-2 py-1 hover:bg-slate-700 focus-visible:ring-4 focus-visible:ring-blue-400 disabled:opacity-50"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="font-mono">
          engine:{" "}
          <span className="text-amber-300">
            {last?.engine ?? (health ? (health.sarvam_key_set ? "sarvam" : "demo-rules") : "…")}
          </span>
          {last && (
            <>
              {" · "}timings:{" "}
              <span className="text-emerald-300">
                {Object.entries(last.timings_ms)
                  .map(([k, v]) => `${k} ${v}ms`)
                  .join(" · ")}
              </span>
            </>
          )}
        </div>

        <ol className="max-h-96 space-y-2 overflow-auto font-mono" aria-label="Turn log">
          {log.length === 0 && <li className="text-slate-400">No turns yet.</li>}
          {log.map((e, i) => (
            <li
              key={i}
              className={`border-t border-slate-700 pt-1 ${e.kind === "error" ? "text-red-300" : ""}`}
            >
              <span className="text-slate-500">{e.at}</span> {e.text}
              {e.turn && (
                <div className="mt-1 space-y-1">
                  <div>
                    <span className="text-slate-400">transcript:</span>{" "}
                    <span className="text-white">{e.turn.transcript}</span>
                  </div>
                  <div>
                    <span className="text-slate-400">intent:</span> {e.turn.intent}{" "}
                    <span className="text-slate-400">engine:</span> {e.turn.engine}{" "}
                    <span className="text-slate-400">lang:</span> {e.turn.language}
                  </div>
                  <div>
                    <span className="text-slate-400">steps:</span>{" "}
                    {(["stt", "brain", "fill", "tts"] as const)
                      .filter((k) => e.turn?.timings_ms[k] !== undefined)
                      .map((k) => {
                        const m = e.turn?.models?.[k];
                        return `${k} ${e.turn?.timings_ms[k]}ms${m ? ` (${m})` : ""}`;
                      })
                      .join(" → ")}
                  </div>
                  {e.turn.error && <div className="text-red-300">error: {e.turn.error}</div>}
                  <pre className="whitespace-pre-wrap text-sky-200">
                    {JSON.stringify(
                      { actions: e.turn.actions, rejected: e.turn.rejected, missing: e.turn.missing_required },
                      null,
                      1,
                    )}
                  </pre>
                  <div>
                    <span className="text-slate-400">reply ({e.turn.reply_source ?? "template"}):</span>{" "}
                    {e.turn.reply}
                  </div>
                  {e.turn.notes && e.turn.notes.length > 0 && (
                    <div className="text-amber-200">notes: {e.turn.notes.join(" · ")}</div>
                  )}
                  {e.fillErrors && e.fillErrors.length > 0 && (
                    <div className="text-red-300">fill: {e.fillErrors.join("; ")}</div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}
