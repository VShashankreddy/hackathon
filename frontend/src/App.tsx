import { useCallback, useEffect, useRef, useState } from "react";
import {
  StepError,
  brainStep,
  getHealth,
  getSchema,
  sttStep,
  ttsStep,
  type FormSchema,
  type Health,
  type HistoryItem,
} from "./api";
import { extensionFor, recorderSupported, startRecording, type RecordSession } from "./audio/recorder";
import { CpgramsForm, type FormValues } from "./components/CpgramsForm";
import { DebugPanel, type DisplayTurn, type LogEntry } from "./components/DebugPanel";
import { Instructions } from "./components/Instructions";
import { KeyMissingDialog } from "./components/KeyMissingDialog";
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

type Step = "" | "Listening…" | "Transcribing…" | "Understanding…" | "Speaking…";

const STT_FAILED: Record<string, string> = {
  "te-IN": "క్షమించండి, మాట గుర్తింపు పని చేయలేదు. మళ్ళీ చెప్పండి లేదా టైప్ చేయండి.",
  "hi-IN": "माफ़ कीजिए, आवाज़ समझने की सेवा नहीं चली। फिर से बोलिए या टाइप कीजिए।",
  "en-IN": "Sorry, the speech service did not work. Please try again, or type instead.",
};

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [keyDialog, setKeyDialog] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [schema, setSchema] = useState<FormSchema | null>(null);
  const [lang, setLang] = useState<LangChoice>("te-IN");
  const [values, setValues] = useState<FormValues>({ country: "India" });
  const [reviewed, setReviewed] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [transcript, setTranscript] = useState("");
  const [reply, setReply] = useState<{ text: string; lang: string } | null>(null);
  const [step, setStep] = useState<Step>("");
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
        else setKeyDialog(true);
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

  /** A 503 "sarvam_key_not_set" from /api/stt or /api/tts: show the dialog, fall back to Demo Mode. */
  const handleKeyMissing = useCallback((e: unknown): boolean => {
    if (!(e instanceof StepError && e.status === 503 && e.message === "sarvam_key_not_set")) return false;
    setKeyDialog(true);
    setHealth((h) => (h ? { ...h, sarvam_key_set: false } : h));
    setLang((l) => (l === "auto" ? "te-IN" : l));
    return true;
  }, []);

  const onFieldChange = useCallback((id: string, value: string) => {
    setValues((v) => {
      const next = { ...v, [id]: value };
      if (id === "state" && v.state !== value) next.district = "";
      return next;
    });
  }, []);

  /** Current values; the captcha never leaves the page. */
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

  /** Play Sarvam audio; resolves when playback ends (or fails). */
  const playWav = useCallback((b64: string) => {
    return new Promise<boolean>((resolve) => {
      const a = new Audio(`data:audio/wav;base64,${b64}`);
      audioRef.current = a;
      a.onended = () => resolve(true);
      a.onpause = () => resolve(true); // stopped because a new turn started
      a.onerror = () => resolve(false);
      a.play().catch(() => resolve(false));
    });
  }, []);

  /**
   * One turn, step by step: [stt] → brain → fill + show reply → [tts] → play.
   * Each step updates the screen as soon as it finishes.
   */
  const runTurn = useCallback(
    async (input: { text?: string; audio?: { blob: Blob; filename: string } }, langChoice: LangChoice) => {
      if (!schema) return;
      setBusy(true);
      const timings: Record<string, number> = {};
      const models: Record<string, string> = {};
      const notes: string[] = [];
      let language: string = langChoice;
      let text = input.text ?? "";
      try {
        // 1) Speech-to-text (Sarvam mode, recorded audio only)
        if (input.audio) {
          setStep("Transcribing…");
          setTranscript("");
          try {
            const heard = await sttStep(input.audio.blob, input.audio.filename, langChoice, valuesRef.current.state);
            text = heard.transcript;
            timings.stt = heard.timings_ms.stt;
            models.stt = heard.model;
            if (langChoice === "auto" && heard.language !== "unknown") language = heard.language;
          } catch (e) {
            if (handleKeyMissing(e)) {
              addLog({ kind: "info", text: "Sarvam key not set — switched to Demo Mode. Hold the mic again." });
              return;
            }
            const sayLang = langChoice === "auto" ? "en-IN" : langChoice;
            const msg = STT_FAILED[sayLang] ?? STT_FAILED["en-IN"]!;
            addLog({ kind: "error", text: `Speech-to-text failed: ${(e as Error).message}` });
            setReply({ text: msg, lang: sayLang });
            void speakBrowser(msg, sayLang);
            return;
          }
        }
        setTranscript(text);
        if (!text.trim()) {
          addLog({ kind: "info", text: "Didn't catch anything — hold the button while you speak." });
          return;
        }

        // 2) Brain: one call → intent + actions + reply
        setStep("Understanding…");
        const b = await brainStep({
          transcript: text,
          language,
          page_context: buildPageContext(schema),
          form_state: formState(),
          history: historyRef.current,
        });
        timings.brain = b.timings_ms.brain;
        models.brain = b.engine === "sarvam" ? b.model : `${b.model} (${b.engine})`;
        notes.push(...b.notes);

        // Fill at once (green flash), show the reply before any audio arrives.
        const t0 = performance.now();
        const results = await applyActions(b.actions, { order: schema.fill_order, forbidden: ["captcha"] });
        for (const r of results) {
          // The engine can't un-check radios through events; reset state directly.
          if (!r.ok && r.error === "radio clear needs caller") onFieldChange(r.field, "");
        }
        const fillErrors = results
          .filter((r) => !r.ok && r.error !== "radio clear needs caller")
          .map((r) => `${r.field}: ${r.error}`);
        timings.fill = Math.round(performance.now() - t0);
        if (b.intent === "review") setReviewed(true);
        setReply({ text: b.reply_text, lang: b.language });
        setAnnounce(b.reply_text);
        historyRef.current = [...historyRef.current, { user: text, reply: b.reply_text }].slice(-3);

        // 3) Text-to-speech (Sarvam), else the browser voice
        setStep("Speaking…");
        let audio: string | null = null;
        if (sarvam && b.reply_text) {
          try {
            const spoken = await ttsStep(b.reply_text, b.language);
            audio = spoken.audio_b64;
            timings.tts = spoken.timings_ms.tts;
            models.tts = spoken.model;
          } catch (e) {
            handleKeyMissing(e);
            notes.push(`TTS: ${(e as Error).message} — browser voice used`);
          }
        }
        if (!audio) models.tts = "browser voice";
        const turn: DisplayTurn = {
          transcript: text,
          intent: b.intent,
          engine: b.engine,
          language: language === b.language ? b.language : `${b.language} (asked ${language})`,
          actions: b.actions,
          rejected: b.rejected,
          missing_required: b.missing_required,
          reply: b.reply_text,
          reply_source: b.reply_source,
          timings_ms: timings,
          models,
          notes,
        };
        addLog({ kind: "turn", text: `${b.intent} turn`, turn, fillErrors });
        setBusy(false); // the next turn may start while the reply plays
        if (audio && (await playWav(audio))) return;
        await speakBrowser(b.reply_text, b.language);
      } catch (e) {
        addLog({ kind: "error", text: (e as Error).message });
      } finally {
        setBusy(false);
        setStep((s) => (s === "Listening…" ? s : ""));
      }
    },
    [schema, sarvam, formState, onFieldChange, addLog, playWav, handleKeyMissing],
  );

  /** Typed text / sample buttons / Review button: start at the brain. */
  const runText = useCallback(
    async (text: string, sampleLang?: LangCode) => {
      stopAudio();
      if (sarvam) {
        // Samples keep "Auto" so detection is exercised; otherwise use the picker.
        await runTurn({ text }, sampleLang && lang !== "auto" ? sampleLang : lang);
        return;
      }
      const useLang: LangCode = sampleLang ?? (lang === "auto" ? "en-IN" : lang);
      if (sampleLang && sampleLang !== lang) setLang(sampleLang);
      await runTurn({ text }, useLang);
    },
    [sarvam, lang, runTurn, stopAudio],
  );

  const onMicStart = useCallback(() => {
    stopAudio();
    setTranscript("");
    if (sarvam && canRecord) {
      recordRef.current = startRecording(setLevel);
      setStep("Listening…");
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
      listenRef.current = startListening(lang === "auto" ? "en-IN" : lang, setTranscript);
      setStep("Listening…");
      setAnnounce("Listening…");
    } catch (e) {
      addLog({ kind: "error", text: (e as Error).message });
    }
  }, [sarvam, canRecord, sttSupported, lang, stopAudio, addLog]);

  const onMicStop = useCallback(async () => {
    // Sarvam: send the recording to /api/stt.
    const rec = recordRef.current;
    if (rec) {
      recordRef.current = null;
      setLevel(0);
      let recording;
      try {
        recording = await rec.stop();
      } catch (e) {
        addLog({ kind: "error", text: (e as Error).message });
        setStep("");
        return;
      }
      if (!recording || recording.durationMs < MIN_AUDIO_MS || recording.blob.size === 0) {
        setStep("");
        addLog({ kind: "info", text: "Too short — hold the button while you speak." });
        return;
      }
      await runTurn(
        { audio: { blob: recording.blob, filename: `speech.${extensionFor(recording.mimeType)}` } },
        lang,
      );
      return;
    }

    // Demo: Chrome speech recognition → brain (rules) → browser voice.
    const session = listenRef.current;
    listenRef.current = null;
    if (!session) return;
    setStep("Transcribing…");
    let text = "";
    try {
      text = await session.stop();
    } catch (e) {
      addLog({ kind: "error", text: (e as Error).message });
      setStep("");
      return;
    }
    await runTurn({ text }, lang === "auto" ? "en-IN" : lang);
  }, [lang, runTurn, addLog]);

  /** Clear the form and the conversation between demo takes (debug log is kept). */
  const resetForm = useCallback(() => {
    stopAudio();
    const defaults: FormValues = {};
    for (const f of schema?.fields ?? []) if (f.default) defaults[f.id] = f.default;
    setValues(defaults);
    setReviewed(false);
    setTranscript("");
    setReply(null);
    setStep("");
    historyRef.current = [];
    setResetKey((k) => k + 1);
    setAnnounce("Form reset");
    addLog({ kind: "info", text: "Form reset." });
  }, [schema, stopAudio, addLog]);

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
      <KeyMissingDialog open={keyDialog} onClose={() => setKeyDialog(false)} />

      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[1fr_24rem]">
        <section aria-label="Registration form">
          {schema ? (
            <CpgramsForm
              schema={schema}
              values={values}
              onChange={onFieldChange}
              canSubmit={canSubmit}
              onReview={onReview}
              onReset={resetForm}
              resetKey={resetKey}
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
            <p
              className={`min-h-5 text-center text-sm font-semibold ${step ? "text-blue-900" : "text-transparent"}`}
              aria-label="Current step"
            >
              {step || "·"}
            </p>
            <div
              className="min-h-12 rounded border border-dashed border-slate-300 p-2 text-sm text-slate-800"
              aria-label="Live transcript"
            >
              {transcript || <span className="text-slate-400">What you said appears here</span>}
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
