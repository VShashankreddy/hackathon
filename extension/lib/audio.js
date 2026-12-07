/**
 * Hold-to-speak recorder for the side panel.
 * Port of frontend/src/audio/recorder.ts + wav.ts — keep the two in sync.
 *
 * MediaRecorder → one Blob → 16 kHz mono 16-bit WAV (Sarvam STT rejects
 * "audio/webm;codecs=opus"). Reports a 0..1 input level for the mic glow.
 */
(function (global) {
  const TARGET_RATE = 16000;
  const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

  function recorderSupported() {
    return typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  }

  function pickMime() {
    for (const m of MIME_CANDIDATES) {
      if (MediaRecorder.isTypeSupported(m)) return m;
    }
    return "";
  }

  function encodeWav(samples, sampleRate) {
    const bytesPerSample = 2;
    const dataSize = samples.length * bytesPerSample;
    const buf = new ArrayBuffer(44 + dataSize);
    const v = new DataView(buf);
    const ascii = (offset, s) => {
      for (let i = 0; i < s.length; i++) v.setUint8(offset + i, s.charCodeAt(i));
    };
    ascii(0, "RIFF");
    v.setUint32(4, 36 + dataSize, true);
    ascii(8, "WAVE");
    ascii(12, "fmt ");
    v.setUint32(16, 16, true); // PCM chunk size
    v.setUint16(20, 1, true); // PCM
    v.setUint16(22, 1, true); // mono
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * bytesPerSample, true); // byte rate
    v.setUint16(32, bytesPerSample, true); // block align
    v.setUint16(34, 16, true); // bits per sample
    ascii(36, "data");
    v.setUint32(40, dataSize, true);
    let off = 44;
    for (const s of samples) {
      const c = Math.max(-1, Math.min(1, s));
      v.setInt16(off, c < 0 ? c * 0x8000 : c * 0x7fff, true);
      off += 2;
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  async function toWav16k(input) {
    const data = await input.arrayBuffer();
    const decodeCtx = new AudioContext();
    let decoded;
    try {
      decoded = await decodeCtx.decodeAudioData(data);
    } finally {
      decodeCtx.close().catch(() => {});
    }
    const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
    // Rendering into a 1-channel context downmixes stereo and resamples in one go.
    const offline = new OfflineAudioContext(1, frames, TARGET_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return encodeWav(rendered.getChannelData(0), TARGET_RATE);
  }

  // ------------------------------------------------------------ warm microphone
  // Opening the mic takes 200–800 ms; the first word was lost when it opened on press.
  // The panel keeps one stream open while it is visible (openMic / closeMic).

  const CONSTRAINTS = { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } };
  let warm = null; // MediaStream
  let warmPending = null;

  function micError(e) {
    const err = new Error(
      e && e.name === "NotAllowedError"
        ? "Microphone permission denied."
        : `Microphone unavailable: ${e && e.message}`,
    );
    err.name = e && e.name;
    return err;
  }

  const live = (stream) => !!stream && stream.getAudioTracks().some((t) => t.readyState === "live");

  /** Open (or reuse) the shared stream. Resolves when the mic is ready. */
  async function openMic() {
    if (live(warm)) return warm;
    if (!warmPending) {
      warmPending = navigator.mediaDevices
        .getUserMedia(CONSTRAINTS)
        .then((stream) => {
          warm = stream;
          return stream;
        })
        .catch((e) => {
          throw micError(e);
        })
        .finally(() => {
          warmPending = null;
        });
    }
    return warmPending;
  }

  function closeMic() {
    if (warm) warm.getTracks().forEach((t) => t.stop());
    warm = null;
  }

  function micOpen() {
    return live(warm);
  }

  /** Short "go ahead" tone, played once the recorder is running. */
  function beep() {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.09);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.1);
      osc.onended = () => ctx.close().catch(() => {});
    } catch {
      /* cosmetic */
    }
  }

  /**
   * Start recording on the warm stream (or open one). `ready` resolves when
   * MediaRecorder has actually started — only then may the UI say "Listening".
   * If the user releases before that, stop() resolves to null. Errors
   * (permission denied, no device) reject `ready`.
   */
  function startRecording(onLevel) {
    let stream = null;
    let recorder = null;
    let audioCtx = null;
    let raf = 0;
    let cancelled = false;
    let startedAt = 0;
    const pressedAt = performance.now();
    const chunks = [];

    const cleanup = () => {
      cancelAnimationFrame(raf);
      // The shared stream stays open for the next press; the panel closes it when hidden.
      if (audioCtx) audioCtx.close().catch(() => {});
      if (onLevel) onLevel(0);
    };

    const ready = (async () => {
      const wasWarm = live(warm);
      stream = wasWarm ? warm : await openMic();
      if (cancelled) {
        cleanup();
        return null;
      }
      const mime = pickMime();
      recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      await new Promise((resolve, reject) => {
        recorder.onstart = () => resolve();
        recorder.onerror = (ev) => reject(micError(ev.error || new Error("recorder error")));
        recorder.start(250);
      });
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
      return { delayMs: Math.round(startedAt - pressedAt), warm: wasWarm };
    })();

    return {
      ready,
      async stop() {
        try {
          await ready;
        } catch {
          return null;
        }
        if (!recorder || recorder.state === "inactive") {
          cleanup();
          return null;
        }
        if (cancelled) return null;
        const rec = recorder;
        const done = new Promise((resolve) => {
          rec.onstop = () => resolve();
        });
        rec.stop();
        await done;
        cleanup();
        const durationMs = performance.now() - startedAt;
        const raw = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        try {
          // Sarvam STT rejects WebM/Opus; send 16 kHz mono WAV instead.
          return { blob: await toWav16k(raw), mimeType: "audio/wav", durationMs };
        } catch {
          return { blob: raw, mimeType: raw.type, durationMs };
        }
      },
      cancel() {
        cancelled = true;
        if (recorder && recorder.state !== "inactive") recorder.stop();
        cleanup();
      },
    };
  }

  global.TalkFillAudio = {
    recorderSupported,
    openMic,
    closeMic,
    micOpen,
    beep,
    startRecording,
    toWav16k,
    encodeWav,
  };
})(typeof self !== "undefined" ? self : window);
