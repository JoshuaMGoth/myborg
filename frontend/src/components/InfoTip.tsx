import { ReactNode, useState } from "react";

/** Hover (and keyboard-focusable) info tooltip — the "learn as you go" system. */
export function InfoTip({ text, children }: { text: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex items-center">
      {children}
      <button
        type="button"
        aria-label="More information"
        className="ml-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full border border-ink-600 text-[10px] font-bold text-ink-400 hover:border-accent-500 hover:text-accent-500 focus:border-accent-500 focus:text-accent-500 focus:outline-none"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        i
      </button>
      {open && (
        <span
          role="tooltip"
          className="animate-fade-up absolute left-1/2 top-full z-50 mt-2 w-64 -translate-x-1/2 rounded-lg border border-ink-700 bg-ink-850 p-3 text-xs font-normal normal-case leading-relaxed text-ink-200 shadow-xl"
        >
          {text}
        </span>
      )}
    </span>
  );
}
