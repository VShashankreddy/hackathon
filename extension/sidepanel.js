/**
 * TalkFill side panel (v2). Same pipeline as the replica site, on any http(s) form:
 *
 *   hold mic → MediaRecorder → 16 kHz WAV → POST /api/stt (language auto: any language Sarvam detects)
 *   → read the live page (in parallel) → POST /api/brain → fill the page (TF_APPLY)
 *   → if any field failed: POST /api/readback for an honest reply
 *   → POST /api/tts (Bulbul) → play; browser voice if TTS is unavailable.
 *
 * The page is read automatically (panel open, tab switch, navigation, page changes);
 * there is no "Read screen" step. Screenshot + vision is an opt-in setting.
 * No Sarvam key → Demo Mode: browser speech (Google) + rule parser + browser voice.
 * Never clicks Submit; never fills captcha / password / OTP / PIN / Aadhaar.
 */
const L = self.TalkFillLanguages;
const A = self.TalkFillAudio;
const SP = self.TalkFillSpeech;

const DEFAULT_API = "http://localhost:8000";
const MAX_RECORD_MS = 25000;
const COUNTDOWN_FROM_MS = 20000;
const MIN_AUDIO_MS = 400;
const LOW_CONFIDENCE = 0.6;
const HEALTH_RETRY_MS = 5000;
const INJECT_FILES = ["lib/sensitive.js", "pageReader.js", "fillAny.js", "content.js"];
const STEP_LABEL = {
  recording: "Listening…",
  transcribing: "Transcribing…",
  understanding: "Understanding…",
  filling: "Filling…",
  speaking: "Speaking…",
};

const $ = (id) => document.getElementById(id);

const st = {
  apiBase: DEFAULT_API,
  useVision: false,
  langChoice: "auto",
  backend: "checking", // checking | ok | down
  backendError: "",
  keySet: false,
  languages: L.LANGUAGES,
  mic: "unknown", // unknown | prompt | granted | denied
  windowId: null,
  tab: null,
  restricted: "",
  page: null, // {tabId, url, title, ctx, form_state, rev}
  reading: false,
  readError: "",
  vision: null, // {tabId, url, ctx}
  step: "", // "" | recording | transcribing | understanding | filling | speaking
  session: null,
  recTrigger: "",
  recLive: false, // MediaRecorder has really started (only then: glow, beep, "Listening")
  lastMic: null, // {delayMs, warm} of the last press, for Debug
  recordTimer: 0,
  countdownTimer: 0,
  lastLang: null,
  lastDetected: null,
  history: [],
  audio: null,
  rereadQueued: false,
  healthTimer: 0,
  readTimer: 0,
  turnId: 0,
};

// ------------------------------------------------------------------ small helpers

function apiUrl(path) {
  return `${st.apiBase}${path}`;
}

async function fetchJson(path, init = {}, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(apiUrl(path), { ...init, signal: ctrl.signal });
  } catch (e) {
    const err = new Error(e.name === "AbortError" ? `${path}: timed out` : `${path}: backend unreachable`);
    err.network = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
  const raw = await res.text();
  let payload = null;
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = { error: raw.slice(0, 300) };
    }
  }
  if (!res.ok) {
    const code = payload && typeof payload.error === "string" ? payload.error : "";
    const detail = code || (payload && payload.detail ? JSON.stringify(payload.detail) : `HTTP ${res.status}`);
    const err = new Error(`${path}: ${detail}`);
    err.status = res.status;
    err.code = code;
    throw err;
  }
  return payload || {};
}

function postJson(path, body, timeoutMs) {
  return fetchJson(
    path,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    timeoutMs,
  );
}

function restrictedReason(url) {
  if (!url) return "Open an http or https page with a form.";
  if (/^https?:\/\//i.test(url)) return "";
  if (url.startsWith("chrome://") || url.startsWith("chrome-untrusted://") || url.startsWith("chrome-extension://")) {
    return "This is a Chrome page. Open an http or https page with a form.";
  }
  return "TalkFill reads http and https pages. Open a form.";
}

function langName(code) {
  return L.nameOf(code, st.languages);
}

function log(lines) {
  $("log").textContent = Array.isArray(lines) ? lines.join("\n") : String(lines);
}

// ------------------------------------------------------------------ settings

async function loadSettings() {
  const s = await chrome.storage.local.get({ apiBase: DEFAULT_API, useVision: false, langChoice: "auto" });
  st.apiBase = String(s.apiBase || DEFAULT_API).replace(/\/+$/, "");
  st.useVision = !!s.useVision;
  st.langChoice = s.langChoice || "auto";
  $("apiBase").value = st.apiBase;
  $("useVision").checked = st.useVision;
  $("apiBaseShown").textContent = st.apiBase;
}

async function saveSettings() {
  const raw = $("apiBase").value.trim() || DEFAULT_API;
  if (!/^https?:\/\/[^/]+/i.test(raw)) {
    $("settingsStatus").textContent = "Backend URL must start with http:// or https://";
    return;
  }
  st.apiBase = raw.replace(/\/+$/, "");
  st.useVision = $("useVision").checked;
  await chrome.storage.local.set({ apiBase: st.apiBase, useVision: st.useVision });
  $("apiBaseShown").textContent = st.apiBase;
  $("settingsStatus").textContent = "Saved. Checking backend…";
  await checkHealth();
  $("settingsStatus").textContent = st.backend === "ok" ? "Saved. Backend OK." : `Saved. ${st.backendError}`;
}

// ------------------------------------------------------------------ backend + mic checks

async function checkHealth() {
  clearTimeout(st.healthTimer);
  try {
    const h = await fetchJson("/api/health", {}, 4000);
    st.backend = "ok";
    st.backendError = "";
    st.keySet = !!h.sarvam_key_set;
    if (Array.isArray(h.languages) && h.languages.length) st.languages = h.languages;
  } catch (e) {
    st.backend = "down";
    st.backendError = `Backend not reachable at ${st.apiBase}. Start it or change it in Settings.`;
    st.healthTimer = setTimeout(checkHealth, HEALTH_RETRY_MS);
  }
  renderLanguages();
  render();
}

let micStatus = null;

async function checkMic() {
  try {
    if (!micStatus) {
      micStatus = await navigator.permissions.query({ name: "microphone" });
      micStatus.onchange = () => {
        st.mic = micStatus.state;
        render();
      };
    }
    st.mic = micStatus.state;
  } catch {
    st.mic = st.mic === "granted" ? "granted" : "prompt";
  }
  render();
}

// ------------------------------------------------------------------ the form tab

async function deliver(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    return undefined; // no receiver yet
  }
}

/** Send to the tab's content script, injecting it first if nothing answers. */
async function sendToTab(tabId, message) {
  let res = await deliver(tabId, message);
  if (res !== undefined) return res;
  await chrome.scripting.executeScript({ target: { tabId }, files: INJECT_FILES });
  res = await deliver(tabId, message);
  if (res === undefined) throw new Error("The page did not answer. Refresh the tab and try again.");
  return res;
}

function toContext(read) {
  return {
    url: read.url || "",
    title: read.title || "",
    text: read.text || "",
    fields: Array.isArray(read.fields) ? read.fields : [],
    source: "dom",
    form: "page", // a real site: its own keys and option lists, never the CPGRAMS rules
  };
}

/** Labels / text from the optional vision read, values from the live DOM. */
function withVision(ctx) {
  const v = st.vision;
  if (!v || v.tabId !== st.tab?.id || v.url !== ctx.url) return ctx;
  const byKey = new Map((v.ctx.fields || []).map((f) => [String(f.key), f]));
  return {
    ...ctx,
    text: v.ctx.text || ctx.text,
    source: "dom+vision",
    fields: ctx.fields.map((f) => {
      const seen = byKey.get(String(f.key));
      if (!seen) return f;
      return {
        ...f,
        label: seen.label || f.label,
        options: f.options && f.options.length ? f.options : seen.options || [],
        notes: seen.notes || "",
      };
    }),
  };
}

async function freshRead(tabId) {
  const read = await sendToTab(tabId, { type: "TF_READ" });
  if (!read || !read.ok) throw new Error((read && read.error) || "Could not read the page");
  return {
    tabId,
    url: read.url,
    title: read.title,
    ctx: toContext(read),
    form_state: read.form_state || {},
    rev: read.rev || 0,
    notice: read.notice || "",
  };
}

function busy() {
  return !!st.step && st.step !== "speaking";
}

function scheduleRead(delay = 250) {
  clearTimeout(st.readTimer);
  st.readTimer = setTimeout(readPage, delay);
}

async function readPage() {
  const tab = st.tab;
  if (!tab || st.restricted) return;
  if (busy()) {
    st.rereadQueued = true;
    return;
  }
  st.reading = true;
  render();
  try {
    const page = await freshRead(tab.id);
    if (st.tab?.id !== tab.id) return; // switched tabs meanwhile
    const changed = !st.page || st.page.url !== page.url || st.page.rev !== page.rev;
    st.page = page;
    st.readError = "";
    if (changed && st.useVision && st.keySet) void runVision(tab, page);
  } catch (e) {
    st.readError = e.message;
  } finally {
    st.reading = false;
    render();
  }
}

async function trackActiveTab() {
  if (st.windowId == null) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId: st.windowId });
  const sameTab = tab && st.tab && tab.id === st.tab.id;
  st.tab = tab || null;
  st.restricted = restrictedReason(tab && tab.url);
  if (!sameTab) {
    st.page = null;
    st.readError = "";
    $("doneHint").hidden = true;
  }
  render();
  if (!st.restricted) scheduleRead(0);
}

// ------------------------------------------------------------------ optional screenshot → vision

async function runVision(tab, page) {
  try {
    await sendToTab(tab.id, { type: "TF_BLUR_SENSITIVE", on: true });
    let dataUrl;
    try {
      await new Promise((r) => setTimeout(r, 150)); // let the blur paint
      dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 65 });
    } finally {
      await sendToTab(tab.id, { type: "TF_BLUR_SENSITIVE", on: false }).catch(() => {});
    }
    const blob = await (await fetch(dataUrl)).blob();
    const body = new FormData();
    body.append("image", blob, "screen.jpg");
    body.append("url", page.url || "");
    body.append("title", page.title || "");
    body.append("dom", JSON.stringify({ text: page.ctx.text, fields: page.ctx.fields }));
    const out = await fetchJson("/api/vision", { method: "POST", body }, 70000);
    if (out && out.page_context) st.vision = { tabId: tab.id, url: page.url, ctx: out.page_context };
  } catch (e) {
    // Any vision error: keep the DOM read.
    st.vision = null;
    log(`vision skipped: ${e.message} — using the page's HTML only`);
  }
}

// ------------------------------------------------------------------ audio out

function stopAudio() {
  if (st.audio) {
    st.audio.pause();
    st.audio = null;
  }
  SP.stopSpeaking();
}

function playWav(b64) {
  return new Promise((resolve) => {
    const a = new Audio(`data:audio/wav;base64,${b64}`);
    st.audio = a;
    a.onended = () => resolve(true);
    a.onpause = () => resolve(true);
    a.onerror = () => resolve(false);
    a.play().catch(() => resolve(false));
  });
}

/** Bulbul when the key is set, else (or on failure) the browser voice. Returns what spoke. */
async function speakReply(text, lang, timings) {
  if (!text) return "none";
  if (st.keySet) {
    const t = performance.now();
    try {
      const out = await postJson("/api/tts", { text, language: lang }, 30000);
      timings.tts = Math.round(performance.now() - t);
      if (out.audio_b64 && (await playWav(out.audio_b64))) return out.model || "tts";
    } catch (e) {
      if (e.code === "sarvam_key_not_set") setDemo();
    }
  }
  const r = await SP.speak(text, lang);
  return r.voice ? "browser voice" : `browser voice (no ${langName(lang)} voice installed)`;
}

/** The language to apologise in when we have no transcript to detect it from. */
function currentLang() {
  return st.langChoice !== "auto" ? st.langChoice : st.lastLang || "en-IN";
}

/** Nothing usable was recorded: say so plainly (never "speech service failed"). */
function notHeard(why) {
  const lang = currentLang();
  const text = L.phrase(L.NOT_HEARD, lang);
  $("interim").textContent = text;
  if (why) log([`no speech: ${why}`]);
  render();
  void speakReply(text, lang, {});
}

// ------------------------------------------------------------------ recording

function canTalk() {
  return st.backend === "ok" && !!st.tab && !st.restricted && !(st.reading && !st.page) && !busy();
}

function micReady() {
  if (st.mic !== "granted") return false;
  return st.keySet ? A.recorderSupported() : SP.recognitionSupported();
}

function setLevel(level) {
  $("level").firstElementChild.style.width = `${Math.round(level * 100)}%`;
}

function demoLang() {
  return st.langChoice !== "auto" ? st.langChoice : st.lastLang || "hi-IN";
}

function startRecording(trigger) {
  if (st.step === "recording") return;
  if (!canTalk() || !micReady()) return;
  stopAudio();
  st.step = "recording";
  st.recTrigger = trigger;
  st.recLive = false;
  $("interim").textContent = "Starting mic…";
  const startedAt = Date.now();
  if (st.keySet) {
    const session = A.startRecording(setLevel);
    st.session = { kind: "sarvam", session };
    session.ready.then((info) => {
      if (!info || !st.session || st.session.session !== session) return;
      st.recLive = true;
      st.lastMic = info;
      A.beep();
      $("interim").textContent = "Listening…";
      log([`mic: press → recording ${info.delayMs} ms (${info.warm ? "mic already open" : "mic opened on press"})`]);
      render();
    }, () => {});
    session.ready.catch((e) => {
      if (st.session && st.session.session === session) {
        clearRecordingTimers();
        st.session = null;
        st.step = "";
        $("interim").textContent = e.message;
        if (e.name === "NotAllowedError") st.mic = "prompt";
        void checkMic();
        render();
      }
    });
  } else {
    const lang = demoLang();
    try {
      const l = SP.listen(lang, (t) => {
        $("interim").textContent = t || "Listening…";
      });
      st.session = { kind: "browser", l, lang };
      st.recLive = true;
      $("interim").textContent = "Listening…";
    } catch (e) {
      st.step = "";
      $("interim").textContent = `Browser speech failed: ${e.message}`;
      render();
      return;
    }
  }
  st.recordTimer = setTimeout(() => void stopRecording("cap"), MAX_RECORD_MS);
  st.countdownTimer = setInterval(() => {
    const left = MAX_RECORD_MS - (Date.now() - startedAt);
    if (left <= MAX_RECORD_MS - COUNTDOWN_FROM_MS) $("btnMic").textContent = `Listening… ${Math.ceil(left / 1000)}`;
  }, 250);
  render();
}

function clearRecordingTimers() {
  clearTimeout(st.recordTimer);
  clearInterval(st.countdownTimer);
  st.recordTimer = 0;
  st.countdownTimer = 0;
}

async function stopRecording(reason) {
  if (st.step !== "recording" || !st.session) return;
  clearRecordingTimers();
  const s = st.session;
  st.session = null;
  st.recTrigger = "";
  st.recLive = false;
  setLevel(0);
  const capNote = "Stopped at 25 seconds — sending what I heard. Hold again to add more.";
  if (s.kind === "sarvam") {
    st.step = "transcribing";
    render();
    const rec = await s.session.stop();
    st.step = "";
    if (!rec) return notHeard("released before the mic started");
    if (rec.durationMs < MIN_AUDIO_MS) return notHeard(`recording too short (${Math.round(rec.durationMs)} ms)`);
    if (!rec.blob || rec.blob.size <= 44) return notHeard("empty recording"); // 44 = WAV header only
    $("interim").textContent = reason === "cap" ? capNote : "";
    await runTurn({ blob: rec.blob });
  } else {
    s.l.stop();
    let text = "";
    try {
      text = await s.l.done;
    } catch (e) {
      st.step = "";
      $("interim").textContent = `Browser speech error: ${e.message}`;
      if (e.message === "not-allowed") void checkMic();
      render();
      return;
    }
    st.step = "";
    if (!text) return notHeard("browser speech heard nothing");
    if (reason === "cap") $("interim").textContent = capNote;
    await runTurn({ text, lang: s.lang });
  }
}

function toggleRecording() {
  if (st.step === "recording") void stopRecording("toggle");
  else startRecording("command");
}

// ------------------------------------------------------------------ one turn

function pickLanguage(detected, probability) {
  if (st.langChoice !== "auto") return st.langChoice;
  if (!detected || detected === "unknown") return st.lastLang || "auto";
  if (probability != null && probability < LOW_CONFIDENCE && st.lastLang) return st.lastLang;
  return detected;
}

/**
 * Typed text in Auto: let the backend detect the language from the script.
 * Only a very short Latin-only reply ("ok", "haan", "yes") keeps the previous
 * turn's language, because there is nothing to detect from.
 */
function typedLanguage(text) {
  const latinOnly = !/[^\u0000-ɏ\s\d.,!?'"-]/.test(text);
  const short = text.split(/\s+/).filter(Boolean).length <= 3;
  if (latinOnly && short && st.lastLang) return st.lastLang;
  return "auto";
}

function setDemo() {
  st.keySet = false;
  renderLanguages();
  render();
}

async function postStt(blob) {
  const fd = new FormData();
  fd.append("audio", blob, "speech.wav");
  fd.append("language", st.langChoice === "auto" ? "auto" : st.langChoice);
  const stateField = (st.page?.ctx.fields || []).find((f) => /state/i.test(`${f.key} ${f.label}`) && f.value);
  if (stateField) fd.append("state", stateField.value);
  // Above the backend's worst case (20 s attempt + one retry), so a slow Sarvam
  // call is not cut off here and reported as a failure.
  return fetchJson("/api/stt", { method: "POST", body: fd }, 45000);
}

function appendConversation(userText, reply, lang, detectedNote) {
  $("threadEmpty").hidden = true;
  const item = document.createElement("li");
  item.className = "turn";
  const bubble = (cls, who, text) => {
    const p = document.createElement("p");
    p.className = `bubble ${cls}`;
    const w = document.createElement("span");
    w.className = "who";
    w.textContent = who;
    const t = document.createElement("span");
    t.textContent = text;
    p.append(w, t);
    return p;
  };
  item.append(
    bubble("user", detectedNote ? `You · ${detectedNote}` : "You", userText),
    bubble("reply", `TalkFill · ${langName(lang)}`, reply || ""),
  );
  $("thread").append(item);
  item.scrollIntoView({ block: "nearest" });
}

/** The page refused some writes: ask the backend for a reply that says so. */
async function reconcile(turn, actions, applied, page, timings, notes) {
  const results = applied && applied.ok && Array.isArray(applied.results) ? applied.results : null;
  const byField = new Map(actions.map((a) => [String(a.field), a]));
  const failed = results
    ? results.filter((r) => !r.ok).map((r) => ({ field: r.field, value: String(byField.get(r.field)?.value ?? r.value ?? ""), code: r.code || "not_applied" }))
    : actions.map((a) => ({ field: String(a.field), value: String(a.value ?? ""), code: "page_unreachable" }));
  if (!failed.length) return null;
  const ok = results
    ? results.filter((r) => r.ok).map((r) => {
        const a = byField.get(r.field) || {};
        return { field: r.field, op: a.op === "clear" ? "clear" : "set", value: a.op === "clear" ? "" : String(r.value ?? a.value ?? "") };
      })
    : [];
  const t = performance.now();
  try {
    const out = await postJson(
      "/api/readback",
      {
        language: turn.language,
        intent: turn.intent,
        page_context: page.ctx,
        form_state: (applied && applied.form_state) || page.form_state,
        applied: ok,
        failed,
        rejected: turn.rejected || [],
      },
      15000,
    );
    timings.readback = Math.round(performance.now() - t);
    notes.push(...(out.notes || []));
    return { text: out.reply_text, source: `readback:${out.reply_source}`, missing: out.missing_required, failed };
  } catch (e) {
    notes.push(`readback failed: ${e.message}`);
    return { text: L.phrase(L.FILL_FAILED, turn.language), source: "local", missing: null, failed };
  }
}

async function runTurn({ blob, text, lang: browserLang }) {
  if (!canTalk()) return;
  const tab = st.tab;
  const timings = {};
  const notes = [];
  const debug = [];
  let transcript = String(text || "").trim();
  let language = browserLang || (st.langChoice === "auto" ? typedLanguage(transcript) : st.langChoice);
  let detectedNote = "";
  if (blob && st.lastMic) debug.push(`mic: press → recording ${st.lastMic.delayMs} ms (${st.lastMic.warm ? "warm" : "cold"})`);
  const myTurn = ++st.turnId;
  stopAudio();
  st.step = blob ? "transcribing" : "understanding";
  render();
  try {
    const tRead = performance.now();
    const readP = freshRead(tab.id).then((p) => {
      timings.read = Math.round(performance.now() - tRead);
      return p;
    });
    readP.catch(() => {}); // handled below

    if (blob) {
      const t = performance.now();
      let heard;
      try {
        heard = await postStt(blob);
      } catch (e) {
        if (e.code === "sarvam_key_not_set") {
          setDemo();
          $("interim").textContent = "Sarvam key not set — switched to Demo Mode (browser speech). Hold the button again.";
          return;
        }
        if (e.status === 422) return notHeard(`backend: ${e.message}`); // empty audio, not a service failure
        const say = st.lastLang || (st.langChoice !== "auto" ? st.langChoice : "en-IN");
        $("interim").textContent = `Speech-to-text failed: ${e.message}`;
        log([`ERROR stt: ${e.message}`]);
        void SP.speak(L.phrase(L.STT_FAILED, say), say);
        return;
      }
      timings.stt = Math.round(performance.now() - t);
      transcript = String(heard.transcript || "").trim();
      language = pickLanguage(heard.language, heard.language_probability);
      st.lastDetected = heard.language;
      const prob = heard.language_probability != null ? ` (${Number(heard.language_probability).toFixed(2)})` : "";
      detectedNote = heard.language && heard.language !== "unknown" ? `detected ${langName(heard.language)}${prob}` : "language not detected";
      debug.push(`stt: ${heard.model || "?"} · ${heard.language}${prob} → reply language ${language}`);
    }
    if (!transcript) {
      if (blob) return notHeard("speech-to-text returned no words");
      $("interim").textContent = "Type something first.";
      return;
    }
    $("interim").textContent = transcript;

    const page = await readP;
    st.page = page;
    if (page.notice) {
      $("interim").textContent = page.notice; // editor screen: nothing here is an answer to fill
      return;
    }
    const ctx = withVision(page.ctx);

    st.step = "understanding";
    render();
    const tb = performance.now();
    const turn = await postJson(
      "/api/brain",
      {
        transcript,
        language,
        page_context: ctx,
        form_state: page.form_state,
        history: st.history.slice(-3),
      },
      45000,
    );
    timings.brain = Math.round(performance.now() - tb);
    notes.push(...(turn.notes || []));

    const actions = Array.isArray(turn.actions) ? turn.actions : [];
    let applied = null;
    if (actions.length) {
      st.step = "filling";
      render();
      const tf = performance.now();
      try {
        applied = await sendToTab(tab.id, { type: "TF_APPLY", actions });
      } catch (e) {
        applied = { ok: false, error: e.message };
      }
      timings.fill = Math.round(performance.now() - tf);
    }

    let reply = turn.reply_text || "";
    let replySource = turn.reply_source || "";
    let missing = turn.missing_required || [];
    let failed = [];
    if (actions.length) {
      const fixed = await reconcile(turn, actions, applied, page, timings, notes);
      if (fixed) {
        reply = fixed.text;
        replySource = fixed.source;
        if (fixed.missing) missing = fixed.missing;
        failed = fixed.failed;
      }
    }

    const replyLang = turn.language || (language !== "auto" ? language : "en-IN");
    st.lastLang = replyLang;
    st.history = [...st.history, { user: transcript, reply }].slice(-3);
    appendConversation(transcript, reply, replyLang, detectedNote);
    if ($("typed").value.trim() === transcript) $("typed").value = "";
    $("interim").textContent = "";
    $("langNote").textContent = detectedNote ? `Last turn: ${detectedNote}` : "";
    const required = (page.ctx.fields || []).some((f) => f.required);
    $("doneHint").hidden = !(required && actions.length && missing.length === 0 && failed.length === 0);
    if (applied && applied.form_state) {
      st.page = { ...page, form_state: applied.form_state };
    }

    debug.push(
      `transcript: ${transcript}`,
      `intent: ${turn.intent} · engine: ${turn.engine} (${turn.model})`,
      `actions: ${JSON.stringify(actions)}`,
    );
    if (applied) {
      const rows = applied.ok ? applied.results.map((r) => `  ${r.field}: ${r.ok ? "ok" : `${r.code} ${r.error || ""}`}`) : [`  ${applied.error}`];
      debug.push("fill:", ...rows);
    }
    if (turn.rejected && turn.rejected.length) debug.push(`rejected: ${JSON.stringify(turn.rejected)}`);
    debug.push(`missing: ${missing.join(", ") || "none"}`, `reply (${replySource}, ${replyLang}): ${reply}`);

    // Speak. The mic stays usable while the reply plays (pressing it interrupts).
    st.step = "speaking";
    render();
    const voice = await speakReply(reply, replyLang, timings);
    debug.push(`voice: ${voice}`, `context: ${ctx.source}`, `timings ms: ${JSON.stringify(timings)}`);
    if (notes.length) debug.push(`notes: ${JSON.stringify(notes)}`);
    log(debug);
  } catch (e) {
    $("interim").textContent = e.message;
    log([...debug, `ERROR: ${e.message}`]);
    if (e.network) void checkHealth();
  } finally {
    // A newer turn (or a recording) may have started while this reply played.
    if (myTurn === st.turnId && st.step !== "recording") st.step = "";
    render();
    if (st.rereadQueued && !busy()) {
      st.rereadQueued = false;
      scheduleRead(0);
    }
  }
}

// ------------------------------------------------------------------ rendering

function renderLanguages() {
  const sel = $("lang");
  const keep = st.langChoice;
  sel.replaceChildren();
  const auto = document.createElement("option");
  auto.value = "auto";
  auto.textContent = st.keySet ? "Auto — detect any language (recommended)" : "Auto (needs the Sarvam key)";
  auto.disabled = !st.keySet && st.backend === "ok";
  sel.append(auto);
  for (const l of st.languages) {
    const o = document.createElement("option");
    o.value = l.code;
    o.textContent = `${l.name} (${l.code})`;
    sel.append(o);
  }
  sel.value = keep;
  if (sel.value !== keep) sel.value = "auto";
}

function baseReason() {
  if (st.backend === "checking") return "Checking backend…";
  if (st.backend === "down") return st.backendError;
  if (!st.tab) return "No active tab.";
  if (st.restricted) return st.restricted;
  if (st.reading && !st.page) return "Reading this page…";
  if (busy() && st.step !== "recording") return `Busy: ${STEP_LABEL[st.step]}`;
  return "";
}

function micReason() {
  const base = baseReason();
  if (base) return base;
  if (st.mic === "denied") return "Microphone blocked for TalkFill — see the card above.";
  if (st.mic !== "granted") return "Allow the microphone first (card above). You can still type.";
  if (st.keySet && !A.recorderSupported()) return "This Chrome cannot record audio. Type instead.";
  if (!st.keySet && !SP.recognitionSupported()) return "Browser speech is not available. Type instead.";
  return "";
}

function pageSummary() {
  const p = st.page;
  if (!p) return st.readError ? `Couldn't read this page: ${st.readError}` : "";
  if (p.notice) return p.notice; // form builder's editor, e.g. Google Forms /edit
  const fields = p.ctx.fields || [];
  if (!fields.length) return `${p.title || p.url} · no form fields — you can still ask about this page.`;
  const required = fields.filter((f) => f.required);
  const empty = required.filter((f) => !String(p.form_state[f.key] || f.value || "").trim());
  const vision = st.vision && st.vision.url === p.url ? " · vision" : "";
  return `${p.title || p.url} · ${fields.length} fields · ${empty.length} required empty${vision}`;
}

/**
 * Keep one mic stream open while the panel is ready and visible, so a press
 * records at once. Closed when the panel is hidden; reopened when shown.
 * Demo Mode uses Chrome speech recognition and needs no stream.
 */
function syncWarmMic() {
  const want =
    st.keySet && st.backend === "ok" && st.mic === "granted" && !document.hidden && A.recorderSupported();
  if (want && !A.micOpen()) {
    A.openMic().catch((e) => {
      if (e.name === "NotAllowedError") void checkMic();
    });
  } else if (!want && A.micOpen() && st.step !== "recording") {
    A.closeMic();
  }
}

function render() {
  const base = baseReason();
  const recording = st.step === "recording";

  // Status line
  const status = $("status");
  if (base) {
    status.textContent = base;
    status.className = `status ${st.backend === "down" || st.restricted ? "warn" : "muted"}`;
  } else if (st.step) {
    status.textContent = STEP_LABEL[st.step];
    status.className = "status ok";
  } else {
    status.textContent = st.keySet ? "Ready — hold the button and speak any language." : "Ready (Demo Mode).";
    status.className = "status ok";
  }
  $("pageInfo").textContent = st.restricted || st.backend !== "ok" ? "" : pageSummary();
  $("demoBanner").hidden = !(st.backend === "ok" && !st.keySet);

  // Microphone card
  const needMic = st.backend === "ok" && st.mic !== "granted";
  $("micCard").hidden = !needMic;
  if (st.mic === "denied") {
    $("micCardText").textContent =
      "Microphone is blocked for TalkFill. Open chrome://settings/content/microphone, allow TalkFill, then come back.";
  } else {
    $("micCardText").textContent =
      'Chrome needs your permission once. A tab opens; click "Allow microphone", allow the prompt, and you\'ll be brought back here.';
  }

  // Mic button
  const mic = $("btnMic");
  mic.hidden = needMic;
  $("level").hidden = needMic;
  const micWhy = micReason();
  mic.disabled = !recording && !!micWhy;
  const live = recording && st.recLive;
  mic.classList.toggle("listening", live);
  mic.classList.toggle("starting", recording && !live);
  mic.classList.toggle("speaking", st.step === "speaking");
  if (!recording) mic.textContent = st.step === "speaking" ? "Hold to speak (interrupts)" : "Hold to speak";
  else if (!live) mic.textContent = "Starting mic…";
  else if (!mic.textContent.startsWith("Listening")) mic.textContent = "Listening… release to send";
  syncWarmMic();
  $("micReason").textContent = recording ? "" : micWhy;

  // Text + review
  const textWhy = base;
  $("typed").disabled = !!textWhy;
  $("btnSend").disabled = !!textWhy;
  $("btnReview").disabled = !!textWhy || !(st.page && st.page.ctx.fields.length);
  $("textReason").textContent = textWhy && !needMic ? "" : textWhy;

  // Language picker
  $("lang").disabled = recording || busy();
  if (!st.keySet && st.backend === "ok" && st.langChoice === "auto") {
    $("langNote").textContent = `Demo Mode needs a fixed language — using ${langName(demoLang())}.`;
  }
}

// ------------------------------------------------------------------ wiring

function isTextEntry(el) {
  if (!el) return false;
  return el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT" || el.isContentEditable;
}

function wire() {
  const mic = $("btnMic");
  mic.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    startRecording("pointer");
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) {
    mic.addEventListener(ev, () => {
      if (st.recTrigger === "pointer") void stopRecording("release");
    });
  }

  // Space = hold to talk, only while this panel has focus.
  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || isTextEntry(e.target)) return;
    if (e.target && e.target.tagName === "BUTTON" && e.target !== mic) return;
    e.preventDefault();
    if (!e.repeat) startRecording("space");
  });
  document.addEventListener("keyup", (e) => {
    if (e.code !== "Space" || isTextEntry(e.target)) return;
    if (e.target && e.target.tagName === "BUTTON" && e.target !== mic) return;
    e.preventDefault();
    if (st.recTrigger === "space") void stopRecording("release");
  });
  // A lost keyup / pointerup would leave the mic on: stop when the panel loses focus.
  window.addEventListener("blur", () => {
    if (st.recTrigger === "space" || st.recTrigger === "pointer") void stopRecording("release");
    void checkMic();
  });
  window.addEventListener("focus", () => void checkMic());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && (st.recTrigger === "space" || st.recTrigger === "pointer")) void stopRecording("release");
    if (!document.hidden) void checkMic();
    syncWarmMic();
  });

  $("btnMicPerm").addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("permission.html") });
  });

  $("btnSend").addEventListener("click", () => {
    const text = $("typed").value.trim();
    if (text) void runTurn({ text });
  });
  $("typed").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      $("btnSend").click();
    }
  });
  $("btnReview").addEventListener("click", () => void runTurn({ text: "review", lang: st.lastLang || undefined }));
  $("btnClear").addEventListener("click", () => {
    st.history = [];
    $("thread").replaceChildren();
    $("threadEmpty").hidden = false;
    $("doneHint").hidden = true;
  });

  $("lang").addEventListener("change", async () => {
    st.langChoice = $("lang").value;
    await chrome.storage.local.set({ langChoice: st.langChoice });
    $("langNote").textContent = "";
    render();
  });

  $("btnSaveSettings").addEventListener("click", () => void saveSettings());
  $("btnReread").addEventListener("click", () => {
    st.vision = null;
    void readPage();
  });
  $("btnCopyCtx").addEventListener("click", async () => {
    const ctx = st.page ? withVision(st.page.ctx) : null;
    await navigator.clipboard.writeText(JSON.stringify(ctx, null, 2));
    log("Page context copied to the clipboard.");
  });

  const samples = $("samples");
  for (const s of L.SAMPLES) {
    const o = document.createElement("option");
    o.value = s.text;
    o.textContent = s.label;
    samples.append(o);
  }
  samples.addEventListener("change", () => {
    if (samples.value) $("typed").value = samples.value;
    samples.value = "";
  });

  // Tabs in this window: follow the active one; re-read on navigation.
  chrome.tabs.onActivated.addListener(({ windowId }) => {
    if (windowId === st.windowId) void trackActiveTab();
  });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (tab.windowId !== st.windowId || !tab.active) return;
    if (info.url || info.status === "complete") {
      if (st.tab && st.tab.id === tabId && info.url && info.url !== st.tab.url) st.vision = null;
      void trackActiveTab();
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === "TF_PAGE_CHANGED") {
      if (sender.tab && st.tab && sender.tab.id === st.tab.id) scheduleRead(100);
      return;
    }
    if (msg.type === "TF_TOGGLE_RECORDING") {
      chrome.windows.getLastFocused().then((w) => {
        if (w && w.id === st.windowId) {
          toggleRecording();
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false });
        }
      });
      return true;
    }
  });

  chrome.commands.getAll().then((cmds) => {
    const c = cmds.find((x) => x.name === "toggle-recording");
    $("shortcut").textContent = c && c.shortcut ? c.shortcut : "set a shortcut at chrome://extensions/shortcuts";
  });
}

async function init() {
  wire();
  await loadSettings();
  renderLanguages();
  render();
  const win = await chrome.windows.getCurrent();
  st.windowId = win.id;
  await Promise.all([checkHealth(), checkMic()]);
  await trackActiveTab();
}

void init();
