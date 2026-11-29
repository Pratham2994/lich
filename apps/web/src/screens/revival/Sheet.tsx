import type { ReactNode } from "react";

// A sheet of print pinned to the wall, with its heading.
export function Sheet({ title, children, className = "", id }: { title: ReactNode; children: ReactNode; className?: string; id: string }) {
  return (
    <section className={`rv-sheet on-paper ${className}`.trim()} aria-labelledby={id}>
      <span className="rv-pin" aria-hidden="true" />
      <h2 className="rv-sheet-h" id={id}>
        {title}
      </h2>
      {children}
    </section>
  );
}
