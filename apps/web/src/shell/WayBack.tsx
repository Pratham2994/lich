import { Arrow } from "../ui/icons";
import { classes } from "../ui/classes";

// The way back inside the page. X draws it at its final commit as a plain
// (ghost) button with a left arrow. Where X has no way back on a screen, the
// screen asks for "ghost": X's ghost button from that screen's action row,
// with no arrow, so it matches the buttons beside it.

type Props = {
  href: string;
  label: string;
  kind?: "arrow" | "ghost";
  /**
   * Set when the way back shares a .flow-nav row with the next button. On a
   * phone that row has room only for the word "Back", so the label is kept
   * for screen readers alone.
   */
  inRow?: boolean;
  className?: string;
};

export function WayBack({ href, label, kind = "arrow", inRow = false, className }: Props) {
  if (kind === "ghost") {
    return (
      <a className={classes("btn btn-ghost", className)} href={href} data-rd="RD2">
        {label}
      </a>
    );
  }
  return (
    <a className={classes("btn btn-ghost flow-back", className)} href={href} data-rd="RD2">
      <Arrow dir="left" />
      {inRow ? (
        <>
          <span className="fb-l">{label}</span>
          <span className="fb-s" aria-hidden="true">
            Back
          </span>
        </>
      ) : (
        label
      )}
    </a>
  );
}
