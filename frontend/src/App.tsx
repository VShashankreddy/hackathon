import { useCallback, useEffect, useRef, useState } from "react";
import { getHealth, getSchema, textTurn, type FormSchema, type Health, type TurnResponse } from "./api";
import { CpgramsForm, type FormValues } from "./components/CpgramsForm";
import { DebugPanel, type LogEntry } from "./components/DebugPanel";
import { LanguagePicker } from "./components/LanguagePicker";
import { MicButton } from "./components/MicButton";
import { StatusBanner } from "./components/StatusBanner";
import { applyActions } from "./fill/fillEngine";
import { INTRO, type LangCode } from "./languages";
import {
  browserSttSupported,
  speakBrowser,
  startListening,
  stopSpeaking,
  type ListenSession,
} from "./speech/demoSpeech";

const now = () => new Date().toLocaleTimeString();

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [schema, setSchema] = useState<FormSchema | null>(null);
  const [lang, setLang] = useState<LangCode>("te-IN");
  const [values, setValues] = useState<FormValues>({ country: "India" });
  const [reviewed, setReviewed] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [interim, setInterim] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);

  // Latest values for building form_state inside async callbacks.
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const listenRef = useRef<ListenSession | null>(null);
  const sttSupported = browserSttSupported();

  const addLog = useCallback((e: Omit<LogEntry, "at">) => {
    setLog((l) => [{ ...e, at: now() }, ...l].slice(0, 50));
  }, []);

  useEffect(() => {
    getHealth()
      .then(setHealth)
      .catch((e: Error) => setHealthError(e.message));
    getSchema()
      .then((s) => {
        setSchema(s);
        const defaults: FormValues = {};
        for (const f of s.fields) if (f.default) defaults[f.id] = f.default;
        setValues((v) => ({ ...defaults, ...v }));
      })
      .catch((e: Error) => addLog({ kind: "error", text: `Schema load failed: ${e.message}` }));
  }, [addLog]);

  const onFieldChange = useCallback((id: string, value: string) => {
    setValues((v) => {
      const next = { ...v, [id]: value };
      if (id === "state" && v.state !== value) next.district = "";
      return next;
    });
  }, []);

  const formState = useCallback((): Record<string, string> => {
    const { captcha: _captcha, ...rest } = valuesRef.current;
    void _captcha; // TalkFill never sees or sends the security code.
    return Object.fromEntries(Object.entries(rest).filter(([, v]) => v));
  }, []);

  const handleTurn = useCallback(
    async (turn: TurnResponse, speakLang: LangCode) => {
      const t0 = performance.now();
      const results = await applyActions(turn.actions, {
        order: schema?.fill_order,
        forbidden: ["captcha"],
      });
      // Engine can't un-check radios through events; reset state directly.
      for (const r of results) {
        if (!r.ok && r.error === "radio clear needs caller") onFieldChange(r.field, "");
      }
      const fillErrors = results
        .filter((r) => !r.ok && r.error !== "radio clear needs caller")
        .map((r) => `${r.field}: ${r.error}`);
      turn.timings_ms.fill = Math.round(performance.now() - t0);

      if (turn.intent === "review") setReviewed(true);
      addLog({ kind: "turn", text: `${turn.intent} turn`, turn, fillErrors });
      setAnnounce(turn.readback_text);
      // Don't block the next turn on speech: onend is unreliable in some browsers.
      void speakBrowser(turn.readback_text, speakLang);
    },
    [schema, addLog, onFieldChange],
  );

  const runText = useCallback(
    async (text: string, sampleLang?: LangCode) => {
      const useLang = sampleLang ?? lang;
      if (sampleLang && sampleLang !== lang) setLang(sampleLang);
      setBusy(true);
      try {
        const turn = await textTurn(text, useLang, formState());
        await handleTurn(turn, useLang);
      } catch (e) {
        addLog({ kind: "error", text: (e as Error).message });
      } finally {
        setBusy(false);
      }
    },
    [lang, formState, handleTurn, addLog],
  );

  const onMicStart = useCallback(() => {
    stopSpeaking();
    setInterim("");
    if (!sttSupported) {
      addLog({
        kind: "error",
        text: "This browser has no speech recognition — use Chrome, or the type box / sample buttons below.",
      });
      return;
    }
    try {
      listenRef.current = startListening(lang, setInterim);
      setAnnounce("Listening…");
    } catch (e) {
      addLog({ kind: "error", text: (e as Error).message });
    }
  }, [lang, sttSupported, addLog]);

  const onMicStop = useCallback(async () => {
    const session = listenRef.current;
    listenRef.current = null;
    if (!session) return;
    setBusy(true);
    let text = "";
    try {
      text = await session.stop();
    } catch (e) {
      addLog({ kind: "error", text: (e as Error).message });
      setBusy(false);
      return;
    }
    setBusy(false);
    setInterim("");
    if (!text) {
      addLog({ kind: "info", text: "Didn't hear anything — hold the button while you speak." });
      setAnnounce("");
      return;
    }
    await runText(text);
  }, [addLog, runText]);

  const onReview = useCallback(() => {
    void runText("review");
  }, [runText]);

  const canSubmit = reviewed && (values.captcha ?? "").trim().length > 0;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <a
        href="#cpgrams-registration"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-white focus:p-2"
      >
        Skip to form
      </a>
      <header>
        <div className="h-1.5 bg-gradient-to-r from-orange-500 via-white to-green-700" />
        <div className="bg-blue-950 px-4 py-3 text-white">
          <div className="mx-auto flex max-w-6xl flex-wrap items-baseline justify-between gap-2">
            <div>
              <h1 className="text-lg font-bold sm:text-xl">
                Centralized Public Grievance Redress and Monitoring System
              </h1>
              <p className="text-sm text-blue-100">CPGRAMS · Citizen Registration</p>
            </div>
            <p className="rounded bg-amber-300 px-2 py-0.5 text-xs font-semibold text-slate-900">
              Prototype replica — not the official portal
            </p>
          </div>
        </div>
      </header>

      <StatusBanner health={health} error={healthError} />

      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[1fr_24rem]">
        <section aria-label="Registration form">
          {schema ? (
            <CpgramsForm
              schema={schema}
              values={values}
              onChange={onFieldChange}
              canSubmit={canSubmit}
              onReview={onReview}
              onSubmit={() =>
                window.alert(
                  "Prototype: in the real portal the citizen submits here. TalkFill never submits for you.",
                )
              }
            />
          ) : (
            <p className="border border-slate-400 bg-white p-4">Loading form…</p>
          )}
        </section>

        <aside aria-label="TalkFill voice assistant" className="space-y-4">
          <div className="space-y-4 rounded border-2 border-blue-900 bg-white p-4">
            <h2 className="text-lg font-bold text-blue-950">🎙️ TalkFill</h2>
            <LanguagePicker value={lang} onChange={setLang} />
            <p className="rounded bg-slate-50 p-2 text-sm text-slate-700" lang={lang}>
              {INTRO[lang]}
            </p>
            <MicButton disabled={busy} onStart={onMicStart} onStop={onMicStop} />
            {!sttSupported && (
              <p className="rounded bg-amber-50 p-2 text-xs text-amber-950">
                Voice input needs Chrome or Edge in Demo Mode. Use the type box or sample buttons in the
                debug panel.
              </p>
            )}
            <div
              className="min-h-12 rounded border border-dashed border-slate-300 p-2 text-sm text-slate-800"
              lang={lang}
              aria-label="Live transcript"
            >
              {interim || (busy ? "Working…" : <span className="text-slate-400">Live transcript appears here</span>)}
            </div>
          </div>
          <DebugPanel health={health} log={log} busy={busy} onText={runText} />
        </aside>
      </main>

      <div aria-live="polite" role="status" className="sr-only">
        {announce}
      </div>
    </div>
  );
}
