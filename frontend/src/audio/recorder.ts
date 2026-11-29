/**
 * Hold-to-speak recorder (Sarvam mode): MediaRecorder → one audio Blob.
 * WebM/Opus where supported (Chrome/Firefox), MP4/AAC on Safari — Sarvam STT
 * accepts both. Also reports a 0..1 input level for the mic button glow.
 */

export interface Recording {
  blob: Blob;
  mimeType: string;
  durationMs: number;
}

export interface RecordSession {
  /** Stop and get the audio (resolves even if the user released very early). */
  stop(): Promise<Recording | null>;
  cancel(): void;
}

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export const recorderSupported = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.MediaRecorder !== "undefined" &&
  !!navigator.mediaDevices?.getUserMedia;

function pickMime(): string {
  for (const m of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return "";
}

export function extensionFor(mime: string): string {
  if (mime.includes("mp4")) return "m4a";
  if (mime.includes("ogg")) return "ogg";
  return "webm";
}

/**
 * Start recording. Mic permission is requested on first use; if the user
 * releases before the mic is ready, stop() resolves to null.
 */
export function startRecording(onLevel?: (level: number) => void): RecordSession {
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let audioCtx: AudioContext | null = null;
  let raf = 0;
  let cancelled = false;
  let startedAt = 0;
  const chunks: Blob[] = [];

  const cleanup = () => {
    cancelAnimationFrame(raf);
    stream?.getTracks().forEach((t) => t.stop());
    void audioCtx?.close().catch(() => {});
    onLevel?.(0);
  };

  const ready = (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
    } catch (e) {
      const name = (e as DOMException).name;
      throw new Error(
        name === "NotAllowedError"
          ? "Microphone permission denied — allow the mic for this site (localhost or HTTPS only)."
          : `Microphone unavailable: ${(e as Error).message}`,
      );
    }
    if (cancelled) {
      cleanup();
      return;
    }
    const mime = pickMime();
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.start(250);
    startedAt = performance.now();

    if (onLevel) {
      try {
        audioCtx = new AudioContext();
        const src = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
          onLevel(Math.min(1, peak / 64));
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        /* level meter is cosmetic */
      }
    }
  })();

  return {
    async stop() {
      await ready;
      if (!recorder || recorder.state === "inactive") {
        cleanup();
        return null;
      }
      const rec = recorder;
      const done = new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
      });
      rec.stop();
      await done;
      cleanup();
      const mimeType = rec.mimeType || "audio/webm";
      return { blob: new Blob(chunks, { type: mimeType }), mimeType, durationMs: performance.now() - startedAt };
    },
    cancel() {
      cancelled = true;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      cleanup();
    },
  };
}
