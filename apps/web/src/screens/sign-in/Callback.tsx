import { useGuide } from "../../shell/app-state";
import { useScreenHeading } from "../../shell/hooks";

// Stub until the sign-in task, which adds the wristband and the move on.
export function Callback() {
  const heading = useScreenHeading();
  useGuide("Printing your wristband.", "loading");
  return (
    <main id="main" tabIndex={-1}>
      <h1 tabIndex={-1} ref={heading}>
        Signing you in.
      </h1>
    </main>
  );
}
