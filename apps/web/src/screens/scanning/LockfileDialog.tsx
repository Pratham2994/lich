import { Dialog } from "../../shell/Dialog";

// How to add the lockfile a blank film was missing, on a radiology note.

type Props = {
  open: boolean;
  onClose: () => void;
  /** The scan to run once the lockfile is pushed. */
  scanHref: string;
};

export function LockfileDialog({ open, onClose, scanHref }: Props) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelId="how-lock"
      formRef="Lich radiology · Note 4"
      title="Add a package-lock.json"
      actions={
        <>
          <a className="btn btn-primary" href={scanHref} onClick={onClose}>
            I added it. Scan again
          </a>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <p>Lich reads the exact versions in package-lock.json. Without it there is nothing to X-ray.</p>
      <ol>
        <li>
          In the repo folder, run:
          <pre>npm install --package-lock-only</pre>
        </li>
        <li>
          Commit <code>package-lock.json</code> and push it to the default branch.
        </li>
        <li>Scan the repo again.</li>
      </ol>
      <p>This changes no installed packages. It only writes the lockfile.</p>
      <p>
        Using yarn or pnpm? Lich reads only package-lock.json. The same command writes one from package.json, and its versions can
        differ a little from your yarn.lock or pnpm-lock.yaml.
      </p>
    </Dialog>
  );
}
