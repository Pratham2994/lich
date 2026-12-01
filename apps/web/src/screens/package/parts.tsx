import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ms } from "../../motion/tokens";
import { fixName } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import { signInHref } from "../../router";
import type { CallSite, DeadView, DiffFile, FixKindView, FixRequest, FixSheet, PackageSheet, PlanSheet } from "../../lib/view";
import { useApp } from "../../shell/app-state";
import { Dialog } from "../../shell/Dialog";
import { PHONE, useMedia } from "../../shell/hooks";
import { FailNote } from "../../shell/FailNote";
import { useRevivePull } from "../../shell/use-pull";
import { PencilCircle } from "../../ui/Pencil";
import "./package.css";

export const KIND_LABEL: Record<FixKindView, string> = { remove: "Remove", replace: "Replace", revive: "Revive" };

const KINDS: readonly FixKindView[] = ["remove", "replace", "revive"];
const SITES_SHOWN = 4;
const TAG_SITES_SHOWN = 2;

// ---------- small actions ----------

/** Copies the text. It resolves true when the clipboard took it; a failure says so in a Toast. */
export function useCopy(): (text: string) => Promise<boolean> {
  const { toast } = useApp();
  const copy = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // No clipboard in this context (an insecure page, say), or the browser refused.
      toast({ text: "The browser did not copy it.", tone: "error", action: { label: "Try again", onClick: () => void copy(text) } });
      return false;
    }
  };
  return copy;
}

// How long the copy button says "Copied" before it reads "Copy" again.
const COPIED_MS = 1600;

// GitHub links for the synthetic repo go nowhere real, so they say so.
export function useSampleLink(): (what: string) => number {
  const { toast } = useApp();
  return (what: string) => toast({ text: `Sample repo. ${what} is not on GitHub.` });
}

export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/x-diff" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), ms("--dur-package-download-release"));
}

// The patch a read-only visitor downloads: the full diff when there is one.
function patchText(p: PlanSheet): string {
  const out: string[] = [];
  for (const f of p.fullDiff ?? p.change) {
    out.push(`diff --git a/${f.path} b/${f.path}`, `--- a/${f.path}`, `+++ b/${f.path}`, "@@ @@");
    for (const [k, t] of f.lines) out.push(k + t);
  }
  return out.join("\n") + "\n";
}

// ---------- the clipboard ----------

export function Board({ children, className = "", label }: { children: ReactNode; className?: string; label: string }) {
  return (
    <section className={`co ${className}`} aria-label={label}>
      <div className="co-hook" aria-hidden="true" />
      <div className="co-clip" aria-hidden="true">
        <i className="co-clip-plate" />
        <i className="co-clip-wire" />
        <i className="co-rivet" />
        <i className="co-rivet r2" />
      </div>
      <div className="co-paper on-paper">{children}</div>
    </section>
  );
}

export function CopyBox({ text, label }: { text: string; label: string }) {
  const copy = useCopy();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <div className="copybox">
      <pre tabIndex={0} aria-label={label}>
        {text}
      </pre>
      <button
        type="button"
        className={copied ? "copybox-btn is-copied" : "copybox-btn"}
        onClick={() => void copy(text).then(setCopied)}
        aria-label={`Copy: ${label}`}
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <span className="sr-only" role="status">
        {copied ? "Copied." : ""}
      </span>
    </div>
  );
}

// ---------- the toe tag ----------

export function ToeTag({
  f,
  body,
  released,
  tagRef,
}: {
  f: DeadView;
  body: PackageSheet;
  released: number | null;
  tagRef: RefObject<HTMLDivElement | null>;
}) {
  const [all, setAll] = useState(false);
  const sites = all ? body.sites : body.sites.slice(0, TAG_SITES_SHOWN);
  const more = body.sites.length - sites.length;
  return (
    <div className="tag-wrap" ref={tagRef}>
      <figure className="tag" aria-labelledby="tag-name">
        <span className="tag-hole" aria-hidden="true" />
        <p className="tag-head">
          <span>Lich morgue</span>
          <span>Drawer {String(body.drawer).padStart(2, "0")}</span>
        </p>
        <div className="tag-top">
          <h2 className="tag-name" id="tag-name">
            {f.id} <span className="tag-ver">{f.version}</span>
          </h2>
          <p className="tag-pulse" aria-label={`Pulse ${f.pulse} out of 100`}>
            <span aria-hidden="true">Pulse</span>
            <b aria-hidden="true">{f.pulse}</b>
          </p>
        </div>
        <dl className="tag-rows">
          <div>
            <dt>Cause of death</dt>
            <dd className="tag-cause">{body.cause}</dd>
          </div>
          {body.died !== null && (
            <div>
              <dt>Time of death</dt>
              <dd>Last release {body.died}</dd>
            </div>
          )}
          <div>
            <dt>In this repo</dt>
            <dd>{body.found}</dd>
          </div>
          {f.breakdown.length > 0 && (
            <div>
              {/* Pulse is health: it starts at 100 and each line below takes points off. */}
              <dt>Why the Pulse is {f.pulse} (100 is healthy)</dt>
              <dd>
                <ul className="tag-why">
                  {f.breakdown.map((l) => (
                    <li key={`${l.points}|${l.label}`}>
                      {l.points > 0 && <b>−{l.points}</b>}{" "}
                      {l.source ? (
                        <a href={l.source} target="_blank" rel="noreferrer">
                          {l.label}
                        </a>
                      ) : (
                        l.label
                      )}
                      {/* The other advisories in a grouped line, each its own link. */}
                      {l.more.map((src, i) => (
                        <span key={src}>
                          {" · "}
                          <a href={src} target="_blank" rel="noreferrer" aria-label={`Advisory ${i + 2} of ${l.count}`}>
                            {i + 2}
                          </a>
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
          {f.forecast !== null && (
            <div>
              <dt>Forecast</dt>
              <dd>{f.forecast}</dd>
            </div>
          )}
          {body.sites.length > 0 && (
          <div>
            <dt>
              Called from {body.sites.length} {body.sites.length === 1 ? "place" : "places"}
            </dt>
            <dd>
              <ul className="tag-sites">
                {sites.map((s) => {
                  const parts = s.file.split("/");
                  return (
                    <li key={s.file + s.line}>
                      {/* breaks only after a slash, never inside a name or at the colon */}
                      <code>
                        {parts.map((part, j) =>
                          j < parts.length - 1 ? (
                            <Fragment key={j}>
                              <span>{part}/</span>
                              <wbr />
                            </Fragment>
                          ) : (
                            <span key={j}>
                              {part}:{s.line}
                            </span>
                          ),
                        )}
                      </code>
                    </li>
                  );
                })}
              </ul>
              {body.sites.length > TAG_SITES_SHOWN && (
                <button type="button" className="tag-more" onClick={() => setAll((a) => !a)} aria-expanded={all}>
                  {all ? "Show fewer" : `Show ${more} more`}
                </button>
              )}
            </dd>
          </div>
          )}
        </dl>
        {released !== null && (
          <p className="tag-released" role="note">
            Released
            <span>to pull request #{released}</span>
          </p>
        )}
      </figure>
    </div>
  );
}

// ---------- fix rows on the clipboard ----------

export function FixRows({
  f,
  onPick,
  opened,
  openedPr,
  onOpenedPr,
  picked = null,
}: {
  f: DeadView;
  onPick: (k: FixKindView) => void;
  opened: FixKindView | null;
  openedPr?: number;
  onOpenedPr?: () => void;
  /** The fix picked on the result screen: its button is circled and primary. */
  picked?: FixKindView | null;
}) {
  // The buttons are wider on a phone, so the ring is too.
  const wide = useMedia(PHONE);
  const choose = onPick;
  return (
    <ol className="fx-list">
      {KINDS.map((k, i) => {
        const adv = k === f.advised;
        const primary = picked ? k === picked : adv;
        const cls = `btn btn-small ${primary ? "btn-primary" : "btn-ghost"}`;
        return (
          // The tick box and the name pick the fix too, so nothing on the row
          // looks clickable without being it (the button stays the keyboard way).
          <li
            key={k}
            className={`fx ${adv ? "is-advised" : ""} ${opened === k ? "" : "is-pickable"} ${picked === k ? "is-picked" : ""}`}
            onClick={(e) => {
              const inner = e.target instanceof Element ? e.target.closest("button, a") : null;
              if (opened !== k && !inner) choose(k);
            }}
          >
            <span className="fx-box" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <rect x="2" y="2" width="20" height="20" rx="1.5" />
              </svg>
              {adv && (
                <svg className="fx-tick" viewBox="0 0 40 34">
                  <path d="M4 18 C 8 21, 11 25, 14 30 C 20 18, 28 9, 38 2" pathLength={1} />
                </svg>
              )}
            </span>
            <div className="fx-text">
              <h3 className="fx-name">
                {f.fixes[k].label}
                {adv && (
                  <span className="fx-rec">
                    recommended
                    <PencilCircle rx={52} ry={15} seed={13 + i} stroke={2.4} />
                  </span>
                )}
              </h3>
              {f.fixes[k].detail && <p className="fx-line">{f.fixes[k].detail}</p>}
              {opened === k && <p className="fx-opened">Pull request open</p>}
            </div>
            {opened === k ? (
              <button
                type="button"
                className="btn btn-small btn-ghost"
                onClick={onOpenedPr}
                aria-label={`Open pull request #${openedPr ?? 0} on GitHub`}
              >
                PR #{openedPr}
              </button>
            ) : (
              <span className="fx-act">
                <button type="button" className={cls} onClick={() => onPick(k)} aria-label={fixName(f.fixes[k].label, f.id)}>
                  {f.fixes[k].label}
                </button>
                {picked === k && <PencilCircle rx={wide ? 82 : 56} ry={wide ? 30 : 26} seed={21} stroke={2.6} />}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ---------- the fix popups ----------

export function Diff({ files }: { files: DiffFile[] }) {
  return (
    <div className="diff">
      {files.map((file) => (
        <div className="diff-file" key={file.path}>
          <p className="diff-path">
            <code>{file.path}</code>
            {file.note && <span>{file.note}</span>}
          </p>
          <pre tabIndex={0} aria-label={`Changes to ${file.path}`}>
            {file.lines.map(([k, t], i) => (
              <span key={i} className={`dl dl-${k === "-" ? "del" : k === "+" ? "add" : "ctx"}`}>
                <i aria-hidden="true">{k}</i>
                <span className="sr-only">{k === "-" ? "removed: " : k === "+" ? "added: " : ""}</span>
                {t || " "}
                {"\n"}
              </span>
            ))}
          </pre>
        </div>
      ))}
    </div>
  );
}

function Sites({ label, list }: { label: string; list: CallSite[] }) {
  const [all, setAll] = useState(list.length <= SITES_SHOWN);
  const shown = all ? list : list.slice(0, SITES_SHOWN);
  return (
    <section className="ord-sec">
      <h3 className="ord-h">{label}</h3>
      <ul className="ord-sites">
        {shown.map((s) => (
          <li key={s.file + s.line}>
            <code className="os-where">
              {s.file}:{s.line}
            </code>
            <code className="os-code">{s.code}</code>
          </li>
        ))}
      </ul>
      {list.length > SITES_SHOWN && (
        <button type="button" className="link-btn ord-more" onClick={() => setAll((a) => !a)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${list.length}`}
        </button>
      )}
    </section>
  );
}

/** The same request the lich-fix workflow gives Kiro, for Kiro on the visitor's own laptop. */
function kiroAsk(pkg: string, fix: Exclude<FixRequest, { kind: "update" }>): string {
  if (fix.kind === "replace") {
    return `Replace the npm package ${pkg} with ${fix.target} in this project. Change every place the code imports or calls ${pkg} so it uses ${fix.target} and behaves the same, move the dependency in package.json, and run npm test until it passes. Change nothing else.`;
  }
  return fix.instead
    ? `Remove the npm package ${pkg} from this project and use ${fix.instead} instead. Change every place the code imports or calls ${pkg} so it behaves the same, remove the dependency from package.json, and run npm test until it passes. Change nothing else.`
    : `Remove the npm package ${pkg} from this project. Rewrite every place the code imports or calls it with plain code that behaves the same, remove the dependency from package.json, and run npm test until it passes. Change nothing else.`;
}

/** What opening the pull request does, in one sentence, before the visitor asks for it. */
function pullPromise(fix: FixRequest | undefined): string {
  if (fix === undefined) return "Lich can open the pull request for you: it adds the override, the lich.yml check and the proof, on a lich/ branch.";
  if (fix.kind === "update") return "Lich can open the pull request for you: your GitHub Actions run the update and your tests, and the change lands in the pull request. Nothing to set up.";
  return "Lich can open the pull request for you: Kiro rewrites the calls in your GitHub Actions, on your Kiro plan, and your tests run on the result.";
}

export function FixDialog({
  f,
  body,
  kind,
  sheet,
  repo,
  readOnly,
  onClose,
  onSwitch,
  onOpenPr,
  onChoose,
}: {
  f: DeadView;
  body: PackageSheet;
  kind: FixKindView | null;
  sheet: FixSheet | null;
  repo: string;
  readOnly: boolean;
  onClose: () => void;
  onSwitch: (k: FixKindView) => void;
  onOpenPr: (k: FixKindView, p: PlanSheet) => void;
  onChoose: (path: "laptop" | "ci") => void;
}) {
  const { toast, session } = useApp();
  const titleRef = useRef<HTMLSpanElement>(null);
  const [branch, setBranch] = useState(false);
  // Signed in on a real package, Lich opens the pull request itself: the revive with a revival, or
  // the update, replace or remove the sheet carries, which lich-fix.yml makes in the user's CI.
  const fix = sheet?.kind === "redirect" && kind !== "revive" ? sheet.fix : undefined;
  const live = !f.sample && session.signedIn;
  const canOpenPull = live && ((kind === "revive" && f.revival !== null) || fix !== undefined);
  // Signed out, the same fix could be a pull request Lich opens, so the popup says how to get that.
  const offerSignIn = !f.sample && !session.signedIn && fix !== undefined;
  const [owner = "", name = ""] = repo.split("/");
  const { pull, sending, failure, open: openPull } = useRevivePull(owner, name, f.id, fix ? { fix } : undefined);
  const prev = useRef(kind);

  // When one popup hands over to another, focus moves to the new title.
  useEffect(() => {
    if (kind && prev.current && prev.current !== kind) titleRef.current?.focus();
    prev.current = kind;
    setBranch(false);
  }, [kind]);

  const drawer = `Drawer ${String(body.drawer).padStart(2, "0")}`;
  let title: ReactNode = "";
  let ref = "";
  let content: ReactNode = null;
  let actions: ReactNode = null;

  if (kind && sheet?.kind === "plan") {
    const p = sheet;
    title = p.title;
    ref = `Coroner's order · ${drawer} · ${readOnly ? (kind === "revive" ? "branch" : "patch") : `pull request #${p.pr.number}`}`;
    content = (
      <>
        <p className="ord-line">{p.line}</p>
        {p.sites && <Sites label={p.sites.label} list={p.sites.list} />}
        {p.change.length > 0 && (
          <section className="ord-sec">
            <h3 className="ord-h">The change</h3>
            <Diff files={p.change} />
          </section>
        )}
        {p.contains && (
          <section className="ord-sec">
            <h3 className="ord-h">What the pull request contains</h3>
            <ol className="ord-contains">
              {p.contains.map((c) => (
                <li key={c.label}>
                  <code className="oc-file">{c.label}</code>
                  <p>{c.detail}</p>
                  {c.code && <pre className="oc-code">{c.code}</pre>}
                </li>
              ))}
            </ol>
            {p.fullDiff && (
              <details className="ord-full">
                <summary>Show the full diff</summary>
                <Diff files={p.fullDiff} />
              </details>
            )}
          </section>
        )}
        {p.differs && (
          <section className="ord-sec">
            <h3 className="ord-h">{p.differs.title}</h3>
            <ul className="ord-differs">
              {p.differs.items.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </section>
        )}
        {p.same && <p className="ord-same">{p.same}</p>}
        {readOnly && (
          <p className="ord-ro">
            Lich has read-only access to {repo}, so it cannot open the pull request.{" "}
            {kind === "revive" ? "Make the branch on your machine instead." : "Download the patch and apply it with git apply."}
          </p>
        )}
        {branch && (
          <section className="ord-sec">
            <h3 className="ord-h">Make the branch</h3>
            <p className="ord-step">In the repo folder, run this. It writes the same commit to a new branch, {p.pr.branch}.</p>
            <CopyBox text={`npx lich-cli revive ${f.id} --branch ${p.pr.branch}`} label="Command that makes the branch" />
          </section>
        )}
        <p className="ord-foot">
          Nothing in your repo changes until you press the button.
          {!readOnly && ` The pull request comes from the branch ${p.pr.branch}.`}
        </p>
      </>
    );
    actions = readOnly ? (
      kind === "revive" ? (
        <>
          <button type="button" className="btn btn-primary" onClick={() => setBranch(true)} disabled={branch}>
            Get the branch
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              download(p.patchName, patchText(p));
              toast({ text: `Saved ${p.patchName}.` });
            }}
          >
            Download the patch
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
        </>
      )
    ) : (
      <>
        <button type="button" className="btn btn-primary" onClick={() => onOpenPr(kind, p)}>
          Open the pull request
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
      </>
    );
  } else if (kind && sheet?.kind === "redirect") {
    const r = sheet;
    title = r.title;
    ref = `Coroner's order · ${drawer}${r.instead ? " · not recommended" : ""}`;
    content = (
      <>
        {pull && canOpenPull ? (
          <p className="ord-line" role="status">
            {pull.created ? `Pull request #${pull.number} is open in ${repo}.` : `Pull request #${pull.number} was already open in ${repo}.`}{" "}
            {fix === undefined
              ? "Its lich.yml check replays your tests\u2019 calls against the revival before you merge."
              : fix.kind === "update"
                ? "Its lich-fix check makes the change and runs your tests."
                : "Add the KIRO_API_KEY secret, then its lich-fix check lets Kiro rewrite the calls and runs your tests."}
          </p>
        ) : (
          <>
            <p className={r.command ? "ord-line" : "ord-line ord-warn"}>{r.line}</p>
            {canOpenPull ? (
              <p className="ord-line">{pullPromise(fix)}</p>
            ) : (
              r.command && <CopyBox text={r.command} label={`What to run for ${f.id}`} />
            )}
          </>
        )}
        {/* The manual steps are only for when Lich cannot open the pull request itself. */}
        {!(canOpenPull && fix !== undefined) && (
          <ul className="ord-why">
            {r.why.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        )}
        {fix !== undefined && fix.kind !== "update" && !pull && (
          <>
            <p className="ord-line">Or paste this into Kiro on your laptop (free plan):</p>
            <CopyBox text={kiroAsk(f.id, fix)} label={`Kiro prompt to ${fix.kind} ${f.id}`} />
          </>
        )}
        {r.sites && <Sites label={r.sites.label} list={r.sites.list} />}
        {offerSignIn && (
          <>
            <p className="ord-line ord-signin">
              <b>Your repo?</b> Sign in with GitHub and Lich opens this fix as a pull request. Your tests run on it in GitHub Actions
              before you merge.
            </p>
            <p className="ord-line">
              <b>Not yours?</b> Lich opens pull requests only in repos you own.{" "}
              <a className="text-link-ink" href={issueUrl(repo, f, r.line, r.command)} target="_blank" rel="noreferrer">
                Tell the maintainers in a GitHub issue
              </a>
              , with what Lich found and the fix.
            </p>
          </>
        )}
      </>
    );
    actions = pull && canOpenPull ? (
      <>
        <a className="btn btn-primary" href={pull.url} target="_blank" rel="noreferrer">
          Open on GitHub
        </a>
        <a className="btn btn-ghost" href={`${pull.url}/checks`} target="_blank" rel="noreferrer">
          Watch the check
        </a>
      </>
    ) : canOpenPull ? (
      <>
        <button type="button" className="btn btn-primary" onClick={openPull} disabled={sending} aria-busy={sending}>
          {sending ? "Opening the pull request" : failure && !failure.signIn ? "Try again" : "Open the pull request"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
      </>
    ) : (
      <>
        {r.instead && (
          <button type="button" className="btn btn-primary" onClick={() => r.instead && onSwitch(r.instead)}>
            {r.insteadLabel}
          </button>
        )}
        {offerSignIn && (
          <a className={r.instead ? "btn btn-ghost" : "btn btn-primary"} href={signInHref()}>
            Sign in to open it
          </a>
        )}
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Close
        </button>
      </>
    );
  } else if (kind && sheet?.kind === "choose") {
    title = `Revive ${f.id}`;
    ref = `Coroner's order · ${drawer} · no revival yet`;
    content = (
      <>
        <p className="ord-line">
          Nobody has revived {f.id} yet, so there is no fixed copy in the afterlife. Kiro writes one: it records the calls your tests make,
          writes the smallest fix and proves it. Pick where Kiro runs.
        </p>
        {f.advised !== "revive" && <p className="ord-warn-note">{f.fixes.revive.detail}</p>}
        <ul className="ord-choices">
          <li>
            <h3>Kiro on your laptop</h3>
            <p>Free Kiro plan. Install Kiro and the Lich Power, then type one prompt in your project.</p>
            <button type="button" className="btn btn-primary btn-small" onClick={() => onChoose("laptop")}>
              Use Kiro on my laptop
            </button>
          </li>
          <li>
            <h3>Kiro in your CI</h3>
            <p>Paid Kiro plan. Add one repo secret; a pull request adds lich-revive.yml and CI does the rest.</p>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => onChoose("ci")}>
              Use Kiro in my CI
            </button>
          </li>
        </ul>
        <p className="ord-foot">Lich never spends its own credits on your fix.</p>
      </>
    );
  }

  return (
    <Dialog
      open={!!kind && !!sheet}
      onClose={onClose}
      labelId="fix-title"
      variant="order"
      formRef={ref}
      title={
        <span ref={titleRef} tabIndex={-1}>
          {title}
        </span>
      }
      actions={actions}
    >
      {content}
      {failure && canOpenPull && !pull && <FailNote failure={failure} />}
    </Dialog>
  );
}

/** A new GitHub issue in someone else's repo, filled in with the finding and its fix. Only public facts go in it. */
function issueUrl(repo: string, f: DeadView, line: string, command: string | undefined): string {
  const body = [
    `A Lich scan of this repo found that ${f.id} ${f.version} needs a fix.`,
    "",
    line,
    ...(command ? ["", "The change:", "", "```", command, "```"] : []),
    "",
    `The scan: ${location.origin}/repo/${repo}/${encodeURIComponent(f.id)}`,
  ].join("\n");
  const q = new URLSearchParams({ title: `${f.id} ${f.version} needs a fix`, body });
  return `https://github.com/${repo}/issues/new?${q.toString()}`;
}

export function revivalLine(f: DeadView, revival: DeadView["revival"]): string {
  if (revival) return `${revival.name} ${revival.version}, protecting ${formatNumber(revival.projects)} projects`;
  return `Nobody has revived ${f.id} yet.`;
}
