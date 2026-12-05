// A sidebar's Status rows, a review's and a project's: what each says on the left, its measure on the right, and what's
// behind it a click away.
import type { ReactNode } from "react";

// How big it is, in a word: by its lines changed and its files.
export function changesWord(add: number, del: number, files: number | null): string {
  const lines = add + del;
  const n = files ?? 0; // unknown while it loads: its lines alone
  if (lines <= 100 && n <= 5) return "Small changes";
  if (lines <= 600 && n <= 20) return "Moderate changes";
  return "Lots of changes";
}

// One row of Status: what it says on the left, on the right a mark in its colour or what stands in for one (the checks'
// count, the diff); a click shows or hides what's behind it.
export function StatusRow({
  id,
  said,
  end,
  children,
  open,
  setOpen,
}: {
  id: string;
  said: string; // "High risk", "Some checks failing", "Lots of changes"
  end: ReactNode;
  children: ReactNode;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  return (
    <li className="rv-status" data-status={id}>
      <button
        type="button"
        className="rv-status-row"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <span className="rv-status-said">{said}</span>
        {end}
      </button>
      {open && <div className="rv-status-more">{children}</div>}
    </li>
  );
}
