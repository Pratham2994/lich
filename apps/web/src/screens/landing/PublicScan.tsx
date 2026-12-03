import { useId, useState, type FormEvent } from "react";
import { navigate } from "../../router";
import { evictScan } from "../../lib/api";

// Every common way to write a repo: owner/repo, github.com/owner/repo, a full https or git
// address, and a link into the repo (/tree/main/lib, #readme). The scan-public handler takes
// the clean https form this builds.
const NAME = "[A-Za-z0-9_.-]+";
const ADDRESS = new RegExp(
  `^(?:(?:https?://)?(?:www\\.)?github\\.com[/:]|git@github\\.com:)?(${NAME})/(${NAME}?)(?:\\.git)?(?:[/?#].*)?$`,
);

const BAD_URL = "Use a public GitHub repo, such as github.com/owner/repo.";
const EMPTY = "Paste a public GitHub repo first, such as github.com/owner/repo.";

export function parseRepo(text: string): { owner: string; name: string } | null {
  const m = ADDRESS.exec(text.trim());
  if (!m || !m[1] || !m[2]) return null;
  return { owner: m[1], name: m[2] };
}

/** One field and one button: scan any public repo without signing in. */
export function PublicScan() {
  const [text, setText] = useState("");
  const [bad, setBad] = useState<string | null>(null);
  const noteId = useId();

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (text.trim() === "") {
      setBad(EMPTY);
      return;
    }
    const repo = parseRepo(text);
    if (!repo) {
      setBad(BAD_URL);
      return;
    }
    setBad(null);
    // A repo typed in is a request to scan it now, not to reopen a saved result.
    evictScan(repo.owner, repo.name);
    navigate(`/repo/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/scanning`);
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
          aria-invalid={bad !== null}
          aria-describedby={bad ? noteId : undefined}
          placeholder="github.com/owner/repo"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (bad) setBad(null);
          }}
        />
      </div>
      <button className="btn btn-primary" type="submit">
        Scan a public repo
      </button>
      <p className="public-scan-note" id={noteId} role="status">
        {bad ?? ""}
      </p>
    </form>
  );
}
