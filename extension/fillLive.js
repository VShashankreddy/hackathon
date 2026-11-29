/**
 * Fill live .gov.in DOM. Handles plain inputs and Select2 (jQuery) selects.
 * Never touches Captcha. No framework imports.
 */
(function (global) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function cssEscape(s) {
    return typeof CSS !== "undefined" && CSS.escape
      ? CSS.escape(s)
      : String(s).replace(/["\\]/g, "\\$&");
  }

  function nativeSet(el, value) {
    const proto = Object.getPrototypeOf(el);
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc?.set) desc.set.call(el, value);
    else el.value = value;
  }

  function fire(el, ...types) {
    for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true }));
  }

  function findOption(sel, value) {
    const want = String(value).trim().toLowerCase();
    for (const o of Array.from(sel.options)) {
      if (
        o.value.toLowerCase() === want ||
        o.text.trim().toLowerCase() === want
      ) {
        return o;
      }
    }
    // Soft contains match (Hanamkonda ↔ Hanumakonda already aliased upstream).
    for (const o of Array.from(sel.options)) {
      const t = o.text.trim().toLowerCase();
      if (t && (t.includes(want) || want.includes(t))) return o;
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

  function flashEl(el) {
    if (!el) return;
    const target =
      el.closest(".form-group") ||
      el.closest(".row") ||
      el.parentElement ||
      el;
    const prev = target.style.outline;
    const prevBg = target.style.backgroundColor;
    target.style.outline = "2px solid #1b8f3a";
    target.style.backgroundColor = "#e6f7eb";
    setTimeout(() => {
      target.style.outline = prev;
      target.style.backgroundColor = prevBg;
    }, 1500);
  }

  function setSelect2(sel, optionValue) {
    const $ = global.jQuery || global.$;
    if ($ && $.fn && typeof $.fn.select2 === "function") {
      $(sel).val(optionValue).trigger("change");
      return true;
    }
    nativeSet(sel, optionValue);
    fire(sel, "input", "change", "blur");
    return false;
  }

  async function applyOne(liveName, op, value, timeoutMs) {
    const els = Array.from(
      document.querySelectorAll(`[name="${cssEscape(liveName)}"]`),
    );
    const first = els[0];
    if (!first) return { field: liveName, ok: false, value, error: "field not found" };

    if (liveName.toLowerCase() === "captcha") {
      return { field: liveName, ok: false, value: "", error: "forbidden field" };
    }

    const outValue = op === "clear" ? "" : (value ?? "");

    if (first instanceof HTMLInputElement && first.type === "radio") {
      if (op === "clear") {
        els.forEach((r) => {
          r.checked = false;
        });
        return { field: liveName, ok: true, value: "" };
      }
      const want = String(outValue).toLowerCase();
      const target = els.find((r) => r.value.toLowerCase() === want);
      if (!target) return { field: liveName, ok: false, value: outValue, error: `no radio "${outValue}"` };
      if (!target.checked) target.click();
      fire(target, "blur");
      flashEl(target);
      return { field: liveName, ok: true, value: target.value };
    }

    if (first instanceof HTMLSelectElement) {
      if (op === "clear") {
        setSelect2(first, "");
        flashEl(first);
        return { field: liveName, ok: true, value: "" };
      }
      const found = await waitFor(() => {
        const sel = document.querySelector(
          `select[name="${cssEscape(liveName)}"]`,
        );
        if (!sel || sel.disabled) return null;
        const o = findOption(sel, outValue);
        return o ? { sel, o } : null;
      }, timeoutMs);
      if (!found) {
        return {
          field: liveName,
          ok: false,
          value: outValue,
          error: `option "${outValue}" not available`,
        };
      }
      setSelect2(found.sel, found.o.value);
      flashEl(found.sel);
      // Cascading AJAX (State → District) needs a beat.
      await sleep(400);
      return { field: liveName, ok: true, value: found.o.text.trim() };
    }

    if (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement) {
      first.focus({ preventScroll: true });
      nativeSet(first, outValue);
      fire(first, "input", "change");
      first.blur();
      fire(first, "blur");
      flashEl(first);
      return { field: liveName, ok: true, value: outValue };
    }

    return { field: liveName, ok: false, value: outValue, error: "unsupported element" };
  }

  async function applyLiveActions(liveActions, opts = {}) {
    const timeoutMs = opts.optionTimeoutMs ?? 4000;
    const results = [];
    for (const a of liveActions) {
      if (!a) continue;
      const r = await applyOne(a.field, a.op, a.value, timeoutMs);
      results.push({ ...r, logical: a.logical });
      await sleep(30);
    }
    return results;
  }

  function readLiveFormState(mapping) {
    const state = {};
    const m = mapping || global.TalkFillMapping;
    for (const [logical, live] of Object.entries(m.LIVE_NAME)) {
      if (m.FORBIDDEN.has(logical)) continue;
      const els = document.querySelectorAll(`[name="${cssEscape(live)}"]`);
      if (!els.length) continue;
      const first = els[0];
      if (first instanceof HTMLInputElement && first.type === "radio") {
        const checked = Array.from(els).find((r) => r.checked);
        if (checked) state[logical] = m.fromLiveGender(checked.value);
        continue;
      }
      if (first instanceof HTMLSelectElement) {
        const opt = first.selectedOptions[0];
        if (opt && opt.value) state[logical] = opt.text.trim();
        continue;
      }
      if (
        (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement) &&
        first.value
      ) {
        state[logical] = first.value;
      }
    }
    return state;
  }

  function inspectPage(mapping) {
    const m = mapping || global.TalkFillMapping;
    const fields = [];
    for (const [logical, live] of Object.entries(m.LIVE_NAME)) {
      const el = document.querySelector(`[name="${cssEscape(live)}"]`);
      fields.push({
        logical,
        live,
        present: !!el,
        kind: el
          ? el.tagName.toLowerCase() + (el.type ? `:${el.type}` : "")
          : null,
      });
    }
    return {
      url: location.href,
      title: document.title,
      fields,
      form_state: readLiveFormState(m),
      select2: !!(global.jQuery && global.jQuery.fn && global.jQuery.fn.select2),
    };
  }

  global.TalkFillLive = {
    applyLiveActions,
    readLiveFormState,
    inspectPage,
  };
})(typeof self !== "undefined" ? self : window);
