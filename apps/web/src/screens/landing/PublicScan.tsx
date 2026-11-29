import { useId, useState, type FormEvent } from "react";
import { navigate } from "../../router";

// Same rule as the scan-public handler: https://github.com/<owner>/<repo>,
// with an optional .git and trailing slash.
const URL_RULE = /^https:\/\/github\.com\/([^/?#\s]+)\/([^/?#\s]+?)(?:\.git)?\/?$/;

const BAD_URL = "Use an address like https://github.com/owner/repo.";

/** One field and one button: scan any public repo without signing in. */
export function PublicScan() {
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const noteId = useId();

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const m = URL_RULE.exec(text.trim());
    if (!m) {
      setBad(true);
      return;
    }
    setBad(false);
    navigate(`/repo/${encodeURIComponent(m[1]!)}/${encodeURIComponent(m[2]!)}/scanning`);
  };

  return (
    <form className="public-scan" onSubmit={onSubmit} noValidate>
      <div className="field public-scan-field">
        <input
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-label="Public GitHub repo address"
          aria-invalid={bad}
          aria-describedby={bad ? noteId : undefined}
          placeholder="https://github.com/owner/repo"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (bad) setBad(false);
          }}
        />
      </div>
      <button className="btn btn-ghost" type="submit">
        Scan a public repo
      </button>
      <p className="public-scan-note" id={noteId} role="status">
        {bad ? BAD_URL : ""}
      </p>
    </form>
  );
}
