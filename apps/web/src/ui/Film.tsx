import type { ReactNode } from "react";
import { classes } from "./classes";

// Parts of a film on the lightbox. All of them are decoration: the screen
// says the same things in its own text, so each is hidden from screen
// readers.

// The two steel clips that hold a film to the lightbox. Place inside .panel.
export function Clips() {
  return (
    <div className="clips" aria-hidden="true">
      <i />
      <i />
    </div>
  );
}

type EdgesProps = {
  top: ReactNode;
  side?: ReactNode;
  bottom?: ReactNode;
  markers?: boolean;
};

// The print along a film's edges, the notches cut in its corner and the
// lead R and L markers. Place inside .film.
export function FilmEdges({ top, side, bottom, markers = true }: EdgesProps) {
  return (
    <>
      <div className="edge edge-top" aria-hidden="true">
        {top}
      </div>
      {Boolean(side) && (
        <div className="edge edge-side" aria-hidden="true">
          {side}
        </div>
      )}
      {Boolean(bottom) && (
        <div className="edge edge-bottom" aria-hidden="true">
          {bottom}
        </div>
      )}
      <div className="notches" aria-hidden="true">
        <i />
        <i className="v" />
        <i />
      </div>
      {markers && (
        <>
          <span className="lead lead-r" aria-hidden="true">
            R
          </span>
          <span className="lead lead-l" aria-hidden="true">
            L
          </span>
        </>
      )}
    </>
  );
}

// An unexposed film with a scan line passing down it, shown in place of
// content after a wait (useWait's "blank") and in the loading states. The
// container that holds it carries aria-busy; under reduced motion the line
// is not drawn.
export function BlankFilm({ className }: { className?: string }) {
  return (
    <span className={classes("blank-film", className)}>
      <span className="scanbar" />
    </span>
  );
}
