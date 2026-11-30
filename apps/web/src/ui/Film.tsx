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
