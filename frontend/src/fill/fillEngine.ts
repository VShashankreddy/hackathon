/**
 * Framework-agnostic form-fill engine.
 *
 * Operates on real DOM elements by `name` attribute using native value setters
 * plus input/change/blur events — the same technique a Chrome extension needs
 * on a live .gov.in portal, where React/Angular/jQuery listen for those events.
 * Dependent dropdowns are handled by polling until the wanted option exists.
 *
 * No React imports here on purpose.
 */

export type FillOp = "set" | "clear";

export interface FillAction {
  field: string;
  op: FillOp;
  value?: string;
}

export interface FillResult {
  field: string;
  ok: boolean;
  value: string;
  error?: string;
}

export interface FillOptions {
  /** Where to look for fields (default: document). */
  root?: ParentNode;
  /** Field ids in schema order; actions are applied in this order. */
  order?: string[];
  /** How long to wait for a select option / enabled select (ms). */
  optionTimeoutMs?: number;
  /** Highlight duration (ms); 0 disables. */
  flashMs?: number;
  /** CSS class added to the field wrapper while flashing. */
  flashClass?: string;
  /** Fields the engine must never touch. */
  forbidden?: string[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function nativeSet(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = Object.getPrototypeOf(el) as object;
  const desc = Object.getOwnPropertyDescriptor(proto, "value");
  if (desc?.set) desc.set.call(el, value);
  else el.value = value;
}

function fire(el: Element, ...types: string[]) {
  for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true }));
}

function cssEscape(s: string): string {
  return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&");
}

async function waitFor<T>(fn: () => T | null | undefined, timeoutMs: number): Promise<T | null> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - start >= timeoutMs) return null;
    await sleep(50);
  }
}

function findOption(sel: HTMLSelectElement, value: string): HTMLOptionElement | null {
  const want = value.trim().toLowerCase();
  for (const o of Array.from(sel.options)) {
    if (o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want) return o;
  }
  return null;
}

function flash(root: ParentNode, field: string, ms: number, cls: string) {
  if (ms <= 0) return;
  const wrap =
    root.querySelector<HTMLElement>(`[data-talkfill-wrapper="${cssEscape(field)}"]`) ??
    root.querySelector<HTMLElement>(`[name="${cssEscape(field)}"]`);
  if (!wrap) return;
  wrap.classList.add(cls);
  setTimeout(() => wrap.classList.remove(cls), ms);
}

async function applyOne(root: ParentNode, a: FillAction, timeoutMs: number): Promise<FillResult> {
  const value = a.op === "clear" ? "" : (a.value ?? "");
  const els = Array.from(root.querySelectorAll<HTMLElement>(`[name="${cssEscape(a.field)}"]`));
  const first = els[0];
  if (!first) return { field: a.field, ok: false, value, error: "field not found" };

  // Radio group
  if (first instanceof HTMLInputElement && first.type === "radio") {
    const radios = els as HTMLInputElement[];
    if (a.op === "clear") {
      // Frameworks can't observe an un-check; report so the caller can reset state.
      radios.forEach((r) => (r.checked = false));
      return { field: a.field, ok: false, value, error: "radio clear needs caller" };
    }
    const want = value.toLowerCase();
    const target = radios.find((r) => r.value.toLowerCase() === want);
    if (!target) return { field: a.field, ok: false, value, error: `no radio "${value}"` };
    if (!target.checked) target.click(); // click → checked + input/change events
    fire(target, "blur");
    return { field: a.field, ok: true, value: target.value };
  }

  // Select (possibly dependent and still loading)
  if (first instanceof HTMLSelectElement) {
    if (a.op === "clear") {
      nativeSet(first, "");
      fire(first, "input", "change", "blur");
      return { field: a.field, ok: true, value: "" };
    }
    const opt = await waitFor(() => {
      const sel = root.querySelector<HTMLSelectElement>(`select[name="${cssEscape(a.field)}"]`);
      if (!sel || sel.disabled) return null;
      const o = findOption(sel, value);
      return o ? { sel, o } : null;
    }, timeoutMs);
    if (!opt) return { field: a.field, ok: false, value, error: `option "${value}" not available` };
    nativeSet(opt.sel, opt.o.value);
    fire(opt.sel, "input", "change", "blur");
    return { field: a.field, ok: true, value: opt.o.value };
  }

  // Text input / textarea
  if (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement) {
    first.focus({ preventScroll: true });
    nativeSet(first, value);
    fire(first, "input", "change");
    first.blur();
    fire(first, "blur");
    return { field: a.field, ok: true, value };
  }

  return { field: a.field, ok: false, value, error: "unsupported element" };
}

/** Apply actions in schema order (state before district), waiting as needed. */
export async function applyActions(actions: FillAction[], opts: FillOptions = {}): Promise<FillResult[]> {
  const root = opts.root ?? document;
  const order = opts.order ?? [];
  const forbidden = new Set(opts.forbidden ?? ["captcha"]);
  const rank = (f: string) => {
    const i = order.indexOf(f);
    return i === -1 ? order.length : i;
  };
  const sorted = [...actions].sort((x, y) => rank(x.field) - rank(y.field));
  const results: FillResult[] = [];
  for (const a of sorted) {
    if (forbidden.has(a.field)) {
      results.push({ field: a.field, ok: false, value: "", error: "forbidden field" });
      continue;
    }
    const r = await applyOne(root, a, opts.optionTimeoutMs ?? 3000);
    if (r.ok) flash(root, a.field, opts.flashMs ?? 1500, opts.flashClass ?? "talkfill-flash");
    results.push(r);
    // Let frameworks re-render (e.g. state change → district list starts loading).
    await sleep(30);
  }
  return results;
}
