/**
 * Browser speech for Demo Mode (no Sarvam key) and the voice fallback.
 * Recognition is Chrome's Web Speech API, which sends audio to Google —
 * the panel labels it "browser speech (Google)". Never used when the key is set.
 */
(function (global) {
  const L = global.TalkFillLanguages;

  function recognitionSupported() {
    return !!(global.SpeechRecognition || global.webkitSpeechRecognition);
  }

  /** One utterance. onInterim(text) while speaking; resolves to the final text ("" if none). */
  function listen(langCode, onInterim) {
    const SR = global.SpeechRecognition || global.webkitSpeechRecognition;
    const rec = new SR();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = L.browserCode(langCode);
    let finalText = "";
    let interim = "";
    let error = null;
    const done = new Promise((resolve, reject) => {
      rec.onresult = (ev) => {
        interim = "";
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const said = ev.results[i][0].transcript;
          if (ev.results[i].isFinal) finalText += said;
          else interim += said;
        }
        if (onInterim) onInterim(finalText || interim);
      };
      rec.onerror = (ev) => {
        error = ev.error;
      };
      rec.onend = () => {
        if (error && error !== "no-speech" && error !== "aborted") reject(new Error(error));
        else resolve((finalText || interim).trim());
      };
    });
    rec.start();
    return {
      done,
      stop() {
        try {
          rec.stop();
        } catch {
          /* already stopped */
        }
      },
    };
  }

  /** Speak with the browser voice. Resolves when finished. */
  function speak(text, langCode) {
    return new Promise((resolve) => {
      if (!text || !global.speechSynthesis) return resolve({ voice: false });
      global.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = L.browserCode(langCode || "en-IN");
      const prefix = u.lang.slice(0, 2);
      const hasVoice = global.speechSynthesis.getVoices().some((v) => v.lang.startsWith(prefix));
      u.onend = () => resolve({ voice: hasVoice });
      u.onerror = () => resolve({ voice: hasVoice });
      global.speechSynthesis.speak(u);
    });
  }

  function stopSpeaking() {
    if (global.speechSynthesis) global.speechSynthesis.cancel();
  }

  global.TalkFillSpeech = { recognitionSupported, listen, speak, stopSpeaking };
})(typeof self !== "undefined" ? self : window);
