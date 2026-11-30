/**
 * Side panel UI: inspect live tab, speech/text → backend /api/brain → fill page
 * → /api/tts (Sarvam voice; browser voice if no key or TTS fails).
 * Speech-to-text here is still Chrome's own recognition (not /api/stt yet).
 */
const API_BASE = "http://localhost:8000";
const $ = (id) => document.getElementById(id);

const state = {
  busy: false,
  recognition: null,
  history: [], // last 3 turns: [{user, reply}]
  audio: null,
};

// Logical TalkFill fields the brain may fill on CPGRAMS Registration (no captcha).
const FIELDS = [
  { key: "name", label: "Name", type: "text", required: true },
  { key: "gender", label: "Gender", type: "radio", required: true, options: ["Male", "Female", "Transgender"] },
  { key: "address", label: "Address", type: "textarea", required: true },
  { key: "country", label: "Country", type: "select", required: true, options: ["India"] },
  { key: "state", label: "State", type: "select", required: true },
  { key: "district", label: "District", type: "select", required: true },
  { key: "pincode", label: "Pincode", type: "text", required: true },
  { key: "mobile", label: "Mobile Number", type: "text", required: true },
  { key: "phone", label: "Phone Number", type: "text", required: false },
  { key: "email", label: "E-mail Address", type: "email", required: false },
];

function log(text) {
  $("log").textContent = text;
}

async function apiHealth() {
  const r = await fetch(`${API_BASE}/api/health`);
  if (!r.ok) throw new Error(`health HTTP ${r.status}`);
  return r.json();
}

async function postJson(path, body) {
  const r = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    let detail = `HTTP ${r.status}`;
    try {
      const j = await r.json();
      detail = j.error || (typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail)) || detail;
    } catch (_) {
      /* keep status */
    }
    const err = new Error(`${path}: ${detail}`);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

/** One LLM call (or rule parser without a key) → intent, actions, reply_text. */
function brain(transcript, language, form_state, tab) {
  const fields = FIELDS.map((f) => ({ ...f, value: form_state[f.key] || "" }));
  return postJson("/api/brain", {
    transcript,
    language,
    page_context: { url: tab?.url || "", title: tab?.title || "", text: "", fields },
    form_state,
    history: state.history.slice(-3),
  });
}

/** Sarvam voice for the reply; throws (503/502) so the caller can use the browser voice. */
function tts(text, language) {
  return postJson("/api/tts", { text, language });
}

async function activeTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] || null;
}

async function sendToTab(message) {
  const tab = await activeTab();
  if (!tab?.id) throw new Error("No active tab");
  if (!tab.url || !tab.url.includes("pgportal.gov.in")) {
    throw new Error("Active tab must be pgportal.gov.in (open Registration)");
  }
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    // Content script may not be injected yet (page opened before install).
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["mapping.js", "fillLive.js", "content.js"],
    });
    return chrome.tabs.sendMessage(tab.id, message);
  }
}

function stopAudio() {
  if (state.audio) state.audio.pause();
  state.audio = null;
  if (window.speechSynthesis) window.speechSynthesis.cancel();
}

/** Sarvam audio if available, else the browser voice. */
async function speakReply(text, lang) {
  if (!text) return "none";
  stopAudio();
  try {
    const spoken = await tts(text, lang);
    const a = new Audio(`data:audio/wav;base64,${spoken.audio_b64}`);
    state.audio = a;
    await a.play();
    return spoken.model;
  } catch (_) {
    speak(text, lang);
    return "browser voice";
  }
}

function speak(text, lang) {
  if (!text || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang || "hi-IN";
  window.speechSynthesis.speak(u);
}

async function refreshStatus() {
  try {
    const h = await apiHealth();
    const mode = h.sarvam_key_set ? "Sarvam key set" : "Demo Mode (rules parser)";
    $("backendStatus").innerHTML = `<span class="ok">Backend OK</span> — ${mode} · LLM ${h.models?.llm || "?"}`;
  } catch (e) {
    $("backendStatus").innerHTML = `<span class="err">Backend down</span> — start with docker compose or uvicorn on :8000 (${e.message})`;
  }

  try {
    const tab = await activeTab();
    if (!tab?.url?.includes("pgportal.gov.in")) {
      $("pageStatus").textContent = "Open https://pgportal.gov.in/Registration then Inspect";
      $("btnMic").disabled = true;
      return;
    }
    const ping = await sendToTab({ type: "TALKFILL_PING" });
    $("pageStatus").innerHTML = `<span class="ok">Page connected</span> — ${ping.url}`;
    $("btnMic").disabled = false;
  } catch (e) {
    $("pageStatus").innerHTML = `<span class="warn">Page not ready</span> — ${e.message}`;
    $("btnMic").disabled = true;
  }
}

async function runTurn(transcript) {
  if (!transcript.trim()) return;
  if (state.busy) return;
  state.busy = true;
  $("btnSend").disabled = true;
  $("btnMic").disabled = true;
  try {
    const inspect = await sendToTab({ type: "TALKFILL_GET_STATE" });
    if (!inspect.ok) throw new Error(inspect.error || "get state failed");
    const lang = $("lang").value;
    const tab = await activeTab();
    const formState = inspect.form_state || {};
    const t0 = performance.now();
    const turn = await brain(transcript, lang, formState, tab);
    const brainMs = Math.round(performance.now() - t0);
    const applied = await sendToTab({
      type: "TALKFILL_APPLY",
      actions: turn.actions || [],
    });
    if (!applied.ok) throw new Error(applied.error || "apply failed");
    state.history = [...state.history, { user: transcript, reply: turn.reply_text }].slice(-3);

    const fillLines = (applied.results || [])
      .map((r) => `${r.logical || r.field}: ${r.ok ? "ok" : r.error}`)
      .join("\n");
    const lines = [
      `intent: ${turn.intent} · engine: ${turn.engine} (${turn.model}) · brain ${brainMs} ms`,
      `transcript: ${transcript}`,
      `actions: ${JSON.stringify(turn.actions)}`,
      `fill:\n${fillLines}`,
      `missing: ${(turn.missing_required || []).join(", ") || "(none)"}`,
      `reply (${turn.reply_source}): ${turn.reply_text}`,
    ];
    log(lines.join("\n"));
    const t1 = performance.now();
    const voice = await speakReply(turn.reply_text, turn.language || lang);
    log([...lines, `voice: ${voice} · tts ${Math.round(performance.now() - t1)} ms`].join("\n"));
  } catch (e) {
    log(`ERROR: ${e.message}`);
  } finally {
    state.busy = false;
    $("btnSend").disabled = false;
    $("btnMic").disabled = false;
  }
}

function browserStt() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  const rec = new SR();
  rec.continuous = false;
  rec.interimResults = true;
  rec.lang = $("lang").value;
  return rec;
}

function wireMic() {
  const btn = $("btnMic");
  let rec = null;
  let finalText = "";

  const start = () => {
    if (state.busy) return;
    rec = browserStt();
    if (!rec) {
      log("ERROR: Web Speech not available in this panel — use typed turn, or open Mic permission tab in Chrome.");
      return;
    }
    finalText = "";
    $("interim").textContent = "Listening…";
    btn.classList.add("listening");
    btn.textContent = "Listening… release to stop";
    rec.onresult = (ev) => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const t = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) finalText += t;
        else interim += t;
      }
      $("interim").textContent = finalText || interim;
    };
    rec.onerror = (ev) => {
      $("interim").textContent = `STT error: ${ev.error}`;
    };
    rec.onend = () => {
      btn.classList.remove("listening");
      btn.textContent = "Hold to speak";
      const text = (finalText || $("interim").textContent || "").trim();
      if (text && text !== "Listening…") void runTurn(text);
    };
    try {
      rec.start();
    } catch (e) {
      log(`ERROR: mic start — ${e.message}. Click Mic permission.`);
    }
    state.recognition = rec;
  };

  const stop = () => {
    try {
      state.recognition?.stop();
    } catch (_) {
      /* ignore */
    }
  };

  btn.addEventListener("mousedown", start);
  btn.addEventListener("mouseup", stop);
  btn.addEventListener("mouseleave", stop);
  btn.addEventListener("touchstart", (e) => {
    e.preventDefault();
    start();
  });
  btn.addEventListener("touchend", (e) => {
    e.preventDefault();
    stop();
  });
}

$("btnInspect").addEventListener("click", async () => {
  try {
    const info = await sendToTab({ type: "TALKFILL_INSPECT" });
    if (!info.ok) throw new Error(info.error || "inspect failed");
    log(JSON.stringify(info, null, 2));
    $("pageStatus").innerHTML = `<span class="ok">Inspected</span> — ${info.fields.filter((f) => f.present).length} fields · select2=${info.select2}`;
    $("btnMic").disabled = false;
  } catch (e) {
    log(`ERROR: ${e.message}`);
  }
});

$("btnMicPerm").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("permission.html") });
});

$("btnSend").addEventListener("click", () => {
  void runTurn($("typed").value);
});

wireMic();
void refreshStatus();
setInterval(() => void refreshStatus(), 8000);
