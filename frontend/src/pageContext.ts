/**
 * Page reader: builds the page context the brain sees, from the live DOM —
 * the same job the Chrome extension's content script will do on real portals.
 * Field options come from what the page actually shows (e.g. districts that
 * have loaded). The captcha never leaves the page.
 */
import type { FormSchema, PageContext } from "./api";

const MAX_TEXT = 8000;

function readValue(name: string): string {
  const els = Array.from(document.querySelectorAll<HTMLInputElement>(`[name="${CSS.escape(name)}"]`));
  const first = els[0];
  if (!first) return "";
  if (first.type === "radio") return els.find((r) => r.checked)?.value ?? "";
  return first.value ?? "";
}

function readOptions(name: string): string[] | undefined {
  const sel = document.querySelector<HTMLSelectElement>(`select[name="${CSS.escape(name)}"]`);
  if (sel) return Array.from(sel.options).map((o) => o.value).filter(Boolean);
  const radios = Array.from(document.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(name)}"]`));
  return radios.length ? radios.map((r) => r.value) : undefined;
}

export function buildPageContext(schema: FormSchema): PageContext {
  const fields = schema.fields
    .filter((f) => f.type !== "captcha" && f.auto_fill !== false)
    .map((f) => ({
      key: f.id,
      label: f.label,
      type: f.type,
      required: f.required,
      format: f.format,
      options: readOptions(f.id) ?? f.options,
      value: readValue(f.id),
    }));
  const text = Array.from(document.querySelectorAll<HTMLElement>("[data-talkfill-page-text]"))
    .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
    .join("\n\n")
    .slice(0, MAX_TEXT);
  return { url: location.href, title: document.title, text, fields, form: "cpgrams-replica" };
}
