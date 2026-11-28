import { useGuide } from "../../shell/app-state";
import { useScreenHeading } from "../../shell/hooks";

// Stub until the repos task: the default state's heading and Guide_Note.
export function Repos() {
  const heading = useScreenHeading();
  useGuide("Four patients. One needs surgery.");
  return (
    <main id="main" tabIndex={-1}>
      <h1 tabIndex={-1} ref={heading}>
        Film cabinet.
      </h1>
    </main>
  );
}
