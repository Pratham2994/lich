import { useApp } from "../../shell/app-state";

// A read-only box with a Copy button. The pre takes focus so a keyboard can
// scroll it; the button copies the whole text.
export function CopyBox({ text, label }: { text: string; label: string }) {
  const { toast } = useApp();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ text: "Copied." });
    } catch {
      toast({ text: "That did not work. Nothing changed. Try again." });
    }
  };
  return (
    <div className="rv-copybox">
      <pre tabIndex={0} aria-label={label}>
        {text}
      </pre>
      <button type="button" className="rv-copybox-btn" onClick={() => void copy()} aria-label={`Copy: ${label}`}>
        Copy
      </button>
    </div>
  );
}
