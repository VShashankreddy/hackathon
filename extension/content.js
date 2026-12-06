/**
 * Content script: read any page form and apply TalkFill fills.
 * Expects pageReader.js (TalkFillPage) and fillAny.js (TalkFillFill) first.
 * Never clicks Submit. Never adds a default country. Never fills captcha.
 */
(function () {
  if (self.__TALKFILL_CONTENT__) return;
  self.__TALKFILL_CONTENT__ = true;

  function fail(sendResponse, e) {
    sendResponse({ ok: false, error: String(e) });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === "TALKFILL_PING") {
      try {
        sendResponse({ ok: true, url: location.href });
      } catch (e) {
        fail(sendResponse, e);
      }
      return;
    }

    if (msg.type === "TALKFILL_READ_PAGE") {
      try {
        sendResponse({ ok: true, ...self.TalkFillPage.readPage() });
      } catch (e) {
        fail(sendResponse, e);
      }
      return;
    }

    // Old side-panel button. Same body as a page read, plus a count.
    if (msg.type === "TALKFILL_INSPECT") {
      try {
        const page = self.TalkFillPage.readPage();
        const fields = Array.isArray(page.fields) ? page.fields : [];
        sendResponse({ ok: true, ...page, field_count: fields.length });
      } catch (e) {
        fail(sendResponse, e);
      }
      return;
    }

    if (msg.type === "TALKFILL_APPLY") {
      const actions = Array.isArray(msg.actions) ? msg.actions : [];
      const optionTimeoutMs = msg.optionTimeoutMs || msg.timeoutMs || 4000;
      Promise.resolve()
        .then(() => self.TalkFillFill.applyActions(actions, { optionTimeoutMs }))
        .then((out) => {
          sendResponse({
            ok: true,
            results: out.results,
            form_state: out.form_state,
          });
        })
        .catch((e) => fail(sendResponse, e));
      return true;
    }
  });
})();
