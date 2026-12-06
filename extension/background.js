/**
 * Open the side panel when the toolbar icon is clicked.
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

// Content scripts cannot see the page's jQuery, and many .gov.in sites block
// inline scripts. Run the Select2 write in the page world instead.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "TALKFILL_SELECT2") return;
  const tabId = sender.tab && sender.tab.id;
  if (!tabId || !msg.selector) {
    sendResponse({ ok: false });
    return;
  }
  chrome.scripting
    .executeScript({
      target: { tabId },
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
