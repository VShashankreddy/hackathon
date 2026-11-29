import { useCallback, useEffect, useState } from "react";
import { getHealth, getSchema, type FormSchema, type Health } from "./api";
import { CpgramsForm, type FormValues } from "./components/CpgramsForm";
import { DebugPanel, type LogEntry } from "./components/DebugPanel";
import { LanguagePicker } from "./components/LanguagePicker";
import { MicButton } from "./components/MicButton";
import { StatusBanner } from "./components/StatusBanner";
import { INTRO, type LangCode } from "./languages";

const now = () => new Date().toLocaleTimeString();

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [schema, setSchema] = useState<FormSchema | null>(null);
  const [lang, setLang] = useState<LangCode>("te-IN");
  const [values, setValues] = useState<FormValues>({ country: "India" });
  const [reviewed, setReviewed] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [log, setLog] = useState<LogEntry[]>([]);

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

  const onMicStart = useCallback(() => setAnnounce("Listening…"), []);
  const onMicStop = useCallback(
    (ms: number) => {
      setAnnounce("");
      addLog({
        kind: "info",
        text: `Held mic for ${(ms / 1000).toFixed(1)} s — voice pipeline arrives in the next milestone.`,
      });
    },
    [addLog],
  );

  const onReview = useCallback(() => {
    setReviewed(true);
    addLog({ kind: "info", text: "Review opened (full review modal arrives in M4)." });
  }, [addLog]);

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

      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[1fr_22rem]">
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
            <MicButton onStart={onMicStart} onStop={onMicStop} />
          </div>
          <DebugPanel health={health} log={log} />
        </aside>
      </main>

      <div aria-live="polite" role="status" className="sr-only">
        {announce}
      </div>
    </div>
  );
}
