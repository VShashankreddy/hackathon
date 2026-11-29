/**
 * Content script on pgportal.gov.in — inspect + apply fills. Never clicks Submit.
 */
(function () {
  const M = self.TalkFillMapping;
  const L = self.TalkFillLive;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === "TALKFILL_PING") {
      sendResponse({ ok: true, url: location.href });
      return;
    }

    if (msg.type === "TALKFILL_INSPECT") {
      try {
        sendResponse({ ok: true, ...L.inspectPage(M) });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
      return;
    }

    if (msg.type === "TALKFILL_GET_STATE") {
      try {
        sendResponse({ ok: true, form_state: L.readLiveFormState(M) });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
      return;
    }

    if (msg.type === "TALKFILL_APPLY") {
      const actions = Array.isArray(msg.actions) ? msg.actions : [];
      // Live CPGRAMS defaults Country to India; utterances often omit it.
      const hasCountry = actions.some((a) => a.field === "country");
      const withDefaults = hasCountry
        ? actions
        : [{ field: "country", op: "set", value: "India" }, ...actions];
      const liveActions = withDefaults
        .map((a) => M.toLiveAction(a))
        .filter(Boolean);
      // Preserve schema order from mapping FILL_ORDER.
      liveActions.sort((a, b) => {
        const ia = M.FILL_ORDER.indexOf(a.logical);
        const ib = M.FILL_ORDER.indexOf(b.logical);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
      L.applyLiveActions(liveActions, { optionTimeoutMs: msg.timeoutMs || 4000 })
        .then((results) => {
          sendResponse({
            ok: true,
            results,
            form_state: L.readLiveFormState(M),
          });
        })
        .catch((e) => sendResponse({ ok: false, error: String(e) }));
      return true; // async
    }
  });
})();
