import { useCallback, useEffect, useRef, useState } from "react";

export const MAX_RECORD_MS = 25_000;

interface Props {
  disabled?: boolean;
  /** 0..1 input level while recording (wired to the recorder in M3). */
  level?: number;
  onStart: () => void;
  onStop: (durationMs: number) => void;
}

/**
 * Hold-to-speak: pointer down = start, pointer up/leave = stop. Space bar does
 * the same when focus is not in a text field. Auto-stops at 25 s.
 */
export function MicButton({ disabled, level = 0, onStart, onStop }: Props) {
  const [holding, setHolding] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef<number | null>(null);
  const timer = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (startedAt.current === null) return;
    const dur = Date.now() - startedAt.current;
    startedAt.current = null;
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    setHolding(false);
    setElapsed(0);
    onStop(dur);
  }, [onStop]);

  const start = useCallback(() => {
    if (disabled || startedAt.current !== null) return;
    startedAt.current = Date.now();
    setHolding(true);
    onStart();
    timer.current = window.setInterval(() => {
      if (startedAt.current === null) return;
      const e = Date.now() - startedAt.current;
      setElapsed(e);
      if (e >= MAX_RECORD_MS) stop();
    }, 100);
  }, [disabled, onStart, stop]);

  useEffect(() => {
    const isTyping = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || isTyping(e.target)) return;
      e.preventDefault();
      start();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== "Space" || isTyping(e.target)) return;
      e.preventDefault();
      stop();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [start, stop]);

  useEffect(() => () => {
    if (timer.current !== null) window.clearInterval(timer.current);
  }, []);

  const secs = (elapsed / 1000).toFixed(1);
  const pct = Math.min(100, (elapsed / MAX_RECORD_MS) * 100);

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        disabled={disabled}
        aria-pressed={holding}
        aria-label={holding ? "Recording — release to send" : "Hold to speak (or hold Space)"}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start();
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onContextMenu={(e) => e.preventDefault()}
        className={`flex h-36 w-36 touch-none select-none flex-col items-center justify-center rounded-full border-4 text-white shadow-lg transition focus-visible:outline-none focus-visible:ring-8 focus-visible:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-50 ${
          holding ? "scale-105 border-red-900 bg-red-700" : "border-blue-950 bg-blue-900 hover:bg-blue-800"
        }`}
        style={holding ? { boxShadow: `0 0 0 ${4 + level * 18}px rgba(185,28,28,0.25)` } : undefined}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-12 w-12" fill="currentColor">
          <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-2.07A7 7 0 0 0 19 12h-2Z" />
        </svg>
        <span className="mt-1 text-sm font-semibold">{holding ? `${secs}s` : "Hold to speak"}</span>
      </button>
      <div className="h-2 w-40 overflow-hidden rounded bg-slate-200" aria-hidden="true">
        <div
          className={`h-full ${pct > 80 ? "bg-red-600" : "bg-blue-700"}`}
          style={{ width: `${holding ? pct : 0}%` }}
        />
      </div>
      <p className="text-xs text-slate-600">Hold the button or Space · max 25 s</p>
    </div>
  );
}
