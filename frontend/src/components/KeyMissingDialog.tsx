import { useEffect, useRef } from "react";

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * Shown when the backend has no SARVAM_API_KEY (health check, or a 503
 * "sarvam_key_not_set" from /api/stt or /api/tts). Never shows the key itself.
 */
export function KeyMissingDialog({ open, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="key-dialog-title"
      aria-describedby="key-dialog-body"
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-lg border-2 border-amber-600 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/50"
    >
      <div className="space-y-3 p-5">
        <h2 id="key-dialog-title" className="text-lg font-bold">
          Sarvam API key not set
        </h2>
        <div id="key-dialog-body" className="space-y-3 text-sm">
          <p>
            TalkFill is running in <strong>Demo Mode</strong>: your browser's speech recognition hears you, a
            built-in rule parser fills the form, and your browser's voice reads it back. Filling the form works
            without Sarvam; answering questions about the page needs the key.
          </p>
          <p className="font-semibold">To enable Sarvam's Indian-language voice:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              In the project folder, run <code className="rounded bg-slate-100 px-1">cp .env.example .env</code>
            </li>
            <li>
              Open <code className="rounded bg-slate-100 px-1">.env</code> and set{" "}
              <code className="rounded bg-slate-100 px-1">SARVAM_API_KEY=</code> to your key
            </li>
            <li>
              Restart: <code className="rounded bg-slate-100 px-1">docker compose up --build</code>
            </li>
          </ol>
          <p className="text-xs text-slate-600">
            The key stays on the server in <code>.env</code> (git-ignored); it is never sent to this page.
          </p>
        </div>
        <div className="flex justify-end pt-1">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="rounded bg-blue-900 px-4 py-2 font-semibold text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-400"
          >
            Continue in Demo Mode
          </button>
        </div>
      </div>
    </dialog>
  );
}
