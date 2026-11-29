import type { DiffFile } from "../../lib/view";

const LINE_CLASS = { "-": "rv-dl-del", "+": "rv-dl-add", " ": "rv-dl-ctx" } as const;
const LINE_WORD = { "-": "removed: ", "+": "added: ", " ": "" } as const;

// The diff between the old package and the revival. The mark in front of each
// line is drawn; screen readers get the words instead.
export function Diff({ files }: { files: readonly DiffFile[] }) {
  return (
    <div className="rv-diff">
      {files.map((file) => (
        <div className="rv-diff-file" key={file.path}>
          <p className="rv-diff-path">
            <code>{file.path}</code>
            {file.note !== undefined && <span>{file.note}</span>}
          </p>
          <pre tabIndex={0} aria-label={`Changes to ${file.path}`}>
            {file.lines.map(([mark, text], i) => (
              <span key={i} className={`rv-dl ${LINE_CLASS[mark]}`}>
                <i aria-hidden="true">{mark}</i>
                <span className="sr-only">{LINE_WORD[mark]}</span>
                {text || " "}
                {"\n"}
              </span>
            ))}
          </pre>
        </div>
      ))}
    </div>
  );
}
