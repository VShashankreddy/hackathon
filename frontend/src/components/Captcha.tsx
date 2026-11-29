import { useCallback, useEffect, useRef, useState } from "react";

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomCode(n = 6): string {
  let s = "";
  for (let i = 0; i < n; i++) s += CHARS[Math.floor(Math.random() * CHARS.length)];
  return s;
}

/** Fake security-code image. Prototype only — never validated, never auto-filled. */
export function CaptchaImage() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [code, setCode] = useState(randomCode);

  const draw = useCallback(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.fillStyle = "#e8edf3";
    ctx.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < 6; i++) {
      ctx.strokeStyle = `hsl(${Math.random() * 360},40%,60%)`;
      ctx.beginPath();
      ctx.moveTo(Math.random() * c.width, Math.random() * c.height);
      ctx.lineTo(Math.random() * c.width, Math.random() * c.height);
      ctx.stroke();
    }
    ctx.font = "bold 24px monospace";
    ctx.textBaseline = "middle";
    [...code].forEach((ch, i) => {
      ctx.save();
      ctx.translate(14 + i * 22, c.height / 2);
      ctx.rotate((Math.random() - 0.5) * 0.6);
      ctx.fillStyle = "#1e293b";
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    });
  }, [code]);

  useEffect(draw, [draw]);

  return (
    <div className="flex items-center gap-2">
      <canvas
        ref={ref}
        width={150}
        height={44}
        role="img"
        aria-label="Security code image (type the characters you see)"
        className="rounded border border-slate-400"
      />
      <button
        type="button"
        onClick={() => setCode(randomCode())}
        className="rounded border border-slate-400 bg-white px-2 py-1 text-sm hover:bg-slate-100 focus-visible:ring-4 focus-visible:ring-blue-400"
        aria-label="Get a new security code"
      >
        ↻
      </button>
    </div>
  );
}
