import { useGuide } from "../../shell/app-state";
import { useScreenHeading } from "../../shell/hooks";

// Stub until the install task: the default state's heading and Guide_Note.
export function Install() {
  const heading = useScreenHeading();
  useGuide("Sign one. GitHub keeps the carbon copy.");
  return (
    <main id="main" tabIndex={-1}>
      <h1 tabIndex={-1} ref={heading}>
        What may Lich do?
      </h1>
    </main>
  );
}
