/**
 * Content script in the form tab. Loaded after lib/sensitive.js, pageReader.js, fillAny.js.
 *
 * Panel → tab:  TF_READ, TF_APPLY, TF_BLUR_SENSITIVE
 * Tab → panel:  TF_PAGE_CHANGED (debounced; only when the field list changes, not values)
 *
 * Never clicks Submit. Never fills captcha / password / OTP / PIN / Aadhaar.
 */
(function () {
  // Injected again after an extension reload or on demand: retire the old copy first.
  if (self.__TF_CONTENT__ && typeof self.__TF_CONTENT__.dispose === "function") {
    try {
      self.__TF_CONTENT__.dispose();
    } catch (e) {
      /* old copy already dead */
    }
  }

  const DEBOUNCE_MS = 600;
  let rev = 0;
  let lastSignature = "";
  let timer = 0;
  let paused = false;
  let blurStyle = null;

  function safeSignature() {
    try {
      return self.TalkFillPage.signature();
    } catch (e) {
      return "";
    }
  }

  function notify() {
    try {
      chrome.runtime.sendMessage({ type: "TF_PAGE_CHANGED", url: location.href, rev }).catch(() => {});
    } catch (e) {
      /* panel closed or extension reloaded */
    }
  }

  function check() {
    timer = 0;
    if (paused) return;
    const sig = safeSignature();
    if (sig !== lastSignature) {
      lastSignature = sig;
      rev += 1;
      notify();
    }
  }

  const observer = new MutationObserver(() => {
    if (paused) return;
    clearTimeout(timer);
    timer = setTimeout(check, DEBOUNCE_MS);
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden", "style", "class", "disabled", "aria-hidden", "aria-expanded"],
  });
  lastSignature = safeSignature();

  /** Blur sensitive fields and captcha images before an (optional) screenshot. */
  function setBlur(on) {
    if (blurStyle) {
      blurStyle.remove();
      blurStyle = null;
    }
    document.querySelectorAll("[data-talkfill-blur]").forEach((el) => el.removeAttribute("data-talkfill-blur"));
    if (!on) return;
    const S = self.TalkFillSensitive;
    document.querySelectorAll("input, textarea, select").forEach((el) => {
      if (S.isSensitiveControl(el, "")) el.setAttribute("data-talkfill-blur", "1");
    });
    document.querySelectorAll("img, canvas").forEach((el) => {
      const hint = `${el.id} ${el.getAttribute("class") || ""} ${el.getAttribute("alt") || ""} ${el.getAttribute("src") || ""}`;
      if (/captcha/i.test(hint)) el.setAttribute("data-talkfill-blur", "1");
    });
    blurStyle = document.createElement("style");
    blurStyle.textContent = "[data-talkfill-blur]{filter:blur(12px)!important}";
    (document.head || document.documentElement).appendChild(blurStyle);
  }

  function onMessage(msg, _sender, sendResponse) {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("TF_")) return;

    if (msg.type === "TF_READ") {
      try {
        const page = self.TalkFillPage.readPage();
        lastSignature = self.TalkFillPage.signatureOf(page.fields);
        sendResponse({ ok: true, rev, ...page });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
      return;
    }

    if (msg.type === "TF_APPLY") {
      const actions = Array.isArray(msg.actions) ? msg.actions : [];
      paused = true; // our own writes are not "the page changed"
      Promise.resolve()
        .then(() => self.TalkFillFill.applyActions(actions, { optionTimeoutMs: msg.optionTimeoutMs || 4000 }))
        .then((out) => sendResponse({ ok: true, results: out.results, form_state: out.form_state }))
        .catch((e) => sendResponse({ ok: false, error: String(e) }))
        .finally(() => {
          paused = false;
          // Dependent fields may have appeared (District after State): re-check once.
          clearTimeout(timer);
          timer = setTimeout(check, DEBOUNCE_MS);
        });
      return true;
    }

    if (msg.type === "TF_BLUR_SENSITIVE") {
      try {
        setBlur(!!msg.on);
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    }
  }

  chrome.runtime.onMessage.addListener(onMessage);

  self.__TF_CONTENT__ = {
    dispose() {
      observer.disconnect();
      clearTimeout(timer);
      setBlur(false);
      chrome.runtime.onMessage.removeListener(onMessage);
    },
  };
})();
