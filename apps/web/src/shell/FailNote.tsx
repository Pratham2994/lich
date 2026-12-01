import { useEffect, useRef } from "react";
import type { PullFailure } from "./use-pull";
import { signInBack } from "./use-pull";

/**
 * A failed action, said beside the button that started it: what went wrong, in the
 * same red as an error tape, with the way on. The button itself reads "Try again";
 * when GitHub no longer knows the visitor, the way on is to sign in again.
 */
export function FailNote({ failure }: { failure: PullFailure }) {
  const ref = useRef<HTMLParagraphElement>(null);
  // In a long popup on a phone the note can land below the fold, so it is brought into view.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [failure]);
  return (
    <p className="fail-note" role="alert" ref={ref}>
      <span>{failure.text}</span>
      {failure.signIn && (
        <a className="btn btn-ghost btn-small" href={signInBack()}>
          Sign in again
        </a>
      )}
    </p>
  );
}
