import { useGuide } from "../../shell/app-state";
import { useScreenHeading } from "../../shell/hooks";

// Stub until the Landing task: the heading and the Guide_Note, so the route,
// its title and the focus move work from the start. It takes no props yet;
// the registry still types it as a screen that is given { route }.
export function Landing() {
  const heading = useScreenHeading();
  useGuide("Hold still. This won’t hurt.");
  return (
    <main id="main" tabIndex={-1}>
      <h1 tabIndex={-1} ref={heading}>
        Dead packages get a second life, <em>with proof.</em>
      </h1>
    </main>
  );
}
