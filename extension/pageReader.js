/**
 * Read any form on the page into a TalkFill page context.
 * Field keys are what the brain sends back. Never includes captcha,
 * security code, password, OTP, PIN, or Aadhaar controls (lib/sensitive.js).
 * Each read also rebuilds TalkFillPage.registry: Map<key, {els, label, type, widget}>,
 * so a fill can find its elements without reading the page again.
 * No imports — content-script global. Needs lib/sensitive.js first.
 */
(function (global) {
  const TEXT_CAP = 8000;
  const S = global.TalkFillSensitive;
  const SKIP_INPUT_TYPES = {
    hidden: 1,
    submit: 1,
    button: 1,
    image: 1,
    file: 1,
    reset: 1,
    color: 1,
    range: 1,
  };

  function collapse(s) {
    return String(s || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function cssEscape(s) {
    return typeof CSS !== "undefined" && CSS.escape
      ? CSS.escape(String(s))
      : String(s).replace(/["\\]/g, "\\$&");
  }

  function isForbidden(name, id, label) {
    return S.matches(name, id, label);
  }

  function inputKind(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.tagName === "TEXTAREA") return "textarea";
    if (el.tagName === "SELECT") return "select";
    if (el.tagName !== "INPUT") return "";
    return (el.getAttribute("type") || "text").toLowerCase();
  }

  /** Select2 hides the real <select> (often aria-hidden) and keeps the options there. */
  function isSelect2Native(el) {
    if (!el || el.tagName !== "SELECT") return false;
    if (el.classList.contains("select2-hidden-accessible")) return true;
    if (el.classList.contains("select2-offscreen")) return true;
    if (el.hasAttribute("data-select2-id")) return true;
    const next = el.nextElementSibling;
    if (!next || !next.classList) return false;
    return next.classList.contains("select2") || next.classList.contains("select2-container");
  }

  /** Select2's search box is not the field. It sits inside the widget, often aria-hidden. */
  function isWidgetChrome(el) {
    return !!el.closest(".select2-container, .select2-dropdown, .select2-search, .select2-drop");
  }

  function badAutocomplete(el) {
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    return (
      ac.includes("password") ||
      ac.includes("one-time-code") ||
      ac.includes("aadhaar") ||
      ac.includes("aadhar")
    );
  }

  function isVisuallyHidden(el) {
    if (el.hasAttribute("hidden") || (el.closest && el.closest("[hidden]"))) return true;
    // Below the fold is still included. Select2's clipped <select> is the real control.
    if (isSelect2Native(el)) return false;
    let cs;
    try {
      cs = getComputedStyle(el);
    } catch (e) {
      return false;
    }
    if (!cs) return false;
    const kind = inputKind(el);
    // Styled radios/checkboxes hide the input and show the label. Still the real control.
    if (kind === "radio" || kind === "checkbox") return false;
    return cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse";
  }

  /** Ancestor aria-hidden, not the element itself (Select2 sets that on the real <select>). */
  function ariaHiddenAncestor(el) {
    let n = el.parentElement;
    while (n) {
      if (n.getAttribute("aria-hidden") === "true") return true;
      n = n.parentElement;
    }
    return false;
  }

  function skipStructural(el) {
    const kind = inputKind(el);
    if (!kind) return true;
    if (isWidgetChrome(el)) return true;
    if (kind === "password") return true;
    if (el.tagName === "INPUT" && SKIP_INPUT_TYPES[kind]) return true;
    if (el.disabled) return true;
    if (badAutocomplete(el)) return true;
    if (isVisuallyHidden(el)) return true;
    // Inside aria-hidden and not a named/id'd control: widget chrome, not the field.
    const named = !!(el.getAttribute("name") || el.id);
    const selfHidden = el.getAttribute("aria-hidden") === "true";
    if ((ariaHiddenAncestor(el) || (selfHidden && el.tagName !== "SELECT")) && !named && !isSelect2Native(el)) {
      return true;
    }
    return false;
  }

  function textWithout(el) {
    if (!el) return "";
    const clone = el.cloneNode(true);
    clone.querySelectorAll("input, textarea, select, button, script, style").forEach((n) => n.remove());
    return collapse(clone.textContent || "");
  }

  function explicitLabel(el) {
    if (!el.id) return "";
    let lbl = null;
    try {
      lbl = document.querySelector(`label[for="${cssEscape(el.id)}"]`);
    } catch (e) {
      lbl = null;
    }
    return lbl ? textWithout(lbl) : "";
  }

  function ariaLabelledBy(el) {
    const ids = (el.getAttribute("aria-labelledby") || "").trim().split(/\s+/).filter(Boolean);
    if (!ids.length) return "";
    const parts = [];
    for (const id of ids) {
      const node = document.getElementById(id);
      if (!node) continue;
      // Select2 points aria-labelledby at the rendered value, not the field name.
      if (node.closest(".select2, .select2-container")) continue;
      parts.push(node.textContent || "");
    }
    return collapse(parts.join(" "));
  }

  function nearbyText(el) {
    const preferred = [];
    const fallback = [];
    const take = (node) => {
      if (!node || node.nodeType !== 1) return;
      if (node.matches("input, select, textarea, button, script, style")) return;
      if (node.querySelector("input, select, textarea")) return;
      const t = collapse(node.textContent || "");
      if (!t || t.length > 180) return;
      if (node.matches("label, legend, th, td, .control-label, .col-form-label, .form-label")) {
        preferred.push(t);
      } else if (node.matches("span, div, p, strong, b")) {
        fallback.push(t);
      }
    };
    let node = el;
    for (let depth = 0; depth < 6 && node; depth++) {
      let prev = node.previousElementSibling;
      for (let steps = 0; prev && steps < 5; steps++) {
        take(prev);
        if (preferred.length) return preferred[0];
        prev = prev.previousElementSibling;
      }
      if (node.matches && node.matches("form, fieldset, .form-group, .form-row, tr, li")) break;
      node = node.parentElement;
    }
    return fallback[0] || "";
  }

  function controlLabel(el) {
    const byFor = explicitLabel(el);
    if (byFor) return byFor;
    const wrap = el.closest("label");
    if (wrap) {
      const t = textWithout(wrap);
      if (t) return t;
    }
    const aria = collapse(el.getAttribute("aria-label") || "");
    if (aria) return aria;
    const by = ariaLabelledBy(el);
    if (by) return by;
    const ph = collapse(el.getAttribute("placeholder") || "");
    if (ph) return ph;
    return nearbyText(el);
  }

  function containsAny(node, els) {
    return els.some((el) => node === el || (node.contains && node.contains(el)));
  }

  function radioGroupLabel(radios) {
    const first = radios[0];
    const host = first.closest("[role='radiogroup'], fieldset");
    if (host) {
      const legend = host.querySelector("legend");
      if (legend) {
        const t = collapse(legend.textContent || "");
        if (t) return t;
      }
      const by = ariaLabelledBy(host);
      if (by) return by;
    }
    const ids = new Set(radios.map((r) => r.id).filter(Boolean));
    const preferred = [];
    const fallback = [];
    const take = (node) => {
      if (!node || node.nodeType !== 1) return;
      const forId = node.getAttribute("for");
      if (forId && ids.has(forId)) return;
      if (containsAny(node, radios)) return;
      if (node.querySelector("input, select, textarea")) return;
      const t = collapse(node.textContent || "");
      if (!t || t.length > 180) return;
      if (node.matches("label, legend, .control-label, .col-form-label, .form-label")) preferred.push(t);
      else if (node.matches("span, div, p, strong")) fallback.push(t);
    };
    let node = first;
    for (let depth = 0; depth < 6 && node; depth++) {
      let prev = node.previousElementSibling;
      for (let steps = 0; prev && steps < 6; steps++) {
        take(prev);
        prev = prev.previousElementSibling;
      }
      if (preferred.length) return preferred[0];
      if (node.matches && node.matches("form, fieldset, .form-group, .form-row, tr")) break;
      node = node.parentElement;
    }
    return fallback[0] || "";
  }

  function optionLabel(el) {
    const byFor = explicitLabel(el);
    if (byFor) return byFor;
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
        if (n.matches && n.matches("label, span")) {
          const forId = n.getAttribute("for");
          if (forId && forId !== el.id) break;
          if (!n.querySelector("input, select, textarea")) {
            const t = collapse(n.textContent || "");
            if (t) return t;
          }
        }
        break;
      }
      n = n.nextSibling;
    }
    return "";
  }

  function isPlaceholderOption(o) {
    const text = collapse(o.text || "");
    const value = String(o.value || "").trim();
    if (!text) return true;
    if (/^(?:select|choose|please\b|--)/i.test(text)) return true;
    if (!value && /select|choose|--/i.test(text)) return true;
    return false;
  }

  function selectOptions(sel) {
    const out = [];
    for (const o of Array.from(sel.options || [])) {
      if (isPlaceholderOption(o)) continue;
      const text = collapse(o.text || "");
      if (text) out.push(text);
    }
    return out;
  }

  function selectValue(sel) {
    const o = sel.selectedOptions && sel.selectedOptions[0];
    if (!o || isPlaceholderOption(o)) return "";
    return collapse(o.text || "");
  }

  function radioOptions(radios) {
    const out = [];
    for (const r of radios) {
      const label = optionLabel(r);
      const value = collapse(r.value || "");
      if (label) out.push(label);
      else if (value) out.push(value);
      if (label && value && value.toLowerCase() !== label.toLowerCase()) out.push(value);
    }
    return out;
  }

  function radioValue(radios) {
    const checked = radios.find((r) => r.checked);
    if (!checked) return "";
    return optionLabel(checked) || collapse(checked.value || "");
  }

  function fieldType(el, kind) {
    if (kind === "textarea" || kind === "select" || kind === "radio" || kind === "checkbox") return kind;
    if (kind === "email" || kind === "number") return kind;
    return "text";
  }

  function isRequired(els, label) {
    if (label && label.includes("*")) return true;
    for (const el of els) {
      if (el.required || el.getAttribute("aria-required") === "true") return true;
    }
    const host = els[0].closest("[role='radiogroup'], fieldset, .form-group");
    if (host && host.getAttribute("aria-required") === "true") return true;
    return false;
  }

  function claimKey(name, id, index, used) {
    if (name && !used.has(name)) {
      used.add(name);
      return name;
    }
    if (id && !used.has(id)) {
      used.add(id);
      return id;
    }
    let key = `tf_${index}`;
    let n = 1;
    while (used.has(key)) {
      n += 1;
      key = `tf_${index}_${n}`;
    }
    used.add(key);
    return key;
  }

  function currentValue(el, kind, group) {
    if (kind === "select") return selectValue(el);
    if (kind === "radio") return radioValue(group);
    if (kind === "checkbox") return el.checked ? "yes" : "";
    return String(el.value || "").trim();
  }

  function readFields() {
    const all = Array.from(document.querySelectorAll("input, textarea, select"));
    const groups = [];
    const radioByName = new Map();

    all.forEach((el, index) => {
      if (skipStructural(el)) return;
      const kind = inputKind(el);
      if (kind === "radio") {
        const name = el.getAttribute("name") || "";
        if (name) {
          let g = radioByName.get(name);
          if (!g) {
            g = { kind: "radio", els: [], index };
            radioByName.set(name, g);
            groups.push(g);
          }
          g.els.push(el);
          return;
        }
      }
      groups.push({ kind, els: [el], index });
    });

    const used = new Set();
    const fields = [];
    const form_state = {};
    const registry = new Map();

    for (const g of groups) {
      const el = g.els[0];
      const kind = g.kind === "radio" ? "radio" : inputKind(el);
      const name = (kind === "radio" ? el.getAttribute("name") : el.getAttribute("name")) || "";
      const id = el.id || "";
      const label = kind === "radio" ? radioGroupLabel(g.els) || controlLabel(el) : controlLabel(el);
      if (isForbidden(name, id, label) || g.els.some((node) => isForbidden(node.getAttribute("name"), node.id, ""))) {
        continue;
      }
      const key = claimKey(kind === "radio" ? name : name, id, g.index, used);
      const type = fieldType(el, kind);
      let options = [];
      if (type === "select") options = selectOptions(el);
      if (type === "radio") options = radioOptions(g.els);
      const value = currentValue(el, kind, g.els);
      const field = {
        key,
        label,
        type,
        required: isRequired(g.els, label),
        options,
        value,
      };
      fields.push(field);
      if (value) form_state[key] = value;
      registry.set(key, {
        els: g.els.slice(),
        label,
        type,
        widget: type === "select" && isSelect2Native(el) ? "select2" : "native",
      });
    }

    // Strong references, replaced wholesale on every read: it only ever holds
    // the latest read's elements, and the content script dies on navigation.
    api.registry = registry;
    return { fields, form_state };
  }

  function isShown(el) {
    if (el.closest("[hidden]")) return false;
    if (el.closest("[aria-hidden='true']")) return false;
    let cs;
    try {
      cs = getComputedStyle(el);
    } catch (e) {
      return true;
    }
    return cs.display !== "none" && cs.visibility !== "hidden";
  }

  function isCaptchaHost(el) {
    const hint = `${el.getAttribute("class") || ""} ${el.id || ""} ${el.getAttribute("alt") || ""}`;
    return /captcha/i.test(hint);
  }

  /** Visible help text. Input values and captcha-image alt text stay out. */
  function scrubText(el) {
    if (isCaptchaHost(el)) return "";
    const clone = el.cloneNode(true);
    clone
      .querySelectorAll("script, style, noscript, input, textarea, select, option, button, img, svg, canvas, iframe")
      .forEach((n) => n.remove());
    const drop = [];
    clone.querySelectorAll("*").forEach((n) => {
      if (/captcha/i.test(`${n.getAttribute("class") || ""} ${n.id || ""}`)) drop.push(n);
    });
    drop.forEach((n) => n.remove());
    return collapse(clone.textContent || "");
  }

  function readVisibleText() {
    const sel = "h1, h2, h3, h4, h5, h6, [role='note'], .help-block, .form-text, details, summary, .faq, #faq, p";
    const nodes = Array.from(document.querySelectorAll(sel));
    const taken = [];
    const parts = [];
    for (const el of nodes) {
      if (taken.some((t) => t.contains(el))) continue;
      if (el.closest("button, textarea, select, option")) continue;
      if (el.tagName === "P" && el.closest("label")) continue;
      if (isCaptchaHost(el)) continue;
      if (!isShown(el)) continue;
      const chunk = scrubText(el);
      if (!chunk) continue;
      parts.push(chunk);
      taken.push(el);
    }
    let text = parts.join(" ").replace(/\s+/g, " ").trim();
    if (text.length > TEXT_CAP) text = text.slice(0, TEXT_CAP);
    return text;
  }

  function readPage() {
    const { fields, form_state } = readFields();
    return {
      url: location.href,
      title: document.title,
      text: readVisibleText(),
      fields,
      form_state,
    };
  }

  /** Values only (cheaper than readPage: no page text). Also refreshes the registry. */
  function readValues() {
    return readFields();
  }

  /** What the field list looks like, ignoring values — changes mean "read again". */
  function signatureOf(fields) {
    return (fields || [])
      .map((f) => `${f.key}|${f.label}|${f.type}|${(f.options || []).length}|${f.required ? 1 : 0}`)
      .join("\n");
  }

  function signature() {
    return signatureOf(readFields().fields);
  }

  const api = { readPage, readValues, signature, signatureOf, isSelect2Native, registry: new Map() };
  global.TalkFillPage = api;
})(typeof self !== "undefined" ? self : window);
