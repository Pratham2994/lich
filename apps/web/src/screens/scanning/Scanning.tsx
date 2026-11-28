import { findRepo } from "../../lib/api";
import { useGuide } from "../../shell/app-state";
import { useScreenHeading } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";

// Stub until the scanning task: the repo name as the heading and the
// Guide_Note of the path's default state. A repo whose last scan failed opens
// on its no-lockfile failure, as in X.
export function Scanning({ route }: ScreenProps) {
  const heading = useScreenHeading();
  const owner = route.params.owner ?? "";
  const name = route.params.name ?? "";
  const failed = findRepo(owner, name)?.failed === "no-lockfile";
  useGuide(
    failed ? "Blank film. Add a lockfile, then scan again." : "Breathe in. Hold it.",
    failed ? "error" : "loading",
  );
  return (
    <main id="main" tabIndex={-1}>
      <h1 tabIndex={-1} ref={heading}>
        {owner}/{name}
      </h1>
    </main>
  );
}
