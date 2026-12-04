import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ms } from "../../motion/tokens";
import { fixName } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import { repoPath, signInHref } from "../../router";
import type { CallSite, DeadView, DiffFile, FixKindView, FixRequest, FixSheet, PackageSheet, PlanSheet, RedirectSheet } from "../../lib/view";
import { useApp } from "../../shell/app-state";
import { Dialog } from "../../shell/Dialog";
import { FailNote } from "../../shell/FailNote";
import { useRevivePull } from "../../shell/use-pull";
import { PencilCircle } from "../../ui/Pencil";
import { CREDIT_LINE, REVIVAL_CHECK_LINE, REVIVAL_PULL_LINE, WAYS, liveHref, noRevivalLine, openedLine } from "../revive/order";
import "./package.css";

export const KIND_LABEL: Record<FixKindView, string> = { remove: "Remove", replace: "Replace", revive: "Revive" };

const KINDS: readonly FixKindView[] = ["remove", "replace", "revive"];
const SITES_SHOWN = 4;
const TAG_SITES_SHOWN = 2;
// A package with many advisories lists a few on the tag; the rest open on request.
const TAG_ADVISORIES_SHOWN = 3;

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

// The tag holds what only the tag has: how the package gets into the repo,
// the exact versions locked, the advisories and the last release. The pulse
// and the cause are on the clipboard, so the tag does not repeat them.
export function ToeTag({
  f,
  body,
  released,
  swap,
  tagRef,
}: {
  f: DeadView;
  body: PackageSheet;
  released: number | null;
  /** Written on the tag once Replace is picked: the package to swap in, or "" when none is named. */
  swap: string | null;
  tagRef: RefObject<HTMLDivElement | null>;
}) {
  const [all, setAll] = useState(false);
  const sites = all ? body.sites : body.sites.slice(0, TAG_SITES_SHOWN);
  const more = body.sites.length - sites.length;
  const [allHoles, setAllHoles] = useState(false);
  const holes = allHoles ? f.advisories : f.advisories.slice(0, TAG_ADVISORIES_SHOWN);
  // The chain runs from a direct dependency down to this package.
  const chain = f.path.length > 1 ? f.path : [];
  return (
    <div className="tag-wrap" ref={tagRef}>
      <figure className="tag" aria-labelledby="tag-name">
        <span className="tag-hole" aria-hidden="true" />
        <p className="tag-head">
          <span>Lich morgue</span>
          <span>Drawer {String(body.drawer).padStart(2, "0")}</span>
        </p>
        <h2 className="tag-name" id="tag-name">
          {f.id}
        </h2>
        {swap !== null && (
          <p className="tag-swap" role="note">
            {swap ? `Swap for ${swap}` : "No swap named"}
          </p>
        )}
        <dl className="tag-rows">
          <div>
            <dt>{chain.length > 0 ? "Pulled in by" : "In this repo"}</dt>
            <dd>
              {chain.length > 0 ? (
                <ol className="tag-chain" aria-label={`Chain from ${chain[0] ?? ""} to ${f.id}`}>
                  {chain.map((name, i) => (
                    <li key={`${i}|${name}`}>
                      {i > 0 && (
                        <span className="tag-chain-arrow" aria-hidden="true">
                          {ARROW}
                        </span>
                      )}
                      <code>{name}</code>
                    </li>
                  ))}
                </ol>
              ) : (
                body.found
              )}
            </dd>
          </div>
          <div>
            <dt>Locked</dt>
            <dd>
              <code>{f.versions.length > 0 ? f.versions.join(", ") : f.version}</code>
              {f.dev ? ", development only" : ""}
            </dd>
          </div>
          {f.advisories.length > 0 && (
            <div className="tag-row-wide">
              <dt>{f.advisories.length === 1 ? "Advisory" : "Advisories"}</dt>
              <dd className="tag-advisories">
                {holes.map((a, i) => (
                  <span key={a.id}>
                    {i > 0 && ", "}
                    <a href={a.url} target="_blank" rel="noreferrer">
                      {a.id}
                    </a>
                  </span>
                ))}
                {f.advisories.length > TAG_ADVISORIES_SHOWN && (
                  <button type="button" className="tag-more" onClick={() => setAllHoles((a) => !a)} aria-expanded={allHoles}>
                    {allHoles ? "Show fewer" : `Show ${f.advisories.length - holes.length} more`}
                  </button>
                )}
              </dd>
            </div>
          )}
          {body.died !== null && (
            <div>
              <dt>Last release</dt>
              <dd>{body.died}</dd>
            </div>
          )}
          {body.sites.length > 0 && (
            <div className="tag-row-wide">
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

/** The package to swap in for a Replace, when the scan names one, or "". */
export function swapTarget(f: DeadView): string {
  return f.target ?? f.replacements.find((r) => !r.startsWith("snippet::")) ?? "";
}

// ---------- what each fix costs ----------

type Fact = { key: string; strong?: string; text: string };

const ARROW = "→";
const MAJOR = /^[\^~>=v ]*(\d+)\./;

function majorOf(version: string): number | null {
  const m = MAJOR.exec(version);
  return m?.[1] !== undefined ? Number(m[1]) : null;
}

// A package.json line in a diff: "name": "^2.1.0",
const DEP_LINE = /^\s*"([^"]+)":\s*"([^"]+)"/;

/** Every dependency whose major version a plan's package.json change moves: "table-print 2 → 3". */
function majorJumps(files: readonly DiffFile[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    if (!file.path.endsWith("package.json")) continue;
    const before = new Map<string, string>();
    for (const [k, t] of file.lines) {
      const m = DEP_LINE.exec(t);
      if (m?.[1] === undefined || m[2] === undefined) continue;
      if (k === "-") before.set(m[1], m[2]);
      if (k !== "+") continue;
      const was = before.get(m[1]);
      const from = was === undefined ? null : majorOf(was);
      const to = majorOf(m[2]);
      if (from !== null && to !== null && from !== to) out.push(`${m[1]} ${from} ${ARROW} ${to}`);
    }
  }
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** The major move the advised command makes to this package itself, when the command names its version. */
function commandJump(f: DeadView): Fact | null {
  if (f.command === null) return null;
  const name = escapeRe(f.id);
  const m = new RegExp(`(?:^|\\s)${name}@([\\^~]?\\d+\\.[^\\s"]*)|"${name}"\\s*:\\s*"([^"]+)"`).exec(f.command);
  const next = m?.[1] ?? m?.[2];
  const from = majorOf(f.version);
  const to = next === undefined ? null : majorOf(next);
  if (from === null || to === null) return null;
  return from === to
    ? { key: "major", text: "No major version jump" }
    : { key: "major", strong: `${from} ${ARROW} ${to}`, text: "major version" };
}

/**
 * What one fix costs, from the data this page already has: the files the plan touches, the call
 * sites to change, a major version jump and the proof the fix comes with. A fact with no data
 * behind it is left out; a real scan does not count call sites.
 */
export function fixCost(f: DeadView, body: PackageSheet, kind: FixKindView): Fact[] {
  const sheet = body.sheets[kind];
  const facts: Fact[] = [];
  if (sheet.kind === "plan") {
    const files = new Set<string>();
    for (const file of sheet.fullDiff ?? sheet.change) files.add(file.path);
    for (const c of sheet.contains ?? []) files.add(c.label);
    for (const site of sheet.sites?.list ?? []) files.add(site.file);
    if (files.size > 0) facts.push({ key: "files", strong: String(files.size), text: files.size === 1 ? "file" : "files" });
  }
  if (kind === "revive") {
    // A revival goes in as an npm override, so the code keeps its imports and calls.
    facts.push({ key: "calls", text: "Code unchanged" });
  } else {
    const n = (sheet.kind !== "choose" ? sheet.sites?.list.length : undefined) ?? f.callSites;
    if (n !== null) facts.push({ key: "calls", strong: String(n), text: n === 1 ? "call site to change" : "call sites to change" });
  }
  const jumps = sheet.kind === "plan" ? majorJumps(sheet.change) : [];
  if (jumps.length > 0) {
    facts.push({ key: "major", strong: jumps.join(", "), text: "major" });
  } else if (kind === f.advised) {
    const jump = commandJump(f);
    if (jump) facts.push(jump);
  }
  if (kind === "revive") {
    facts.push(
      f.revival
        ? { key: "proof", text: `Proof: recorded calls replayed, ${formatNumber(f.revival.projects)} projects pass` }
        : { key: "proof", text: "Proof: Kiro replays your recorded calls" },
    );
  } else {
    facts.push({ key: "proof", text: "Proof: your tests" });
  }
  return facts;
}

// ---------- fix rows on the clipboard ----------

/**
 * The three treatments as one radio group: the row is the control, and the advised fix starts
 * ticked in pencil. The one button at the foot of the clipboard acts on the choice.
 */
export function FixRows({
  f,
  body,
  choice,
  onChoose,
  opened,
  openedPr,
  onOpenedPr,
}: {
  f: DeadView;
  body: PackageSheet;
  choice: FixKindView | null;
  onChoose: (k: FixKindView) => void;
  opened: FixKindView | null;
  openedPr?: number;
  onOpenedPr?: () => void;
}) {
  const group = `fix-${f.id}`;
  return (
    <div className="fx-list" role="radiogroup" aria-label={`Treatment for ${f.id}`}>
      {KINDS.map((k, i) => {
        const adv = k === f.advised;
        const on = choice === k;
        const about = `${group}-${k}-about`;
        return (
          <div key={k} className={`fx ${adv ? "is-advised" : ""} ${on ? "is-on" : ""}`}>
            {/* The input covers the whole row, so a click anywhere on it picks the fix. The ring is
                drawn round, not square: one choice of three, not a list to tick. */}
            <input
              className="fx-input"
              type="radio"
              name={group}
              value={k}
              checked={on}
              onChange={() => onChoose(k)}
              aria-label={fixName(f.fixes[k].label, f.id)}
              aria-describedby={about}
            />
            <span className="fx-box" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path
                  className="fx-box-edge"
                  d="M12 3.6 C17 3.4 20.6 7 20.4 12.2 C20.2 17 16.6 20.5 11.8 20.4 C7 20.3 3.5 16.8 3.7 11.9 C3.9 7.2 7.4 3.8 12.4 3.9"
                />
                <path className="fx-box-tick" pathLength={1} d="M7 12.5 l3.6 4 l7.4 -10.5" />
              </svg>
            </span>
            <div className="fx-text">
              <h3 className="fx-name">
                {f.fixes[k].label}
                {adv && (
                  <span className="fx-rec">
                    recommended
                    <PencilCircle rx={46} ry={15} seed={13 + i} stroke={2.4} />
                  </span>
                )}
              </h3>
              <div id={about}>
                {f.fixes[k].detail && <p className="fx-line">{f.fixes[k].detail}</p>}
                <ul className="fx-cost">
                  {fixCost(f, body, k).map((c) => (
                    <li key={c.key}>
                      {c.strong !== undefined && <b>{c.strong}</b>} {c.text}
                    </li>
                  ))}
                </ul>
              </div>
              {opened === k && <p className="fx-opened">Pull request open</p>}
            </div>
            {opened === k && (
              <button
                type="button"
                className="btn btn-small btn-ghost fx-pr"
                onClick={onOpenedPr}
                aria-label={`Open pull request #${openedPr ?? 0} on GitHub`}
              >
                PR #{openedPr}
              </button>
            )}
          </div>
        );
      })}
    </div>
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
  if (fix === undefined) return REVIVAL_PULL_LINE;
  if (fix.kind === "update") return "GitHub Actions applies the update and runs your test script if the repo has one.";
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
    ref = `How to fix ${f.id} · Coroner's order · ${drawer} · ${readOnly ? (kind === "revive" ? "branch" : "patch") : `pull request #${p.pr.number}`}`;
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
    ref = `How to fix ${f.id} · Coroner's order · ${drawer}${r.instead ? " · not recommended" : ""}`;
    content = (
      <>
        {pull && canOpenPull ? (
          <p className="ord-line" role="status">
            {openedLine(pull, repo)}{" "}
            {fix === undefined
              ? REVIVAL_CHECK_LINE
              : fix.kind === "update"
                ? "Its lich-fix check applies the update and runs your test script if the repo has one."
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
        {r.copies && r.copies.length > 0 && (
          // The evidence a review needs: what each installed copy is, and which advisories reach it.
          <div className="ord-copies">
            <p className="ord-line">{copiesLine(r.copies)}</p>
            <ul>
              {r.copies.map((c) => (
                <li key={c.version}>
                  <code>
                    {f.id}@{c.version}
                  </code>
                  <span>
                    {` ${c.count === 1 ? "1 copy" : `${c.count} copies`}`}
                    {c.parents.length > 0 ? `, needed by ${c.parents.join(", ")}.` : ", in your package.json."}
                  </span>
                  {c.holes.length === 0 ? (
                    <span> no advisory covers this version</span>
                  ) : (
                    c.holes.map((h) => (
                      <span key={h.id}>
                        {" "}
                        <a href={h.url} target="_blank" rel="noreferrer">
                          {h.id}
                        </a>{" "}
                        ({h.severity}, {h.fixed === "none" ? "no fix yet" : `fixed in ${h.fixed}`})
                      </span>
                    ))
                  )}
                </li>
              ))}
            </ul>
            {r.next && <p className="ord-line">{r.next}</p>}
          </div>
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
        {/* The revival's lich.yml check is followed on Lich's live chart; a fix's lich-fix check on GitHub. */}
        {fix === undefined ? (
          <a className="btn btn-ghost" href={liveHref(`${repoPath(owner, name)}/${encodeURIComponent(f.id)}`, pull.number)}>
            Watch the check
          </a>
        ) : (
          <a className="btn btn-ghost" href={`${pull.url}/checks`} target="_blank" rel="noreferrer">
            Watch the check
          </a>
        )}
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
    ref = `How to fix ${f.id} · Coroner's order · ${drawer} · no revival yet`;
    content = (
      <>
        <p className="ord-line">{noRevivalLine(f.id)}</p>
        {f.advised !== "revive" && <p className="ord-warn-note">{f.fixes.revive.detail}</p>}
        <ul className="ord-choices">
          {WAYS.map((w) => (
            <li key={w.id}>
              <h3>{w.title}</h3>
              <p>{`${w.plan}. ${w.line}`}</p>
              <button
                type="button"
                className={`btn ${w.id === "laptop" ? "btn-primary" : "btn-ghost"} btn-small`}
                onClick={() => onChoose(w.id)}
              >
                {w.id === "laptop" ? "Use Kiro on my laptop" : "Use Kiro in my CI"}
              </button>
            </li>
          ))}
        </ul>
        <p className="ord-foot">{CREDIT_LINE}</p>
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

/** "2 installed versions in 5 copies, and the advisories that reach each:", versions and copies said apart. */
function copiesLine(copies: NonNullable<RedirectSheet["copies"]>): string {
  const n = copies.reduce((sum, c) => sum + c.count, 0);
  const versions = copies.length === 1 ? "1 installed version" : `${copies.length} installed versions`;
  return `${versions} in ${n === 1 ? "1 copy" : `${n} copies`}, and the advisories that reach each:`;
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
