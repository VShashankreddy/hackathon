/**
 * Side panel UI: inspect live tab, speech/text → backend text-turn → fill page.
 */
const API_BASE = "http://localhost:8000";
const $ = (id) => document.getElementById(id);

const state = {
  busy: false,
  recognition: null,
};

function log(text) {
  $("log").textContent = text;
}

async function apiHealth() {
  const r = await fetch(`${API_BASE}/api/health`);
  if (!r.ok) throw new Error(`health HTTP ${r.status}`);
  return r.json();
}

async function textTurn(transcript, language, form_state) {
  const r = await fetch(`${API_BASE}/api/voice/text-turn`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transcript, language, form_state }),
  });
  if (!r.ok) throw new Error(`text-turn HTTP ${r.status}`);
  return r.json();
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
    const turn = await textTurn(transcript, lang, inspect.form_state || {});
    const applied = await sendToTab({
      type: "TALKFILL_APPLY",
      actions: turn.actions || [],
    });
    if (!applied.ok) throw new Error(applied.error || "apply failed");

    const fillLines = (applied.results || [])
      .map((r) => `${r.logical || r.field}: ${r.ok ? "ok" : r.error}`)
      .join("\n");
    log(
      [
        `intent: ${turn.intent} · engine: ${turn.engine}`,
        `transcript: ${turn.transcript}`,
        `actions: ${JSON.stringify(turn.actions)}`,
        `fill:\n${fillLines}`,
        `missing: ${(turn.missing_required || []).join(", ") || "(none)"}`,
        `readback: ${turn.readback_text}`,
      ].join("\n"),
    );
    speak(turn.readback_text, lang);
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
