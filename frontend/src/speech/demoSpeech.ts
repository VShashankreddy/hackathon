/**
 * Browser speech for Demo Mode: Web Speech API recognition (Chrome/Edge;
 * Safari partially) and speechSynthesis for read-backs.
 */

// Minimal typings — SpeechRecognition is not in TypeScript's DOM lib.
interface SRAlternative {
  transcript: string;
}
interface SRResult {
  isFinal: boolean;
  0: SRAlternative;
}
interface SREvent {
  resultIndex: number;
  results: ArrayLike<SRResult>;
}
interface SRErrorEvent {
  error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: SRErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SRConstructor = new () => SpeechRecognitionLike;

function getSR(): SRConstructor | null {
  const w = window as unknown as { SpeechRecognition?: SRConstructor; webkitSpeechRecognition?: SRConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const browserSttSupported = (): boolean => getSR() !== null;

export interface ListenSession {
  /** Stop listening; resolves with the final transcript (may be ""). */
  stop(): Promise<string>;
  abort(): void;
}

/**
 * Start listening. `onInterim` gets the live transcript while the user holds
 * the button. Rejects (via stop()) if recognition errors, e.g. mic denied.
 */
export function startListening(lang: string, onInterim: (text: string) => void): ListenSession {
  const SR = getSR();
  if (!SR) throw new Error("Browser speech recognition not supported (use Chrome or type instead).");
  const rec = new SR();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  const finals: string[] = [];
  let interim = "";
  let error: string | null = null;
  let ended = false;
  let resolveEnd: () => void = () => {};
  const endPromise = new Promise<void>((r) => (resolveEnd = r));

  rec.onresult = (e) => {
    interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (!res) continue;
      if (res.isFinal) finals[i] = res[0].transcript;
      else interim += res[0].transcript;
    }
    onInterim([...finals.filter(Boolean), interim].join(" ").trim());
  };
  rec.onerror = (e) => {
    if (e.error !== "no-speech" && e.error !== "aborted") error = e.error;
  };
  rec.onend = () => {
    ended = true;
    resolveEnd();
  };
  rec.start();

  return {
    async stop() {
      if (!ended) {
        rec.stop();
        // Chrome delivers the last final result just before onend.
        await Promise.race([endPromise, new Promise((r) => setTimeout(r, 2500))]);
      }
      if (error) {
        throw new Error(
          error === "not-allowed"
            ? "Microphone permission denied — allow the mic for this site (localhost or HTTPS only)."
            : `Browser speech recognition error: ${error}`,
        );
      }
      return [...finals.filter(Boolean), interim].join(" ").replace(/\s+/g, " ").trim();
    },
    abort() {
      rec.abort();
    },
  };
}

// ---------------------------------------------------------------- TTS

let voicesCache: SpeechSynthesisVoice[] = [];
if (typeof window !== "undefined" && "speechSynthesis" in window) {
  const load = () => (voicesCache = window.speechSynthesis.getVoices());
  load();
  window.speechSynthesis.addEventListener?.("voiceschanged", load);
}

export function browserTtsVoiceFor(lang: string): SpeechSynthesisVoice | null {
  const prefix = lang.slice(0, 2).toLowerCase();
  return (
    voicesCache.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ??
    voicesCache.find((v) => v.lang.toLowerCase().startsWith(prefix)) ??
    null
  );
}

/** Speak with the browser. Resolves when done (or immediately if unsupported). */
export function speakBrowser(text: string, lang: string): Promise<void> {
  if (!("speechSynthesis" in window) || !text) return Promise.resolve();
  window.speechSynthesis.cancel();
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    const v = browserTtsVoiceFor(lang);
    if (v) u.voice = v;
    u.rate = 0.95;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    // Safety net: some browsers never fire onend (~70 ms per char is generous).
    setTimeout(resolve, 3000 + text.length * 70);
    window.speechSynthesis.speak(u);
  });
}

export function stopSpeaking() {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}
