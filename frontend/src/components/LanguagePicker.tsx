import { LANGUAGES, type LangCode } from "../languages";

interface Props {
  value: LangCode;
  onChange: (l: LangCode) => void;
}

export function LanguagePicker({ value, onChange }: Props) {
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="mb-1 text-sm font-semibold text-slate-700">Speak in</legend>
      {LANGUAGES.map((l) => (
        <label
          key={l.code}
          className={`cursor-pointer rounded-md border-2 px-3 py-1.5 text-sm focus-within:ring-4 focus-within:ring-blue-400 ${
            value === l.code
              ? "border-blue-900 bg-blue-900 text-white"
              : "border-slate-400 bg-white text-slate-900 hover:border-blue-900"
          }`}
        >
          <input
            type="radio"
            name="tf-language"
            value={l.code}
            checked={value === l.code}
            onChange={() => onChange(l.code)}
            className="sr-only"
          />
          {l.native} <span className="opacity-75">({l.label})</span>
        </label>
      ))}
    </fieldset>
  );
}
