/**
 * Fill any form from TalkFill actions {field, op, value}.
 * Field is the key TalkFillPage.readPage() assigned.
 * Never writes captcha / security code / password / OTP / Aadhaar.
 * Never clicks Submit and never calls form.submit().
 * No imports — content-script global.
 */
(function (global) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const FORBIDDEN = /captcha|security code|password|otp|aadhaar|aadhar/i;
  const GENDER_CODE = { male: "M", female: "F", transgender: "O" };

  function cssEscape(s) {
    return typeof CSS !== "undefined" && CSS.escape
      ? CSS.escape(String(s))
      : String(s).replace(/["\\]/g, "\\$&");
  }

  function collapse(s) {
    return String(s || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function norm(s) {
    return collapse(s).toLowerCase();
  }

  function nativeSet(el, value) {
    const proto = Object.getPrototypeOf(el);
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
  }

  function fire(el, ...types) {
    for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true }));
  }

  function identityForbidden(name, id, label) {
    const parts = [name, id, label].filter(Boolean).join(" ");
    const normalized = parts.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
    return FORBIDDEN.test(parts) || FORBIDDEN.test(normalized);
  }

  function isWidgetChrome(el) {
    return !!el.closest(".select2-container, .select2-dropdown, .select2-search, .select2-drop");
  }

  function textWithout(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll("input, textarea, select, button").forEach((n) => n.remove());
    return collapse(clone.textContent || "");
  }

  function optionLabel(el) {
    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${cssEscape(el.id)}"]`);
        if (lbl) {
          const t = textWithout(lbl);
          if (t) return t;
        }
      } catch (e) {
        /* bad selector */
      }
    }
    const wrap = el.closest("label");
    if (wrap) {
      const t = textWithout(wrap);
      if (t) return t;
    }
    const aria = collapse(el.getAttribute("aria-label") || "");
    if (aria) return aria;
    let n = el.nextSibling;
    while (n) {
      if (n.nodeType === 3) {
        const t = collapse(n.textContent || "");
        if (t) return t;
      } else if (n.nodeType === 1) {
        if (n.matches && n.matches("input, select, textarea")) break;
        if (!n.querySelector("input, select, textarea")) {
          const t = collapse(n.textContent || "");
          if (t) return t;
        }
        break;
      }
      n = n.nextSibling;
    }
    return "";
  }

  function controlLabel(el) {
    const own = optionLabel(el);
    if (own && el.type !== "radio") return own;
    const group = el.closest(".form-group, .form-row, fieldset, tr");
    if (group) {
      const lab = group.querySelector("label, legend, .control-label, .form-label");
      if (lab && !lab.contains(el) && !lab.querySelector("input[type='radio'], input[type='checkbox']")) {
        const t = textWithout(lab);
        if (t) return t;
      }
    }
    return own;
  }

  function forbiddenControl(key, els) {
    if (identityForbidden(key, "", "")) return true;
    for (const el of els) {
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (type === "password") return true;
      const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
      if (ac.includes("password") || ac.includes("one-time-code")) return true;
      if (identityForbidden(el.getAttribute("name") || "", el.id || "", controlLabel(el))) return true;
    }
    return false;
  }

  function findControls(key, expectedType) {
    const raw = String(key);
    const esc = cssEscape(raw);
    let named = [];
    try {
      named = Array.from(document.querySelectorAll(`[name="${esc}"]`));
    } catch (e) {
      named = [];
    }
    named = named.filter((el) => !isWidgetChrome(el));
    if (named.length) {
      const radios = named.filter((el) => el.type === "radio");
      if (expectedType === "radio" && radios.length) return radios;
      if (radios.length && radios.length === named.length) return radios;
      const rest = named.filter((el) => el.type !== "radio");
      return [rest[0] || named[0]];
    }
    const byId = document.getElementById(raw);
    if (!byId || isWidgetChrome(byId)) return [];
    if ((expectedType === "radio" || byId.type === "radio") && byId.getAttribute("name")) {
      try {
        const group = Array.from(
          document.querySelectorAll(`input[type="radio"][name="${cssEscape(byId.getAttribute("name"))}"]`),
        );
        return group.length ? group : [byId];
      } catch (e) {
        return [byId];
      }
    }
    return [byId];
  }

  function flashEl(el) {
    if (!el) return;
    const target = el.closest(".form-group") || el.closest(".form-row") || el.closest(".row") || el.parentElement || el;
    const prev = target.style.outline;
    const prevBg = target.style.backgroundColor;
    target.style.outline = "2px solid #1b8f3a";
    target.style.backgroundColor = "#e6f7eb";
    setTimeout(() => {
      target.style.outline = prev;
      target.style.backgroundColor = prevBg;
    }, 1500);
  }

  function isPlaceholder(o) {
    const text = collapse(o.text || "");
    const value = String(o.value || "").trim();
    if (!text) return true;
    if (/^(?:select|choose|please\b|--)/i.test(text)) return true;
    if (!value && /select|choose|--/i.test(text)) return true;
    return false;
  }

  function containsEither(hay, needle) {
    if (!hay || !needle || hay.length < 3 || needle.length < 3) return false;
    return hay.includes(needle) || needle.includes(hay);
  }

  function districtAlias(value) {
    const k = norm(value);
    if (k === "hanamkonda") return "Hanumakonda";
    if (k === "hanumakonda") return "Hanamkonda";
    return "";
  }

  function wanted(value) {
    const raw = String(value ?? "").trim();
    const out = [raw];
    const alias = districtAlias(raw);
    if (alias) out.push(alias);
    return out;
  }

  function findOption(sel, value) {
    const wants = wanted(value).map(norm).filter(Boolean);
    const opts = Array.from(sel.options || []).filter((o) => !isPlaceholder(o));
    for (const w of wants) {
      for (const o of opts) {
        if (norm(o.value) === w || norm(o.text) === w) return o;
      }
    }
    for (const w of wants) {
      for (const o of opts) {
        if (containsEither(norm(o.text), w) || containsEither(norm(o.value), w)) return o;
      }
    }
    return null;
  }

  async function waitFor(fn, timeoutMs) {
    const start = Date.now();
    const limit = timeoutMs == null ? 4000 : timeoutMs;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() - start >= limit) return null;
      await sleep(50);
    }
  }

  /**
   * Select2 listens on the page's jQuery, which a content script cannot see.
   * Use this world's jQuery when it is the page, otherwise run the same
   * `$(sel).val(optionValue).trigger("change")` in the page world.
   * Returns true when Select2 handled it.
   */
  async function trySelect2(sel, optionValue) {
    const $ = global.jQuery || global.$;
    if ($ && $.fn && typeof $.fn.select2 === "function") {
      $(sel).val(optionValue).trigger("change");
      return true;
    }
    const mark = `tf${Math.random().toString(36).slice(2)}`;
    const selector = `[data-talkfill-target="${mark}"]`;
    sel.setAttribute("data-talkfill-target", mark);
    const script = document.createElement("script");
    script.textContent = [
      "(function(){try{",
      `var s=document.querySelector(${JSON.stringify(selector)});`,
      "if(!s)return;",
      "var $=window.jQuery||window.$;",
      "if($&&$.fn&&typeof $.fn.select2==='function'){",
      `$(s).val(${jsLiteral(optionValue)}).trigger("change");`,
      "s.setAttribute('data-talkfill-select2','1');",
      "}",
      "}catch(e){}})();",
    ].join("");
    try {
      (document.documentElement || document.head || document.body).appendChild(script);
      script.remove();
    } catch (e) {
      /* page CSP can refuse the inline script */
    }
    let used = sel.getAttribute("data-talkfill-select2") === "1";
    sel.removeAttribute("data-talkfill-select2");
    if (!used && global.chrome?.runtime?.sendMessage) {
      // MAIN world is not blocked by the page CSP. The service worker runs it.
      try {
        const res = await chrome.runtime.sendMessage({
          type: "TALKFILL_SELECT2",
          selector,
          value: String(optionValue),
        });
        used = !!(res && res.ok);
      } catch (e) {
        used = false;
      }
    }
    sel.removeAttribute("data-talkfill-target");
    return used;
  }

  function jsLiteral(value) {
    return JSON.stringify(String(value))
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/&/g, "\\u0026");
  }

  async function setSelectElement(sel, optionValue) {
    if (await trySelect2(sel, optionValue)) return;
    nativeSet(sel, optionValue);
    fire(sel, "input", "change", "blur");
  }

  function locate(key) {
    const read = safeRead();
    const known = (read.fields || []).find((f) => f.key === key);
    const expected = known ? known.type : "";
    let els = findControls(key, expected);
    if (!els.length && known) els = findControls(known.key, expected);
    return { els, label: known ? known.label || "" : "" };
  }

  function safeRead() {
    try {
      if (global.TalkFillPage && typeof global.TalkFillPage.readPage === "function") {
        return global.TalkFillPage.readPage() || {};
      }
    } catch (e) {
      /* reader missing or threw */
    }
    return { fields: [], form_state: {} };
  }

  function tier(action, label) {
    const blob = `${action.field || ""} ${label || ""}`;
    if (/district/i.test(blob)) return 1;
    if (/state/i.test(blob)) return 0;
    return 2;
  }

  async function applyOne(action, timeoutMs) {
    const key = action && action.field != null ? String(action.field) : "";
    const op = action && action.op === "clear" ? "clear" : "set";
    const raw = action && action.value != null ? String(action.value) : "";
    if (!key) return { field: key, ok: false, value: raw, error: "field not found" };

    const found = locate(key);
    const els = found.els;
    if (!els.length) return { field: key, ok: false, value: raw, error: "field not found" };
    if (forbiddenControl(key, els) || identityForbidden(key, "", found.label)) {
      return { field: key, ok: false, value: "", error: "forbidden field" };
    }

    const first = els[0];

    if (first instanceof HTMLInputElement && first.type === "radio") {
      if (op === "clear" || raw.trim() === "") {
        els.forEach((r) => {
          if (r.checked) {
            r.checked = false;
            fire(r, "input", "change");
          }
        });
        flashEl(first);
        return { field: key, ok: true, value: "" };
      }
      const target = matchRadio(els, raw);
      if (!target) return { field: key, ok: false, value: raw, error: `no radio "${raw}"` };
      if (!target.checked) target.click();
      fire(target, "blur");
      flashEl(target);
      const shown = optionLabel(target) || target.value;
      return { field: key, ok: true, value: shown };
    }

    if (first instanceof HTMLSelectElement) {
      if (op === "clear" || raw.trim() === "") {
        await setSelectElement(first, "");
        flashEl(first);
        return { field: key, ok: true, value: "" };
      }
      const match = await waitFor(() => {
        const again = findControls(key, "select");
        const sel = again.find((el) => el instanceof HTMLSelectElement) || first;
        if (!sel || sel.disabled) return null;
        const o = findOption(sel, raw);
        return o ? { sel, o } : null;
      }, timeoutMs);
      if (!match) {
        return { field: key, ok: false, value: raw, error: `option "${raw}" not available` };
      }
      await setSelectElement(match.sel, match.o.value);
      flashEl(match.sel);
      // State → District (and any other dependent list) loads after change.
      await sleep(400);
      return { field: key, ok: true, value: collapse(match.o.text || "") || match.o.value };
    }

    if (first instanceof HTMLInputElement && first.type === "checkbox") {
      const want = checkboxChecked(op, raw, first);
      if (want === null) {
        return { field: key, ok: false, value: raw, error: "unsupported checkbox value" };
      }
      if (first.checked !== want) first.click();
      if (first.checked !== want) {
        first.checked = want;
        fire(first, "input", "change");
      }
      flashEl(first);
      return { field: key, ok: true, value: want ? "yes" : "" };
    }

    if (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement) {
      const kind = (first.getAttribute("type") || "").toLowerCase();
      if (["file", "submit", "button", "image", "reset", "hidden", "password"].includes(kind)) {
        return { field: key, ok: false, value: "", error: kind === "password" ? "forbidden field" : "unsupported element" };
      }
      const out = op === "clear" ? "" : raw;
      first.focus({ preventScroll: true });
      nativeSet(first, out);
      fire(first, "input", "change");
      first.blur();
      fire(first, "blur");
      flashEl(first);
      return { field: key, ok: true, value: out };
    }

    return { field: key, ok: false, value: raw, error: "unsupported element" };
  }

  function matchRadio(radios, value) {
    const want = norm(value);
    const byValue = radios.find((r) => norm(r.value) === want);
    if (byValue) return byValue;
    const byLabel = radios.find((r) => norm(optionLabel(r)) === want);
    if (byLabel) return byLabel;
    const code = GENDER_CODE[want];
    if (code) {
      const byCode = radios.find((r) => norm(r.value) === code.toLowerCase());
      if (byCode) return byCode;
    }
    return null;
  }

  /** true check, false uncheck, null leave it alone (value we do not understand). */
  function checkboxChecked(op, value, el) {
    if (op === "clear") return false;
    const v = norm(value);
    if (v === "" || v === "no" || v === "false" || v === "0") return false;
    if (v === "yes" || v === "true" || v === "1" || v === "on") return true;
    const label = norm(optionLabel(el));
    if (label && v === label) return true;
    if (el.value && v === norm(el.value)) return true;
    return null;
  }

  async function applyActions(actions, opts) {
    const timeoutMs = opts && opts.optionTimeoutMs != null ? opts.optionTimeoutMs : 4000;
    const list = Array.isArray(actions) ? actions.slice() : [];
    const labels = {};
    for (const f of safeRead().fields || []) labels[f.key] = f.label || "";
    list.sort((a, b) => tier(a || {}, labels[(a && a.field) || ""]) - tier(b || {}, labels[(b && b.field) || ""]));

    const results = [];
    for (const action of list) {
      try {
        results.push(await applyOne(action, timeoutMs));
      } catch (e) {
        results.push({
          field: action && action.field != null ? String(action.field) : "",
          ok: false,
          value: action && action.value != null ? String(action.value) : "",
          error: String(e),
        });
      }
      await sleep(30);
    }

    let form_state = {};
    try {
      form_state = (safeRead().form_state) || {};
    } catch (e) {
      form_state = {};
    }
    return { results, form_state };
  }

  global.TalkFillFill = { applyActions };
})(typeof self !== "undefined" ? self : window);
