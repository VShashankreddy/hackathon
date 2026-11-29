import type { Health } from "../api";

export interface LogEntry {
  at: string;
  kind: "info" | "error" | "turn";
  text: string;
  data?: unknown;
}

interface Props {
  health: Health | null;
  log: LogEntry[];
}

/** Developer panel: transcript, JSON actions, per-step latency (filled from M2). */
export function DebugPanel({ health, log }: Props) {
  return (
    <details className="rounded border border-slate-300 bg-slate-900 text-slate-100" open>
      <summary className="cursor-pointer px-3 py-2 text-sm font-semibold focus-visible:ring-4 focus-visible:ring-blue-400">
        Debug panel
      </summary>
      <div className="space-y-2 px-3 pb-3 font-mono text-xs">
        <div>
          engine:{" "}
          <span className="text-amber-300">
            {health ? (health.sarvam_key_set ? "sarvam" : "demo-rules") : "…"}
          </span>
        </div>
        <ol className="max-h-64 space-y-1 overflow-auto">
          {log.length === 0 && <li className="text-slate-400">No turns yet.</li>}
          {log.map((e, i) => (
            <li key={i} className={e.kind === "error" ? "text-red-300" : undefined}>
              <span className="text-slate-500">{e.at}</span> {e.text}
              {e.data !== undefined && (
                <pre className="whitespace-pre-wrap text-slate-300">
                  {JSON.stringify(e.data, null, 2)}
                </pre>
              )}
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}
