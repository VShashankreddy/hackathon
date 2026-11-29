import { useCallback, useEffect, useRef, useState } from "react";
import {
  assistTurn,
  getHealth,
  getSchema,
  textTurn,
  type AssistResponse,
  type FormSchema,
  type Health,
  type HistoryItem,
  type TurnResponse,
} from "./api";
import { extensionFor, recorderSupported, startRecording, type RecordSession } from "./audio/recorder";
import { CpgramsForm, type FormValues } from "./components/CpgramsForm";
import { DebugPanel, type DisplayTurn, type LogEntry } from "./components/DebugPanel";
import { Instructions } from "./components/Instructions";
import { LanguagePicker } from "./components/LanguagePicker";
import { MicButton } from "./components/MicButton";
import { StatusBanner } from "./components/StatusBanner";
import { applyActions } from "./fill/fillEngine";
import { AUTO_INTRO, INTRO, type LangChoice, type LangCode } from "./languages";
import { buildPageContext } from "./pageContext";
import {
  browserSttSupported,
  speakBrowser,
  startListening,
  stopSpeaking,
  type ListenSession,
} from "./speech/demoSpeech";

const now = () => new Date().toLocaleTimeString();
const MIN_AUDIO_MS = 400;

function fromTextTurn(t: TurnResponse, lang: string): DisplayTurn {
  return {
    transcript: t.transcript,
    intent: t.intent,
    engine: t.engine,
    language: lang,
    actions: t.actions,
    rejected: t.rejected,
    missing_required: t.missing_required,
    reply: t.readback_text,
    timings_ms: t.timings_ms,
    notes: t.notes,
  };
}

function fromAssist(a: AssistResponse): DisplayTurn {
  return {
    transcript: a.transcript,
    intent: a.intent,
    engine: a.engine,
    language: a.detected_language ? `${a.reply_language} (heard ${a.detected_language})` : a.reply_language,
    actions: a.actions,
    rejected: a.rejected,
    missing_required: a.missing_required,
    reply: a.reply_text,
    reply_source: a.reply_source,
    timings_ms: a.timings_ms,
    notes: [...a.notes, ...(a.tts_model ? [`voice: ${a.tts_model}`] : [])],
    error: a.error,
  };
}

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [schema, setSchema] = useState<FormSchema | null>(null);
  const [lang, setLang] = useState<LangChoice>("te-IN");
  const [values, setValues] = useState<FormValues>({ country: "India" });
  const [reviewed, setReviewed] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [interim, setInterim] = useState("");
  const [reply, setReply] = useState<{ text: string; lang: string } | null>(null);
  const [level, setLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);

  const sarvam = !!health?.sarvam_key_set;
  // Latest values for async callbacks.
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const listenRef = useRef<ListenSession | null>(null);
  const recordRef = useRef<RecordSession | null>(null);
  const historyRef = useRef<HistoryItem[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sttSupported = browserSttSupported();
  const canRecord = recorderSupported();

  const addLog = useCallback((e: Omit<LogEntry, "at">) => {
    setLog((l) => [{ ...e, at: now() }, ...l].slice(0, 50));
  }, []);

  useEffect(() => {
    getHealth()
      .then((h) => {
        setHealth(h);
        if (h.sarvam_key_set) setLang("auto");
      })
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

  /** Form values for Demo Mode's text-turn (captcha never leaves the page). */
  const formState = useCallback((): Record<string, string> => {
    const { captcha: _captcha, ...rest } = valuesRef.current;
    void _captcha;
    return Object.fromEntries(Object.entries(rest).filter(([, v]) => v));
  }, []);

  const stopAudio = useCallback(() => {
    stopSpeaking();
    audioRef.current?.pause();
    audioRef.current = null;
  }, []);

  /** Speak a reply: Sarvam audio if we got it, else the browser voice. */
  const speak = useCallback(
    (text: string, speakLang: string, audioB64: string | null) => {
      stopAudio();
      if (audioB64) {
        const a = new Audio(`data:audio/wav;base64,${audioB64}`);
        audioRef.current = a;
        a.play().catch(() => void speakBrowser(text, speakLang));
      } else {
        void speakBrowser(text, speakLang);
      }
    },
    [stopAudio],
  );

  /** Fill fields, log the turn, show/announce/speak the reply. */
  const finishTurn = useCallback(
    async (turn: DisplayTurn, speakLang: string, audioB64: string | null) => {
      const t0 = performance.now();
      const results = await applyActions(turn.actions, { order: schema?.fill_order, forbidden: ["captcha"] });
      for (const r of results) {
        // The engine can't un-check radios through events; reset state directly.
        if (!r.ok && r.error === "radio clear needs caller") onFieldChange(r.field, "");
      }
      const fillErrors = results
        .filter((r) => !r.ok && r.error !== "radio clear needs caller")
        .map((r) => `${r.field}: ${r.error}`);
      turn.timings_ms.fill = Math.round(performance.now() - t0);

      if (turn.intent === "review") setReviewed(true);
      addLog({ kind: "turn", text: `${turn.intent} turn`, turn, fillErrors });
      setReply({ text: turn.reply, lang: speakLang });
      setAnnounce(turn.reply);
      historyRef.current = [...historyRef.current, { user: turn.transcript, reply: turn.reply }].slice(-3);
      speak(turn.reply, speakLang, audioB64);
    },
    [schema, addLog, onFieldChange, speak],
  );

  /** Sarvam path: audio or typed text → /api/assist/turn. */
  const runAssist = useCallback(
    async (input: { audio?: { blob: Blob; filename: string }; transcript?: string }, langChoice: LangChoice) => {
      if (!schema) return;
      setBusy(true);
      try {
        const res = await assistTurn({
          ...input,
          language: langChoice,
          page: buildPageContext(schema),
          history: historyRef.current,
        });
        if (res.error) addLog({ kind: "error", text: res.error });
        await finishTurn(fromAssist(res), res.reply_language, res.reply_audio_b64);
      } catch (e) {
        addLog({ kind: "error", text: (e as Error).message });
      } finally {
        setBusy(false);
      }
    },
    [schema, addLog, finishTurn],
  );

  /** Demo path: text → /api/voice/text-turn (rule parser, browser voice). */
  const runDemoText = useCallback(
    async (text: string, useLang: LangCode) => {
      setBusy(true);
      try {
        const turn = await textTurn(text, useLang, formState());
        await finishTurn(fromTextTurn(turn, useLang), useLang, null);
      } catch (e) {
        addLog({ kind: "error", text: (e as Error).message });
      } finally {
        setBusy(false);
      }
    },
    [formState, finishTurn, addLog],
  );

  /** Typed text / sample buttons / Review button. */
  const runText = useCallback(
    async (text: string, sampleLang?: LangCode) => {
      if (sarvam) {
        // Samples keep "Auto" so detection is exercised; otherwise use the picker.
        await runAssist({ transcript: text }, sampleLang && lang !== "auto" ? sampleLang : lang);
        return;
      }
      const useLang: LangCode = sampleLang ?? (lang === "auto" ? "en-IN" : lang);
      if (sampleLang && sampleLang !== lang) setLang(sampleLang);
      await runDemoText(text, useLang);
    },
    [sarvam, lang, runAssist, runDemoText],
  );

  const onMicStart = useCallback(() => {
    stopAudio();
    setInterim("");
    if (sarvam && canRecord) {
      recordRef.current = startRecording(setLevel);
      setInterim("Recording…");
      setAnnounce("Listening…");
      return;
    }
    if (!sttSupported) {
      addLog({
        kind: "error",
        text: "This browser has no speech recognition — use Chrome, or the type box / sample buttons below.",
      });
      return;
    }
    try {
      listenRef.current = startListening(lang === "auto" ? "en-IN" : lang, setInterim);
      setAnnounce("Listening…");
    } catch (e) {
      addLog({ kind: "error", text: (e as Error).message });
    }
  }, [sarvam, canRecord, sttSupported, lang, stopAudio, addLog]);

  const onMicStop = useCallback(async () => {
    // Sarvam: send the recording.
    const rec = recordRef.current;
    if (rec) {
      recordRef.current = null;
      setLevel(0);
      let recording;
      try {
        recording = await rec.stop();
      } catch (e) {
        addLog({ kind: "error", text: (e as Error).message });
        setInterim("");
        return;
      }
      if (!recording || recording.durationMs < MIN_AUDIO_MS || recording.blob.size === 0) {
        setInterim("");
        addLog({ kind: "info", text: "Too short — hold the button while you speak." });
        return;
      }
      setInterim("Working…");
      await runAssist(
        { audio: { blob: recording.blob, filename: `speech.${extensionFor(recording.mimeType)}` } },
        lang,
      );
      setInterim("");
      return;
    }

    // Demo: browser speech recognition.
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
    await runDemoText(text, lang === "auto" ? "en-IN" : lang);
  }, [lang, runAssist, runDemoText, addLog]);

  const onReview = useCallback(() => {
    void runText("review");
  }, [runText]);

  const canSubmit = reviewed && (values.captcha ?? "").trim().length > 0;
  const introLang: LangCode = lang === "auto" ? "en-IN" : lang;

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
          <Instructions />
        </section>

        <aside aria-label="TalkFill voice assistant" className="space-y-4">
          <div className="space-y-4 rounded border-2 border-blue-900 bg-white p-4">
            <h2 className="text-lg font-bold text-blue-950">🎙️ TalkFill</h2>
            <LanguagePicker value={lang} onChange={setLang} allowAuto={sarvam} />
            <p className="rounded bg-slate-50 p-2 text-sm text-slate-700" lang={lang === "auto" ? "en" : lang}>
              {lang === "auto" ? AUTO_INTRO : INTRO[introLang]}
            </p>
            <MicButton disabled={busy} level={level} onStart={onMicStart} onStop={onMicStop} />
            {!sarvam && !sttSupported && (
              <p className="rounded bg-amber-50 p-2 text-xs text-amber-950">
                Voice input needs Chrome or Edge in Demo Mode. Use the type box or sample buttons in the
                debug panel.
              </p>
            )}
            {sarvam && !canRecord && (
              <p className="rounded bg-amber-50 p-2 text-xs text-amber-950">
                This browser can't record audio. Use the type box in the debug panel.
              </p>
            )}
            <div
              className="min-h-12 rounded border border-dashed border-slate-300 p-2 text-sm text-slate-800"
              aria-label="Live transcript"
            >
              {interim || (busy ? "Working…" : <span className="text-slate-400">Live transcript appears here</span>)}
            </div>
            {reply && (
              <div
                className="rounded border-l-4 border-blue-900 bg-blue-50 p-2 text-sm text-slate-900"
                lang={reply.lang.slice(0, 2)}
                aria-label="TalkFill reply"
              >
                <span className="font-semibold">TalkFill: </span>
                {reply.text}
              </div>
            )}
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
