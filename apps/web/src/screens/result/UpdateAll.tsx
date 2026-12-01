import type { DeadView } from "../../lib/view";
import { signInHref } from "../../router";
import { useApp } from "../../shell/app-state";
import { FailNote } from "../../shell/FailNote";
import { useRevivePull } from "../../shell/use-pull";
import { ExtIcon } from "../../ui/icons";

// An Update stays in the same major version, so it is unlikely to break the code and can share
// one pull request. An upgrade to a new major, a parent's update or an override can change how
// the code behaves, so each keeps its own pull request.
const ON_ITS_OWN: ReadonlySet<DeadView["step"]> = new Set(["upgrade", "update-parent", "override"]);
const NAMES_SHOWN = 6;

/** The findings "Update all in one pull request" can take: real ones with an npm command. */
export function updatesOf(list: readonly DeadView[]): DeadView[] {
  return list.filter(
    (d) =>
      !d.sample &&
      d.step === "update" &&
      d.command !== null &&
      d.command.startsWith("npm "),
  );
}

function names(list: readonly DeadView[]): string {
  const shown = list.slice(0, NAMES_SHOWN).map((d) => d.id);
  const more = list.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
}

/**
 * One pull request for every same-major update on the result, so the user reviews and merges
 * once instead of once per package. Signed out, it says what signing in gets them.
 */
export function UpdateAll({ owner, name, list, all }: { owner: string; name: string; list: DeadView[]; all: readonly DeadView[] }) {
  const { session } = useApp();
  const slug = `${owner}/${name}`;
  const { pull, sending, failure, open } = useRevivePull(owner, name, "all-updates", {
    updates: list.map((d) => ({ package: d.id, command: d.command ?? "" })),
  });
  const separate = all.filter((d) => ON_ITS_OWN.has(d.step)).length;

  return (
    <section className="plan update-all" aria-labelledby="ua-h">
      <h2 id="ua-h" className="mono-label">
        One pull request
      </h2>
      <p className="ua-line">
        <b>{list.length} findings</b> are fixed by an update in the same major version: {names(list)}.
      </p>
      {pull ? (
        <>
          <p className="ua-line" role="status">
            {pull.created ? `Pull request #${pull.number} is open in ${slug}.` : `Pull request #${pull.number} was already open in ${slug}.`} Its
            lich-fix check makes the updates and runs your tests.
          </p>
          <div className="ua-actions">
            <a className="btn btn-primary btn-small" href={pull.url} target="_blank" rel="noreferrer">
              Open on GitHub
              <ExtIcon />
            </a>
            <a className="btn btn-ghost btn-small" href={`${pull.url}/checks`} target="_blank" rel="noreferrer">
              Watch the check
              <ExtIcon />
            </a>
          </div>
        </>
      ) : session.signedIn ? (
        <>
          <p className="ua-line">
            Lich opens one pull request with all of them. Your GitHub Actions run the updates and your tests once, so you
            review and merge once.
          </p>
          <div className="ua-actions">
            <button type="button" className="btn btn-primary btn-small" onClick={open} disabled={sending} aria-busy={sending}>
              {sending ? "Opening the pull request" : failure && !failure.signIn ? "Try again" : `Update all ${list.length} in one pull request`}
            </button>
          </div>
          {failure && <FailNote failure={failure} />}
        </>
      ) : (
        <>
          <p className="ua-line">
            Is {slug} yours? Sign in with GitHub and Lich opens one pull request with all of them. Your tests run once, and
            you merge once.
          </p>
          <div className="ua-actions">
            <a className="btn btn-primary btn-small" href={signInHref()}>
              Sign in to open it
            </a>
          </div>
        </>
      )}
      {separate > 0 && (
        <p className="ua-note">
          {separate === 1 ? "One other fix is" : `${separate} other fixes are`} a new major version, a parent update or an override.
          These can break your code, so each keeps its own pull request.
        </p>
      )}
    </section>
  );
}
