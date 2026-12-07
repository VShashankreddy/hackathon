/**
 * Service worker. Stateless (MV3 workers are stopped when idle).
 * - Opens the side panel when the toolbar icon is clicked.
 * - TF_SELECT2: runs the Select2 write in the page (MAIN) world.
 * - "toggle-recording" keyboard command → TF_TOGGLE_RECORDING to the panel.
 */
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) return;
  try {
    await chrome.sidePanel.open({ tabId: tab.id });
  } catch (_) {
    /* older Chrome */
  }
});

// Commands fire on key press only (never on release), so this is a toggle,
// not hold-to-talk. If no panel answers, open it; the user presses again.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "toggle-recording") return;
  let answered = false;
  try {
    const res = await chrome.runtime.sendMessage({ type: "TF_TOGGLE_RECORDING" });
    answered = !!(res && res.ok);
  } catch (_) {
    answered = false;
  }
  if (answered) return;
  try {
    if (tab?.windowId != null) await chrome.sidePanel.open({ windowId: tab.windowId });
  } catch (_) {
    /* not allowed here; the user can click the icon */
  }
});

// Content scripts cannot see the page's jQuery, and many .gov.in sites block
// inline scripts. Run the Select2 write in the page world instead.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "TF_SELECT2") return;
  const tabId = sender.tab && sender.tab.id;
  if (!tabId || !msg.selector) {
    sendResponse({ ok: false });
    return;
  }
  chrome.scripting
    .executeScript({
      target: { tabId, frameIds: [sender.frameId ?? 0] },
      world: "MAIN",
      func: (selector, value) => {
        const s = document.querySelector(selector);
        if (!s) return false;
        const $ = window.jQuery || window.$;
        if ($ && $.fn && typeof $.fn.select2 === "function") {
          $(s).val(value).trigger("change");
          return true;
        }
        return false;
      },
      args: [msg.selector, String(msg.value ?? "")],
    })
    .then((results) => {
      sendResponse({ ok: !!(results && results[0] && results[0].result) });
    })
    .catch(() => sendResponse({ ok: false }));
  return true;
});
