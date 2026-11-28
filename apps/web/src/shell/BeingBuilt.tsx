import { ROUTES, repoPath, type Room, type Route } from "../router";
import { Clips } from "../ui/Film";
import { useGuide } from "./app-state";
import { useScreenHeading } from "./hooks";

// The routes a later spec builds land here, as in X's phase 1: a film on the
// lightbox with nothing exposed yet, so no link on the six screens is a dead
// click. The screen takes its route as a prop, because a leaving page keeps
// showing the route it was opened for.

// The Room's name in the detail text, and in the heading of an unknown path.
const ROOM_LABEL: Record<Room, string> = {
  lobby: "Admissions",
  radiology: "Radiology",
  morgue: "Morgue",
  seance: "Séance table",
  darkroom: "Darkroom",
  archive: "Film archive",
};

// The pencil line each Room writes on its unexposed film.
const LINE: Record<Room, string> = {
  morgue: "The drawers are still being fitted.",
  seance: "The candles are not lit yet.",
  darkroom: "The safelight is still in its box.",
  archive: "The films are still being sorted.",
  lobby: "The tour guide is on a break.",
  radiology: "This film is still in the tank.",
};

export function BeingBuilt({ route }: { route: Route }) {
  const heading = useScreenHeading();
  useGuide("Wrong floor. Try radiology.", "empty");
  const row = ROUTES[route.name];
  const what = row.built ? ROOM_LABEL[route.room] : row.beingBuilt;
  const { owner, name } = route.params;
  const repo = owner !== undefined && name !== undefined ? { owner, name } : null;
  return (
    <main className={`built room-${route.room}`} id="main" tabIndex={-1}>
      <div className="panel built-panel">
        <Clips />
        <div className="film built-film">
          <div className="built-copy">
            <p className="built-floor" aria-hidden="true">
              {row.floor}
            </p>
            <h1 className="display-2" tabIndex={-1} ref={heading}>
              {what}: being built.
            </h1>
            <p className="built-line hand-note">{LINE[route.room]}</p>
            <p className="built-detail">
              This screen of the {ROOM_LABEL[route.room].toLowerCase()} comes in a later build of this prototype. The
              route works; the room behind it is not finished.
            </p>
            <div className="built-actions">
              {repo === null ? (
                <a className="btn btn-primary" href="/">
                  Back to radiology
                </a>
              ) : (
                <>
                  <a className="btn btn-primary" href={repoPath(repo.owner, repo.name)}>
                    {`Back to the ${repo.owner}/${repo.name} film`}
                  </a>
                  <a className="btn btn-ghost" href="/">
                    Back to radiology
                  </a>
                </>
              )}
            </div>
          </div>
          <span className="built-edge mono-label" aria-hidden="true">
            Unexposed film · {route.path}
          </span>
        </div>
      </div>
    </main>
  );
}
