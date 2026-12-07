/**
 * Fill any form from TalkFill actions {field, op, value}.
 * Field is the key TalkFillPage.readPage() assigned; elements come from
 * TalkFillPage.registry (the last read), so no re-read per action.
 *
 * Every write is read back. A failure carries a code the panel sends to
 * /api/readback so the spoken reply never claims a field it could not set:
 *   field_not_found · forbidden · option_unavailable · not_applied
 *
 * Never writes captcha / security code / password / OTP / PIN / Aadhaar.
 * Never clicks Submit and never calls form.submit().
 * No imports — content-script global. Needs lib/sensitive.js and pageReader.js first.
 */
(function (global) {
  const S = global.TalkFillSensitive;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const GENDER_CODE = { male: "M", female: "F", transgender: "O" };
  const DEPENDENT_WAIT_MS = 400;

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

  function digits(s) {
    return String(s || "").replace(/\D/g, "");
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

  /** Fallback lookup by name / id when the registry entry is gone or stale. */
  function findControls(key, expectedType) {
    const raw = String(key);
    let named = [];
    try {
      named = Array.from(document.querySelectorAll(`[name="${cssEscape(raw)}"]`));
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

  /** Registry first; if a framework re-rendered the field, find it again by name / id. */
  function locate(key) {
    const entry = global.TalkFillPage && global.TalkFillPage.registry.get(key);
    if (entry && entry.els.length && entry.els.every((el) => el.isConnected)) {
      return { els: entry.els, label: entry.label || "", type: entry.type || "" };
    }
    const type = entry ? entry.type : "";
    return { els: findControls(key, type), label: entry ? entry.label || "" : "", type };
  }

  function forbiddenControl(key, els, label) {
    if (S.matches(key, label)) return true;
    return els.some((el) => S.isSensitiveControl(el, label));
  }

  function mark(el, ok) {
    if (!el) return;
    const target = el.closest(".form-group") || el.closest(".form-row") || el.closest(".row") || el.parentElement || el;
    const prev = target.style.outline;
    const prevBg = target.style.backgroundColor;
    target.style.outline = ok ? "2px solid #1b8f3a" : "2px solid #c62828";
    target.style.backgroundColor = ok ? "#e6f7eb" : "#fdecea";
    setTimeout(
      () => {
        target.style.outline = prev;
        target.style.backgroundColor = prevBg;
      },
      ok ? 1500 : 6000,
    );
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

  function findOption(sel, value) {
    const raw = String(value ?? "").trim();
    const wants = [raw, districtAlias(raw)].map(norm).filter(Boolean);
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
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() - start >= timeoutMs) return null;
      await sleep(50);
    }
  }

  /**
   * Select2 listens on the page's jQuery, which this isolated world cannot see,
   * and many .gov.in sites block inline scripts. The service worker runs
   * `$(sel).val(v).trigger("change")` in the page (MAIN) world instead.
   */
  async function writeSelect2(sel, optionValue) {
    if (!global.chrome?.runtime?.sendMessage) return false;
    const markId = `tf${Math.random().toString(36).slice(2)}`;
    const selector = `[data-talkfill-target="${markId}"]`;
    sel.setAttribute("data-talkfill-target", markId);
    try {
      const res = await chrome.runtime.sendMessage({ type: "TF_SELECT2", selector, value: String(optionValue) });
      return !!(res && res.ok);
    } catch (e) {
      return false;
    } finally {
      sel.removeAttribute("data-talkfill-target");
    }
  }

  async function setSelectElement(sel, optionValue) {
    // Checked now, not at read time: Select2 is often set up late, or torn down
    // and re-created when a dependent list (District) reloads.
    if (global.TalkFillPage.isSelect2Native(sel) && (await writeSelect2(sel, optionValue))) return;
    nativeSet(sel, optionValue);
    fire(sel, "input", "change", "blur");
  }

  function fail(key, value, code, error) {
    return { field: key, ok: false, value: String(value ?? ""), code, error: error || code };
  }

  async function applyOne(action, opts) {
    const key = action && action.field != null ? String(action.field) : "";
    const op = action && action.op === "clear" ? "clear" : "set";
    const raw = action && action.value != null ? String(action.value) : "";
    if (!key) return fail(key, raw, "field_not_found");

    const found = locate(key);
    const els = found.els;
    if (!els.length) return fail(key, raw, "field_not_found");
    if (forbiddenControl(key, els, found.label)) return fail(key, "", "forbidden");

    const first = els[0];

    if (first instanceof HTMLInputElement && first.type === "radio") {
      if (op === "clear" || raw.trim() === "") {
        els.forEach((r) => {
          if (r.checked) {
            r.checked = false;
            fire(r, "input", "change");
          }
        });
        const ok = !els.some((r) => r.checked);
        mark(first, ok);
        return ok ? { field: key, ok: true, value: "" } : fail(key, "", "not_applied");
      }
      const target = matchRadio(els, raw);
      if (!target) {
        mark(first, false);
        return fail(key, raw, "option_unavailable", `no radio "${raw}"`);
      }
      if (!target.checked) target.click();
      fire(target, "blur");
      mark(target, target.checked);
      if (!target.checked) return fail(key, raw, "not_applied");
      return { field: key, ok: true, value: optionLabel(target) || target.value };
    }

    if (first instanceof HTMLSelectElement) {
      if (op === "clear" || raw.trim() === "") {
        await setSelectElement(first, "");
        mark(first, true);
        return { field: key, ok: true, value: "" };
      }
      const match = await waitFor(() => {
        const again = locate(key).els;
        const sel = again.find((el) => el instanceof HTMLSelectElement) || first;
        if (!sel || !sel.isConnected || sel.disabled) return null;
        const o = findOption(sel, raw);
        return o ? { sel, o } : null;
      }, opts.optionTimeoutMs);
      if (!match) {
        mark(first, false);
        return fail(key, raw, "option_unavailable", `option "${raw}" not available`);
      }
      await setSelectElement(match.sel, match.o.value);
      const ok = match.sel.value === match.o.value;
      mark(match.sel, ok);
      // A later select in this batch may be the dependent list (State → District).
      if (ok && opts.selectFollows) await sleep(DEPENDENT_WAIT_MS);
      if (!ok) return fail(key, raw, "not_applied");
      return { field: key, ok: true, value: collapse(match.o.text || "") || match.o.value };
    }

    if (first instanceof HTMLInputElement && first.type === "checkbox") {
      const want = checkboxChecked(op, raw, first);
      if (want === null) return fail(key, raw, "not_applied", "unsupported checkbox value");
      if (first.checked !== want) first.click();
      if (first.checked !== want) {
        first.checked = want;
        fire(first, "input", "change");
      }
      const ok = first.checked === want;
      mark(first, ok);
      if (!ok) return fail(key, raw, "not_applied");
      return { field: key, ok: true, value: want ? "yes" : "" };
    }

    if (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement) {
      const kind = (first.getAttribute("type") || "").toLowerCase();
      if (kind === "password") return fail(key, "", "forbidden");
      if (["file", "submit", "button", "image", "reset", "hidden"].includes(kind)) {
        return fail(key, raw, "not_applied", "unsupported element");
      }
      const out = op === "clear" ? "" : raw;
      first.focus({ preventScroll: true });
      nativeSet(first, out);
      fire(first, "input", "change");
      first.blur();
      fire(first, "blur");
      const now = String(first.value || "");
      // Input masks may reformat ("98480 12345"); same digits still counts.
      const ok = norm(now) === norm(out) || (digits(out).length > 0 && digits(now) === digits(out));
      mark(first, ok);
      if (!ok) return fail(key, raw, "not_applied", `page kept "${now}"`);
      return { field: key, ok: true, value: out };
    }

    return fail(key, raw, "not_applied", "unsupported element");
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

  /** State before District before everything else; then page (DOM) order. */
  function tier(action, label) {
    const blob = `${action.field || ""} ${label || ""}`;
    if (/district/i.test(blob)) return 1;
    if (/state/i.test(blob)) return 0;
    return 2;
  }

  function domIndex(key, order) {
    const entry = global.TalkFillPage.registry.get(key);
    const el = entry && entry.els[0];
    const i = el ? order.indexOf(el) : -1;
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  }

  async function applyActions(actions, opts) {
    const optionTimeoutMs = opts && opts.optionTimeoutMs != null ? opts.optionTimeoutMs : 4000;
    const registry = global.TalkFillPage.registry;
    const order = Array.from(document.querySelectorAll("input, textarea, select"));
    const list = (Array.isArray(actions) ? actions : []).filter(Boolean).map((a) => {
      const key = String(a.field ?? "");
      const entry = registry.get(key);
      return {
        action: a,
        tier: tier(a, entry ? entry.label : ""),
        pos: domIndex(key, order),
        isSelect: !!(entry && entry.type === "select"),
      };
    });
    list.sort((a, b) => a.tier - b.tier || a.pos - b.pos);

    const results = [];
    for (let i = 0; i < list.length; i += 1) {
      const selectFollows = list.slice(i + 1).some((x) => x.isSelect);
      try {
        results.push(await applyOne(list[i].action, { optionTimeoutMs, selectFollows }));
      } catch (e) {
        const a = list[i].action;
        results.push(fail(String(a.field ?? ""), a.value, "not_applied", String(e)));
      }
    }

    let form_state = {};
    try {
      form_state = global.TalkFillPage.readValues().form_state || {};
    } catch (e) {
      form_state = {};
    }
    return { results, form_state };
  }

  global.TalkFillFill = { applyActions };
})(typeof self !== "undefined" ? self : window);
