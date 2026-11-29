import { useApp } from "../../shell/app-state";

// A command in a dark box with a Copy button. The wording of the two Toasts
// is X's.
const COPIED = "Copied.";
const COPY_FAILED = "That did not work. Nothing changed. Try again.";

export function CopyBox({ text, label }: { text: string; label: string }) {
  const { toast } = useApp();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ text: COPIED });
    } catch {
      toast({ text: COPY_FAILED });
    }
  };
  return (
    <div className="hw-copybox">
      <pre tabIndex={0} aria-label={label}>
        {text}
      </pre>
      <button type="button" className="hw-copybox-btn" onClick={() => void copy()} aria-label={`Copy: ${label}`}>
        Copy
      </button>
    </div>
  );
}
