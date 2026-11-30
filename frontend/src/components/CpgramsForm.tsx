import { useEffect, useState } from "react";
import { getDistricts, type FieldSchema, type FormSchema } from "../api";
import { CaptchaImage } from "./Captcha";

export type FormValues = Record<string, string>;

interface Props {
  schema: FormSchema;
  values: FormValues;
  onChange: (id: string, value: string) => void;
  canSubmit: boolean;
  onSubmit: () => void;
  onReview: () => void;
  /** Clear every field (demo takes). */
  onReset: () => void;
  /** Changes on reset so the captcha image redraws with a new code. */
  resetKey?: number;
}

const inputCls =
  "w-full rounded-sm border border-slate-500 bg-white px-2 py-1.5 text-slate-900 focus:border-blue-800 focus:outline-none focus:ring-4 focus:ring-blue-300 disabled:bg-slate-100";

/**
 * Replica of the CPGRAMS registration form. Plain inputs/selects/radios with
 * stable id/name attributes so fillEngine (and later a Chrome extension) can
 * drive it through the DOM exactly like the real portal.
 */
export function CpgramsForm({ schema, values, onChange, canSubmit, onSubmit, onReview, onReset, resetKey }: Props) {
  const [districts, setDistricts] = useState<string[]>([]);
  const [loadingDistricts, setLoadingDistricts] = useState(false);
  const state = values.state ?? "";

  // Dependent dropdown: districts load (slowly) only after a state is chosen.
  useEffect(() => {
    let cancelled = false;
    setDistricts([]);
    if (!state) return;
    setLoadingDistricts(true);
    getDistricts(state)
      .then((d) => {
        if (!cancelled) setDistricts(d);
      })
      .catch(() => {
        if (!cancelled) setDistricts([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingDistricts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [state]);

  const renderControl = (f: FieldSchema) => {
    const v = values[f.id] ?? "";
    const common = {
      id: f.id,
      name: f.id,
      "aria-required": f.required || undefined,
      "data-talkfill-field": f.id,
    };
    switch (f.type) {
      case "radio":
        return (
          <div role="radiogroup" aria-labelledby={`${f.id}-label`} className="flex gap-5 py-1">
            {(f.options ?? []).map((opt) => (
              <label key={opt} className="flex items-center gap-1.5">
                <input
                  type="radio"
                  id={`${f.id}-${opt.toLowerCase()}`}
                  name={f.id}
                  value={opt}
                  checked={v === opt}
                  onChange={() => onChange(f.id, opt)}
                  data-talkfill-field={f.id}
                  className="h-4 w-4 accent-blue-900 focus-visible:ring-4 focus-visible:ring-blue-300"
                />
                {opt}
              </label>
            ))}
          </div>
        );
      case "select": {
        const isDistrict = f.id === "district";
        const opts = f.id === "state" ? schema.states : isDistrict ? districts : (f.options ?? []);
        const placeholder = isDistrict
          ? !state
            ? "-- Select State first --"
            : loadingDistricts
              ? "Loading…"
              : "-- Select --"
          : "-- Select --";
        return (
          <select
            {...common}
            value={v}
            disabled={isDistrict && (!state || loadingDistricts)}
            aria-busy={isDistrict && loadingDistricts ? true : undefined}
            onChange={(e) => onChange(f.id, e.target.value)}
            className={inputCls}
          >
            <option value="">{placeholder}</option>
            {opts.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        );
      }
      case "textarea":
        return (
          <textarea
            {...common}
            rows={3}
            maxLength={f.max_length}
            value={v}
            onChange={(e) => onChange(f.id, e.target.value)}
            className={inputCls}
          />
        );
      case "captcha":
        return (
          <div className="flex flex-wrap items-center gap-3">
            <CaptchaImage key={resetKey} />
            <input
              {...common}
              type="text"
              autoComplete="off"
              value={v}
              onChange={(e) => onChange(f.id, e.target.value)}
              className={`${inputCls} max-w-40`}
              aria-describedby="captcha-note"
            />
            <span id="captcha-note" className="w-full text-xs text-slate-600">
              Type the code yourself — TalkFill never fills the security code.
            </span>
          </div>
        );
      default:
        return (
          <input
            {...common}
            type={f.type === "email" ? "email" : "text"}
            inputMode={f.inputmode}
            maxLength={f.max_length}
            value={v}
            onChange={(e) => onChange(f.id, e.target.value)}
            className={inputCls}
          />
        );
    }
  };

  return (
    <form
      id="cpgrams-registration"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit) onSubmit();
      }}
      className="border border-slate-400 bg-white"
    >
      <h2 className="border-b border-slate-400 bg-slate-200 px-4 py-2 text-base font-bold text-slate-900">
        Registration Form
      </h2>
      <div className="divide-y divide-slate-200">
        {schema.fields.map((f) => (
          <div
            key={f.id}
            className="grid grid-cols-1 gap-1 px-4 py-2.5 sm:grid-cols-[11rem_1fr] sm:items-start sm:gap-4"
          >
            {f.type === "radio" ? (
              <span id={`${f.id}-label`} className="pt-1.5 text-sm font-semibold text-slate-800">
                {f.label}
                {f.required && <span className="text-red-700"> *</span>}
              </span>
            ) : (
              <label htmlFor={f.id} className="pt-1.5 text-sm font-semibold text-slate-800">
                {f.label}
                {f.required && <span className="text-red-700"> *</span>}
              </label>
            )}
            <div data-talkfill-wrapper={f.id} className="rounded-sm transition-colors">
              {renderControl(f)}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-400 bg-slate-50 px-4 py-3">
        <button
          type="button"
          onClick={onReview}
          className="rounded-sm border-2 border-blue-900 bg-white px-4 py-1.5 font-semibold text-blue-900 hover:bg-blue-50 focus-visible:ring-4 focus-visible:ring-blue-400"
        >
          Review
        </button>
        <button
          type="submit"
          disabled={!canSubmit}
          title={canSubmit ? undefined : "Open Review and type the security code first"}
          className="rounded-sm bg-blue-900 px-5 py-1.5 font-semibold text-white hover:bg-blue-800 focus-visible:ring-4 focus-visible:ring-blue-400 disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          Submit
        </button>
        <button
          type="button"
          onClick={onReset}
          className="rounded-sm border border-slate-400 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 focus-visible:ring-4 focus-visible:ring-blue-400"
        >
          Reset form
        </button>
        <span className="text-xs text-slate-600">
          * required · Submit unlocks after Review + security code
        </span>
      </div>
    </form>
  );
}
