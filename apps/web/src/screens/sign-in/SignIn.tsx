import { useGuide } from "../../shell/app-state";
import { useScreenHeading } from "../../shell/hooks";

// Stub until the sign-in task: the default state's heading and Guide_Note.
export function SignIn() {
  const heading = useScreenHeading();
  useGuide("Name, repo, lockfile. In that order.");
  return (
    <main id="main" tabIndex={-1}>
      <h1 tabIndex={-1} ref={heading}>
        Sign in to scan a repo.
      </h1>
    </main>
  );
}
