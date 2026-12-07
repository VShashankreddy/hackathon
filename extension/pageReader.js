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
      const t = collapse(node.textContent || "");
      if (!t || isGeneric(cleanLabel(t))) {
        if (/\*/.test(t) || /required/i.test(node.getAttribute("aria-label") || "")) parts.push("*");
        continue;
      }
      parts.push(t);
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

  /**
   * Text a form puts where you type, not the question: never a label.
   * Google Forms uses "Your answer" as an aria-label on Address / Comments.
   */
  const GENERIC_RX = new RegExp(
    "^(?:your answer|your email|short answer text|long answer text|choose|choose an option|select|select one|" +
      "please select|select an option|enter here|type here|enter text|answer|other|" +
      "आपका उत्तर|आपका जवाब|चुनें|चुनिए|यहां दर्ज करें|यहाँ दर्ज करें|" +
      "మీ సమాధానం|మీ జవాబు|ఎంచుకోండి|ఇక్కడ నమోదు చేయండి)$",
    "i",
  );

  /** Drop the required "*" and "Required question" from label text. */
  function cleanLabel(t) {
    return collapse(String(t || "").replace(/required question/gi, " ").replace(/\*/g, " ")).replace(/[\s:]+$/, "");
  }

  function isGeneric(t) {
    const c = collapse(String(t || "").replace(/^[\s\-–—.:]+|[\s\-–—.:…]+$/g, ""));
    return !c || GENERIC_RX.test(c);
  }

  /** {text, starred}: starred = the raw text carried a required marker. */
  function candidate(raw) {
    const r = collapse(raw);
    const text = cleanLabel(r);
    if (!text || isGeneric(text)) return null;
    return { text, starred: /\*|required question/i.test(r) };
  }

  /** The question's container (Google Forms: [role=listitem]) when it holds only this field. */
  function fieldContainer(el, els) {
    const group = els || [el];
    const host = el.closest(
      "[role='listitem'], fieldset, .form-group, .form-row, .question, [data-question], [role='group'], li",
    );
    if (!host) return null;
    const ariaGroup = (n) => n.closest("[role=radiogroup], [role=listbox], [role=list], [role=group]");
    const mine = ariaGroup(group[0]);
    const controls = host.querySelectorAll(
      "input:not([type=hidden]), textarea, select, [role=radio], [role=checkbox], [role=listbox]",
    );
    for (const c of controls) {
      if (isWidgetChrome(c)) continue;
      if (group.some((g) => g === c || g.contains(c) || c.contains(g))) continue;
      if (mine && host.contains(mine) && ariaGroup(c) === mine) continue;
      if (c.type === "radio" && group[0].type === "radio" && c.name && c.name === group[0].name) continue;
      return null; // another question shares this container: its heading is not ours
    }
    return host;
  }

  function headingIn(host) {
    if (!host) return null;
    if (host.tagName === "FIELDSET") {
      const legend = host.querySelector("legend");
      if (legend) return legend;
    }
    const sel = "[role='heading'], h1, h2, h3, h4, h5, h6, legend, .question-title, .control-label, .form-label";
    for (const n of host.querySelectorAll(sel)) {
      if (n.querySelector("input, select, textarea")) continue;
      return n;
    }
    const lbl = Array.from(host.querySelectorAll("label")).find((n) => !n.querySelector("input, select, textarea") && !n.getAttribute("for"));
    return lbl || null;
  }

  function tableRowLabel(el) {
    const row = el.closest("tr");
    if (!row) return "";
    for (const cell of row.children) {
      if (cell.contains(el)) break;
      if (cell.querySelector("input, select, textarea")) continue;
      const t = collapse(cell.textContent || "");
      if (t && t.length <= 180) return t;
    }
    return "";
  }

  /**
   * Label order: aria-labelledby → aria-label → label[for] → wrapping <label> →
   * question container heading → table-row label → title → nearby text → placeholder.
   * Generic text ("Your answer", "Choose") is skipped at every step.
   */
  function resolveLabel(el, els) {
    const steps = [
      () => ariaLabelledBy(el),
      () => el.getAttribute("aria-label"),
      () => explicitLabel(el),
      () => {
        const wrap = el.closest("label");
        return wrap ? textWithout(wrap) : "";
      },
      () => {
        const h = headingIn(fieldContainer(el, els));
        return h ? h.textContent : "";
      },
      () => tableRowLabel(el),
      () => el.getAttribute("title"),
      () => nearbyText(el),
      () => el.getAttribute("placeholder"),
    ];
    for (const step of steps) {
      const c = candidate(step());
      if (c) return c;
    }
    return { text: "", starred: false };
  }

  function controlLabel(el) {
    return resolveLabel(el).text;
  }

  function containsAny(node, els) {
    return els.some((el) => node === el || (node.contains && node.contains(el)));
  }

  function radioGroupLabel(radios) {
    return radioGroupResolve(radios).text;
  }

  function radioGroupResolve(radios) {
    const first = radios[0];
    const host = first.closest("[role='radiogroup'], [role='group'], [role='list'], fieldset");
    if (host) {
      const legend = host.tagName === "FIELDSET" ? host.querySelector("legend") : null;
      const c =
        candidate(ariaLabelledBy(host)) ||
        candidate(host.getAttribute("aria-label")) ||
        candidate(legend ? legend.textContent : "");
      if (c) return c;
    }
    const h = headingIn(fieldContainer(first, radios));
    const hc = h ? candidate(h.textContent) : null;
    if (hc) return hc;
    const legacy = candidate(radioGroupHeuristic(radios));
    return legacy || { text: "", starred: false };
  }

  function radioGroupHeuristic(radios) {
    const first = radios[0];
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

  function isRequired(els, label, starred) {
    if (starred) return true;
    if (label && label.includes("*")) return true;
    for (const el of els) {
      if (el.required || el.getAttribute("aria-required") === "true") return true;
    }
    const host = els[0].closest("[role='radiogroup'], [role='listbox'], [role='list'], fieldset, .form-group");
    if (host && host.getAttribute("aria-required") === "true") return true;
    const item = els[0].closest("[role='listitem']");
    if (item && item.querySelector("[aria-label='Required question'], [aria-label='Required']")) return true;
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

  // ------------------------------------------------------------ ARIA widgets
  // Google Forms (and many React forms) draw choices as role=radio / role=checkbox /
  // role=listbox on <div>s, not native inputs.

  function ariaShown(el) {
    if (el.closest("[hidden]")) return false;
    if (el.closest("[aria-hidden='true']")) return false;
    if (el.getAttribute("aria-disabled") === "true") return false;
    return isShown(el);
  }

  function ariaOptionLabel(el) {
    const c =
      candidate(el.getAttribute("data-value")) ||
      candidate(el.getAttribute("aria-label")) ||
      candidate(ariaLabelledBy(el));
    if (c) return c.text;
    const wrap = el.closest("label");
    const t = collapse((wrap || el).textContent || "");
    return t && !isGeneric(t) ? t : "";
  }

  function listboxOptions(box) {
    return Array.from(box.querySelectorAll("[role='option']")).filter((o) => {
      const v = o.getAttribute("data-value");
      if (v === "") return false; // Google Forms' "Choose" row
      return !isGeneric(ariaOptionLabel(o) || o.textContent);
    });
  }

  function uniqueOptionLabels(nodes, labelOf) {
    const seen = new Set();
    const out = [];
    for (const n of nodes) {
      const t = labelOf(n);
      if (t && !seen.has(t)) {
        seen.add(t);
        out.push(t);
      }
    }
    return out;
  }

  /** The element that holds one question's choices (never a single option's own row). */
  function questionHost(el, role) {
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const r = n.getAttribute("role");
      if (role === "radio" && r === "radiogroup") return n;
      if ((r === "group" || r === "list" || r === "radiogroup") && (n.getAttribute("aria-labelledby") || n.getAttribute("aria-label"))) {
        return n;
      }
      if (r === "listitem" && n.querySelector("[role='heading']")) return n;
      if (n.tagName === "FIELDSET" || n.tagName === "FORM") return n;
    }
    return el.parentElement;
  }

  /** Google Forms keeps the answer in a hidden input named "entry.<id>": a stable key. */
  function hiddenEntryName(el) {
    for (let host = el.closest("[role='listitem']"); host; host = host.parentElement.closest("[role='listitem']")) {
      if (!host.querySelector("[role='heading']")) continue; // an option's row, not the question
      const hidden = host.querySelector("input[type='hidden'][name^='entry.']");
      return hidden ? hidden.getAttribute("name").replace(/_sentinel$/, "") : "";
    }
    return "";
  }

  /** Form builders' edit screens: their inputs are question settings, not answers. */
  function editorPage() {
    const host = location.hostname;
    const path = location.pathname;
    if (/(^|\.)docs\.google\.com$/.test(host) && /\/forms\/.*\/edit\b/.test(path)) return "Google Forms";
    if (/forms\.(office|microsoft)\.com$/.test(host) && /design/i.test(location.href)) return "Microsoft Forms";
    if (/(^|\.)jotform\.com$/.test(host) && /\/build\//.test(path)) return "Jotform";
    if (/^admin\.typeform\.com$/.test(host)) return "Typeform";
    return "";
  }

  function readFields() {
    const all = Array.from(
      document.querySelectorAll("input, textarea, select, [role='radio'], [role='checkbox'], [role='listbox']"),
    );
    const groups = [];
    const radioByName = new Map();
    const ariaGroups = new Map();

    all.forEach((el, index) => {
      const native = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
      if (!native) {
        if (!ariaShown(el)) return;
        const role = el.getAttribute("role");
        if (role === "listbox") {
          groups.push({ kind: "aria-listbox", els: [el], index });
          return;
        }
        // Radios / checkboxes of one question share a group (radiogroup, list, or the question item).
        const host = questionHost(el, role);
        const gkey = `${role}`;
        let byHost = ariaGroups.get(gkey);
        if (!byHost) ariaGroups.set(gkey, (byHost = new Map()));
        let g = byHost.get(host);
        if (!g) {
          g = { kind: `aria-${role}`, els: [], index };
          byHost.set(host, g);
          groups.push(g);
        }
        g.els.push(el);
        return;
      }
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
    const registry = new Map();

    for (const g of groups) {
      const el = g.els[0];
      let kind = g.kind;
      let type;
      let options = [];
      let value = "";
      let lab;
      let widget = "native";
      if (kind === "aria-listbox") {
        const opts = listboxOptions(el);
        lab = resolveLabel(el);
        type = "select";
        widget = "aria-listbox";
        options = uniqueOptionLabels(opts, ariaOptionLabel);
        const sel = opts.find((o) => o.getAttribute("aria-selected") === "true");
        value = sel ? ariaOptionLabel(sel) : "";
      } else if (kind === "aria-radio" || kind === "aria-checkbox") {
        lab = radioGroupResolve(g.els);
        const multi = kind === "aria-checkbox" && (g.els.length > 1 || !!lab.text);
        type = kind === "aria-radio" ? "radio" : "checkbox";
        widget = kind;
        const checked = g.els.filter((n) => n.getAttribute("aria-checked") === "true");
        if (type === "radio" || multi) {
          options = uniqueOptionLabels(g.els, ariaOptionLabel);
          value = checked.map(ariaOptionLabel).filter(Boolean).join(", ");
        } else {
          lab = { text: ariaOptionLabel(el), starred: false };
          value = checked.length ? "yes" : "";
        }
      } else {
        kind = g.kind === "radio" ? "radio" : inputKind(el);
        lab = kind === "radio" ? radioGroupResolve(g.els) : resolveLabel(el, g.els);
        if (kind === "radio" && !lab.text) lab = resolveLabel(el, g.els);
        type = fieldType(el, kind);
        if (type === "select") options = selectOptions(el);
        if (type === "radio") options = radioOptions(g.els);
        value = currentValue(el, kind, g.els);
        if (type === "select" && isSelect2Native(el)) widget = "select2";
      }
      const label = lab.text;
      const name = el.getAttribute("name") || "";
      const id = el.id || "";
      if (isForbidden(name, id, label) || g.els.some((node) => isForbidden(node.getAttribute("name"), node.id, ""))) {
        continue;
      }
      const key = claimKey(name || hiddenEntryName(el), id, g.index, used);
      const field = { key, label, type, required: isRequired(g.els, label, lab.starred), options, value };
      const ph = collapse(el.getAttribute("placeholder") || "");
      if (ph) field.placeholder = ph;
      fields.push(field);
      registry.set(key, { els: g.els.slice(), label, type, widget, multi: type === "checkbox" && options.length > 0 });
    }

    // Two questions with the same label (e.g. both read "Address"): add the question number.
    const counts = new Map();
    for (const f of fields) {
      const k = f.label.toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    fields.forEach((f, i) => {
      const k = f.label.toLowerCase();
      if (!f.label || counts.get(k) > 1) {
        f.label = f.label ? `${f.label} (question ${i + 1})` : `Question ${i + 1}`;
        const entry = registry.get(f.key);
        if (entry) entry.label = f.label;
      }
    });

    const form_state = {};
    for (const f of fields) if (f.value) form_state[f.key] = f.value;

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
    const editor = editorPage();
    if (editor) {
      api.registry = new Map();
      return {
        url: location.href,
        title: document.title,
        text: "",
        fields: [],
        form_state: {},
        editor,
        notice: "This is the form editor. Open Preview to fill it.",
      };
    }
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
    if (editorPage()) return { fields: [], form_state: {} };
    return readFields();
  }

  /** What the field list looks like, ignoring values — changes mean "read again". */
  function signatureOf(fields) {
    return (fields || [])
      .map((f) => `${f.key}|${f.label}|${f.type}|${(f.options || []).length}|${f.required ? 1 : 0}`)
      .join("\n");
  }

  function signature() {
    return signatureOf(readValues().fields);
  }

  const api = { readPage, readValues, signature, signatureOf, isSelect2Native, ariaOptionLabel, listboxOptions, registry: new Map() };
  global.TalkFillPage = api;
})(typeof self !== "undefined" ? self : window);
