/**
 * Side panel: Read screen → /api/vision, then a conversation on that page context.
 * Speech-to-text is Chrome's Web Speech API. Replies use /api/tts, then the browser voice.
 * Scripts are injected into the active tab (pageReader.js, fillAny.js, content.js).
 */
const API_BASE = "http://localhost:8000";
const $ = (id) => document.getElementById(id);

const state = {
  busy: false,
  ready: false,
  recognition: null,
  audio: null,
  history: [],
  pageContext: null,
  readTabId: null,
  readUrl: "",
  statusText: "",
  statusClass: "muted",
};

let lastGate = "";

function log(text) {
  $("log").textContent = text;
}

function showPageStatus(kind, text) {
  const el = $("pageStatus");
  el.className = `status ${kind || "muted"}`;
  el.textContent = text;
}

function setBackend(kind, text) {
  const el = $("backendStatus");
  el.replaceChildren();
  const mark = document.createElement("span");
  mark.className = kind;
  mark.textContent = kind === "ok" ? "Backend OK" : "Backend down";
  el.append(mark, document.createTextNode(` — ${text}`));
}

function setControls() {
  const talk = state.ready && !state.busy;
  $("btnMic").disabled = !talk;
  $("typed").disabled = !talk;
  $("btnSend").disabled = !talk;
  $("btnRead").disabled = state.busy;
}

function clip(text, n = 140) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  if (!flat) return "(no page text)";
  if (flat.length <= n) return flat;
  return `${flat.slice(0, n).trimEnd()}…`;
}

function restrictedReason(url) {
  if (!url) return "No active tab. Open an http or https page, then Read screen.";
  if (url.startsWith("chrome-extension://")) {
    return "This is an extension page. Open an http or https form, then Read screen.";
  }
  if (url.startsWith("chrome://") || url.startsWith("chrome-untrusted://")) {
    return "TalkFill can't read a chrome:// page. Open an http or https form, then Read screen.";
  }
  if (!/^https?:\/\//i.test(url)) {
    return "TalkFill reads http and https pages. Open a form, then Read screen.";
  }
  return "";
}

function sameScreen(tab) {
  return !!(
    state.pageContext &&
    tab &&
    tab.id === state.readTabId &&
    tab.url === state.readUrl &&
    !restrictedReason(tab.url)
  );
}

function normalizeContext(ctx) {
  return {
    url: ctx?.url ? String(ctx.url) : "",
    title: ctx?.title ? String(ctx.title) : "",
    text: ctx?.text ? String(ctx.text) : "",
    fields: Array.isArray(ctx?.fields) ? ctx.fields : [],
  };
}

/** Keep stored text, keys, labels, and options. Replace values from the live form. */
function overlayValues(stored, formState, freshFields) {
  const byKey = new Map();
  for (const field of freshFields || []) {
    if (field && field.key != null) byKey.set(String(field.key), field);
  }
  const form =
    formState && typeof formState === "object" && !Array.isArray(formState) ? formState : null;
  return {
    url: stored.url,
    title: stored.title,
    text: stored.text,
    fields: (stored.fields || [])
      .filter((field) => field && field.key != null)
      .map((field) => {
        let value = field.value ?? "";
        if (form && Object.prototype.hasOwnProperty.call(form, field.key)) {
          value = form[field.key] ?? "";
        } else if (byKey.has(String(field.key))) {
          const freshValue = byKey.get(String(field.key)).value;
          if (freshValue !== undefined) value = freshValue ?? "";
        }
        return {
          ...field,
          key: field.key,
          label: field.label,
          type: field.type,
          required: field.required,
          options: field.options,
          value,
        };
      }),
  };
}

function valuesAfterFill(applied) {
  if (!applied?.ok) return null;
  const form = applied.form_state;
  if (form && typeof form === "object" && !Array.isArray(form) && Object.keys(form).length) {
    return form;
  }
  const written = {};
  for (const row of applied.results || []) {
    if (row?.ok && row.field != null) written[row.field] = row.value ?? "";
  }
  return Object.keys(written).length ? written : null;
}

function plainFormState(read) {
  const form = read?.form_state;
  if (form && typeof form === "object" && !Array.isArray(form)) return form;
  const out = {};
  for (const field of read?.fields || []) {
    if (field && field.key != null) out[field.key] = field.value ?? "";
  }
  return out;
}

function errorText(payload, status) {
  if (!payload) return `HTTP ${status}`;
  if (typeof payload.error === "string" && payload.error) return payload.error;
  if (typeof payload.detail === "string" && payload.detail) return payload.detail;
  if (payload.detail != null) {
    try {
      return JSON.stringify(payload.detail);
    } catch {
      /* fall through */
    }
  }
  return `HTTP ${status}`;
}

function dataUrlToBlob(dataUrl) {
  const comma = String(dataUrl || "").indexOf(",");
  if (comma < 0) throw new Error("Screen capture did not return an image.");
  const header = dataUrl.slice(0, comma);
  const b64 = dataUrl.slice(comma + 1).replace(/\s/g, "");
  const mime = (header.match(/^data:([^;,]+)/i) || [])[1] || "image/jpeg";
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function apiHealth() {
  const res = await fetch(`${API_BASE}/api/health`);
  if (!res.ok) throw new Error(`health HTTP ${res.status}`);
  return res.json();
}

async function postJson(path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let payload = null;
  const raw = await res.text();
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = { error: raw.slice(0, 300) };
    }
  }
  if (!res.ok) {
    const err = new Error(`${path}: ${errorText(payload, res.status)}`);
    err.status = res.status;
    throw err;
  }
  return payload || {};
}

async function postVision(blob, url, title, dom) {
  const body = new FormData();
  body.append("image", blob, "screen.jpg");
  body.append("url", url || "");
  body.append("title", title || "");
  body.append("dom", JSON.stringify({ text: dom.text || "", fields: dom.fields || [] }));
  const res = await fetch(`${API_BASE}/api/vision`, { method: "POST", body });
  let payload = null;
  const raw = await res.text();
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = { error: raw.slice(0, 300) };
    }
  }
  return { status: res.status, payload };
}

function isWebPage(url) {
  return /^https?:\/\//i.test(url || "");
}

/** The form tab, not the side panel, the mic-permission tab, or chrome://extensions. */
async function activeTab() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const pages = tabs.filter((t) => isWebPage(t.url));
  const activePage = pages.find((t) => t.active);
  if (activePage) return activePage;
  pages.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  if (pages[0]) return pages[0];
  return tabs.find((t) => t.active) || tabs[0] || null;
}

// Inject once per tab. Re-inject only after the page stops answering (navigation).
const injectedTabs = new Set();

async function deliver(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (e) {
    const err = new Error(e?.message || "Could not reach the page");
    err.unreachable = true;
    throw err;
  }
}

async function inject(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["pageReader.js", "fillAny.js", "content.js"],
  });
  injectedTabs.add(tabId);
}

async function sendToTab(tabId, message) {
  if (injectedTabs.has(tabId)) {
    try {
      const res = await deliver(tabId, message);
      if (res) return res;
      throw new Error("Page script did not respond. Refresh the tab and try again.");
    } catch (e) {
      if (!e.unreachable) throw e;
      injectedTabs.delete(tabId);
    }
  }

  try {
    const existing = await deliver(tabId, message);
    if (existing) {
      injectedTabs.add(tabId);
      return existing;
    }
  } catch (e) {
    if (!e.unreachable) throw e;
  }

  await inject(tabId);
  try {
    const res = await deliver(tabId, message);
    if (!res) throw new Error("Page script did not respond. Refresh the tab and try again.");
    return res;
  } catch (e) {
    if (e.unreachable) {
      injectedTabs.delete(tabId);
      throw new Error("Page script did not respond. Refresh the tab and try again.");
    }
    throw e;
  }
}

function stopAudio() {
  if (state.audio) state.audio.pause();
  state.audio = null;
  if (window.speechSynthesis) window.speechSynthesis.cancel();
}

async function speakReply(text, lang) {
  if (!text) return "none";
  stopAudio();
  try {
    const spoken = await postJson("/api/tts", { text, language: lang });
    if (!spoken.audio_b64) throw new Error("no audio");
    const audio = new Audio(`data:audio/wav;base64,${spoken.audio_b64}`);
    state.audio = audio;
    await audio.play();
    return spoken.model || "tts";
  } catch {
    speak(text, lang);
    return "browser voice";
  }
}

function speak(text, lang) {
  if (!text || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang || "hi-IN";
  window.speechSynthesis.speak(utterance);
}

function appendConversation(userText, replyText) {
  $("threadEmpty").hidden = true;
  const item = document.createElement("li");
  item.className = "turn";

  const user = document.createElement("p");
  user.className = "bubble user";
  const userWho = document.createElement("span");
  userWho.className = "who";
  userWho.textContent = "You";
  const userSaid = document.createElement("span");
  userSaid.textContent = userText;
  user.append(userWho, userSaid);

  const reply = document.createElement("p");
  reply.className = "bubble reply";
  const replyWho = document.createElement("span");
  replyWho.className = "who";
  replyWho.textContent = "TalkFill";
  const replySaid = document.createElement("span");
  replySaid.textContent = replyText || "";
  reply.append(replyWho, replySaid);

  item.append(user, reply);
  const list = $("thread");
  list.append(item);
  item.scrollIntoView({ block: "nearest" });
}

function fillDebug(intent, actions, applied, applyError) {
  if (!actions.length || ((intent === "question" || intent === "clarify") && actions.length === 0)) {
    return "fill: not applied";
  }
  if (!applied) return `fill error: ${applyError || "apply failed"}`;
  if (!applied.ok) return `fill error: ${applyError || applied.error || "apply failed"}`;
  const results = Array.isArray(applied.results) ? applied.results : [];
  if (!results.length) return "fill: ok";
  const lines = results.map((row) => `  ${row.field}: ${row.ok ? "ok" : row.error || "failed"}`);
  return ["fill:", ...lines].join("\n");
}

async function refreshBackend() {
  try {
    const health = await apiHealth();
    const llm = health.models?.llm || "?";
    const detail = health.sarvam_key_set
      ? `Sarvam key set · LLM ${llm}`
      : `no Sarvam key · screen vision is off · LLM ${llm}`;
    setBackend("ok", detail);
  } catch (e) {
    setBackend("err", `start the backend on :8000 (${e.message})`);
  }
}

async function refreshGate() {
  if (state.busy) return;
  const tab = await activeTab();
  if (state.busy) return;
  const blocked = restrictedReason(tab?.url);
  let gate = "empty";
  if (blocked) gate = "blocked";
  else if (sameScreen(tab)) gate = "ready";
  else if (state.pageContext) gate = "other";
  state.ready = gate === "ready";
  if (gate !== lastGate) {
    if (gate === "blocked") showPageStatus("warn", blocked);
    else if (gate === "other") showPageStatus("warn", "Read screen to use this tab.");
    else if (gate === "empty") showPageStatus("muted", "Open any http or https page, then Read screen.");
    else if (state.statusText) showPageStatus(state.statusClass || "ok", state.statusText);
    lastGate = gate;
  }
  setControls();
}

async function refreshStatus() {
  await refreshBackend();
  await refreshGate();
}

function summarize(source, ctx, note) {
  const count = ctx.fields.length;
  const noun = count === 1 ? "field" : "fields";
  const where = source === "vision" ? "Vision" : "DOM only";
  const lines = [`${where} · ${count} ${noun}`];
  if (note) lines.push(note);
  lines.push(clip(ctx.text, 140));
  return lines.join("\n");
}

async function readScreen() {
  if (state.busy) return;
  state.busy = true;
  setControls();
  $("btnRead").textContent = "Reading…";
  try {
    const tab = await activeTab();
    if (!tab?.id) throw new Error("No active tab. Open an http or https page, then Read screen.");
    const blocked = restrictedReason(tab.url);
    if (blocked) {
      state.ready = false;
      lastGate = "blocked";
      showPageStatus("warn", blocked);
      log(blocked);
      return;
    }

    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "jpeg",
      quality: 65,
    });
    const blob = dataUrlToBlob(dataUrl);
    const read = await sendToTab(tab.id, { type: "TALKFILL_READ_PAGE" });
    if (!read?.ok) throw new Error(read?.error || "Could not read the page");

    const url = read.url || tab.url || "";
    const title = read.title || tab.title || "";
    const dom = {
      text: read.text || "",
      fields: Array.isArray(read.fields) ? read.fields : [],
    };
    const vision = await postVision(blob, url, title, dom);

    let source = "vision";
    let ctx;
    let note = "";
    if (vision.status === 503 && vision.payload?.error === "sarvam_key_not_set") {
      source = "dom";
      note = "Vision needs the Sarvam key. This read only has the field list, so answers and fills on an unfamiliar form need the key.";
      ctx = normalizeContext({ url, title, text: dom.text, fields: dom.fields });
    } else if (vision.status !== 200) {
      throw new Error(`Vision: ${errorText(vision.payload, vision.status)}`);
    } else if (!vision.payload?.page_context) {
      throw new Error("Vision returned no page context.");
    } else {
      ctx = normalizeContext(vision.payload.page_context);
    }

    state.pageContext = ctx;
    state.readTabId = tab.id;
    state.readUrl = tab.url || "";
    state.ready = true;
    state.statusClass = source === "vision" ? "ok" : "warn";
    state.statusText = summarize(source, ctx, note);
    lastGate = "ready";
    showPageStatus(state.statusClass, state.statusText);

    const lines = [
      `source: ${source === "vision" ? "vision" : "DOM only"}`,
      source === "vision"
        ? `engine: ${vision.payload.engine || "?"} (${vision.payload.model || "?"})`
        : "vision: sarvam_key_not_set",
      `fields: ${ctx.fields.length}`,
      `url: ${ctx.url}`,
    ];
    if (note) lines.push(note);
    if (vision.payload?.notes) lines.push(`notes: ${JSON.stringify(vision.payload.notes)}`);
    log(lines.join("\n"));
  } catch (e) {
    const still = state.pageContext ? " The last successful read is still in use." : "";
    showPageStatus("err", `${e.message}${still}`);
    log(`ERROR: ${e.message}`);
    if (state.ready && state.pageContext) lastGate = "ready";
    else if (!state.pageContext) lastGate = "empty";
  } finally {
    state.busy = false;
    $("btnRead").textContent = "Read screen";
    setControls();
  }
}

async function runTurn(transcript) {
  const text = String(transcript || "").trim();
  if (!text || state.busy) return;
  if (text === "Listening…" || text.startsWith("STT error:")) return;
  state.busy = true;
  setControls();
  stopAudio();
  try {
    const tab = await activeTab();
    if (!sameScreen(tab)) {
      state.ready = false;
      const blocked = restrictedReason(tab?.url);
      const message =
        blocked || (state.pageContext ? "Read screen to use this tab." : "Read this screen first.");
      showPageStatus("warn", message);
      lastGate = blocked ? "blocked" : state.pageContext ? "other" : "empty";
      log(message);
      return;
    }

    const read = await sendToTab(tab.id, { type: "TALKFILL_READ_PAGE" });
    if (!read?.ok) throw new Error(read?.error || "Could not refresh the form");
    const formState = plainFormState(read);
    const pageContext = overlayValues(state.pageContext, formState, read.fields);
    state.pageContext = pageContext;

    const language = $("lang").value;
    const turn = await postJson("/api/brain", {
      transcript: text,
      language,
      page_context: pageContext,
      form_state: formState,
      history: state.history.slice(-3).map((item) => ({ user: item.user, reply: item.reply })),
    });

    const actions = Array.isArray(turn.actions) ? turn.actions : [];
    const intent = String(turn.intent || "");
    let applied = null;
    let applyError = "";
    const skipApply = (intent === "question" || intent === "clarify") && actions.length === 0;
    if (!skipApply && actions.length > 0) {
      try {
        applied = await sendToTab(tab.id, { type: "TALKFILL_APPLY", actions });
        if (!applied?.ok) applyError = applied?.error || "Could not fill the page";
      } catch (e) {
        applyError = e.message;
      }
    }

    const reply = turn.reply_text || "";
    // The field is on the page before the question, so the user can see it.
    if (applied?.ok && actions.length) {
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    state.history = [...state.history, { user: text, reply }].slice(-3);
    appendConversation(text, reply);
    if ($("typed").value.trim() === text) $("typed").value = "";
    $("interim").textContent = "";

    const voice = await speakReply(reply, turn.language || language);
    const written = valuesAfterFill(applied);
    if (written) state.pageContext = overlayValues(state.pageContext, written, null);

    const lines = [
      `intent: ${intent || "?"}`,
      `engine: ${turn.engine || "?"} (${turn.model || "?"})`,
      `actions: ${JSON.stringify(actions)}`,
      fillDebug(intent, actions, applied, applyError),
    ];
    if (Array.isArray(turn.rejected) && turn.rejected.length) {
      lines.push(`rejected: ${JSON.stringify(turn.rejected)}`);
    }
    if (Array.isArray(turn.missing_required) && turn.missing_required.length) {
      lines.push(`missing: ${turn.missing_required.join(", ")}`);
    }
    lines.push(`voice: ${voice}`);
    log(lines.join("\n"));
  } catch (e) {
    log(`ERROR: ${e.message}`);
    $("interim").textContent = e.message;
  } finally {
    state.busy = false;
    setControls();
    void refreshGate();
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
  let heardError = false;

  const start = () => {
    if (state.busy || !state.ready) return;
    rec = browserStt();
    if (!rec) {
      log("ERROR: Web Speech is not available in this panel. Type a turn, or open Mic permission.");
      return;
    }
    finalText = "";
    heardError = false;
    $("interim").textContent = "Listening…";
    btn.classList.add("listening");
    btn.textContent = "Listening… release to stop";
    rec.onresult = (ev) => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const said = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) finalText += said;
        else interim += said;
      }
      $("interim").textContent = finalText || interim;
    };
    rec.onerror = (ev) => {
      heardError = true;
      $("interim").textContent = `STT error: ${ev.error}`;
    };
    rec.onend = () => {
      btn.classList.remove("listening");
      btn.textContent = "Hold to speak";
      if (heardError) return;
      const shown = ($("interim").textContent || "").trim();
      const heard = (finalText || shown).trim();
      if (!heard || heard === "Listening…") return;
      void runTurn(heard);
    };
    try {
      rec.start();
    } catch (e) {
      btn.classList.remove("listening");
      btn.textContent = "Hold to speak";
      log(`ERROR: mic start — ${e.message}. Click Mic permission.`);
    }
    state.recognition = rec;
  };

  const stop = () => {
    try {
      state.recognition?.stop();
    } catch {
      /* already stopped */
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

$("btnRead").addEventListener("click", () => {
  void readScreen();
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
