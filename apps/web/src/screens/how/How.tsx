import { useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent, type ReactNode } from "react";
import { howFacts } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { HowFacts } from "../../lib/view";
import { TOUR_PATH } from "../../router";
import { useApp, useGuide } from "../../shell/app-state";
import { useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { ExtIcon, GithubMark } from "../../ui/icons";
import { CopyBox } from "../package/parts";
import { CREDIT_LINE } from "../revive/order";
import { ArtBoard, ArtDrawer, ArtPlate, ArtWall, ArtXray } from "./Drawings";
import { TryFix, TryProof, TryScan, TryShare, TrySoul } from "./Try";
import { playArrival } from "./timeline";
import "./how.css";

const TEST_APP_URL = "https://github.com/Pratham2994/lich-test-patient";
const TEST_APP_SCAN = "/repo/Pratham2994/lich-test-patient/scanning";

// 3.15 How it works: one scroll down the lift shaft, a stop on each floor in
// the order the work happens. The lift panel's floor display follows the
// scroll. The first screen alone says what Lich is, who it is for and why.

type Stop = {
  floor: string;
  room: string;
  verb: string;
  id: string;
  lines: [string, string];
  facts: string[];
  /** False when the facts are rules, not numbers from the sample project. */
  sampleFacts?: false;
  href: string;
  link: string;
  art: ReactNode;
  /** One thing to do on this floor, so the step is shown and not only told. */
  play: ReactNode;
};

// The lift display shows a floor once this share of its stop is in view.
const FLOOR_SHOWN = 0.25;
const FLOOR_THRESHOLDS = [0, 0.25, 0.5, 0.75, 1];

function count(n: number, one: string, many: string): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

function buildStops(f: HowFacts): Stop[] {
  const calls = formatNumber(f.calls);
  return [
    {
      floor: "B1",
      room: "Radiology",
      verb: "Scan",
      id: "scan",
      lines: [
        "Lich reads your package-lock.json. A public repo needs no account; a private one needs the GitHub App.",
        "It checks every package for known security holes (OSV), deprecation on npm, an archived repo and years with no release. Each problem shows as a fracture on the X-ray.",
      ],
      facts: [
        `${formatNumber(f.packages)} packages read`,
        count(f.osvQueries, "OSV query", "OSV queries"),
        count(f.fractures, "fracture", "fractures"),
      ],
      href: "/repo/acme/linkboard",
      link: "See a sample scan",
      art: <ArtXray />,
      play: <TryScan />,
    },
    {
      floor: "B2",
      room: "Morgue",
      verb: "Pick a fix",
      id: "fix",
      lines: [
        "Each finding gets one recommended fix: update, upgrade, override, remove, replace or revive.",
        "Lich shows the exact command or change first. Nothing happens until you press the button.",
      ],
      facts: ["left-pad: Remove", "request: Replace", "url-regex: Revive"],
      href: "/repo/acme/linkboard/url-regex",
      link: "Open a sample drawer",
      art: <ArtDrawer />,
      play: <TryFix />,
    },
    {
      floor: "B3",
      room: "Séance table",
      verb: "Record the soul",
      id: "soul",
      lines: [
        "For a revival, Lich runs your own tests and records every call your code makes into the package: the input, the result and any error.",
        "That recording is the soul. It covers only what your tests call, and Lich warns you when your tests mock the package.",
      ],
      facts: [`${calls} calls`, `${formatNumber(f.tests)} tests`, `${formatNumber(f.inputs)} distinct inputs`],
      href: "/repo/acme/linkboard/url-regex/soul",
      link: "See a sample soul",
      art: <ArtBoard />,
      play: <TrySoul />,
    },
    {
      floor: "B4",
      room: "Darkroom",
      verb: "Prove it",
      id: "prove",
      lines: [
        "Kiro writes the smallest fix it can. Plain code, not a model, replays every recorded call against the fixed copy.",
        "Old and fixed copies must give the same answers, except for the bug. On url-regex 5.0.0 one crafted input runs for over 10 s; the fixed copy answers it in 2 ms.",
      ],
      facts: [
        `${calls} of ${calls} match`,
        `souls from ${formatNumber(f.proofProjects)} projects`,
        `${formatNumber(f.credits)} Kiro credits, on your plan`,
      ],
      href: "/repo/acme/linkboard/url-regex/proof",
      link: "See a sample proof",
      art: <ArtPlate caption={`${calls} of ${calls}`} />,
      play: <TryProof />,
    },
    {
      floor: "B5",
      room: "Film archive",
      verb: "Share it",
      id: "share",
      lines: [
        "The revival is published as @lich-afterlife/<name>, with its proof, and installed with one override line.",
        "Every project that installs it adds its own soul to the pile, so the next proof is stricter for everyone.",
      ],
      // Real rules, not sample numbers: the afterlife page shows the real count.
      sampleFacts: false,
      facts: [`alive once ${count(f.aliveAt, "project passes", "projects pass")} it`, "every soul replayed nightly"],
      href: "/afterlife",
      link: "See every revival",
      art: <ArtWall />,
      play: <TryShare />,
    },
  ];
}

export function How() {
  const reduced = useReducedMotion();
  const { setFloor, session } = useApp();
  // Signed in, the way on is the visitor's own repos; signed out, it is sign-in. Home does the same.
  const scanHref = session.signedIn ? "/repos" : "/sign-in";
  const scanLabel = session.signedIn ? "Your repos" : "Scan a repo with GitHub";
  const root = useRef<HTMLElement>(null);
  const h1 = useScreenHeading();
  useGuide("Mind the gap. Five floors down.", "idle", "br");
  const stops = useMemo(() => buildStops(howFacts()), []);

  // The lift display follows the floor in view.
  useEffect(() => {
    const els = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-floor]") ?? []);
    const seen = new Map<Element, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target, e.intersectionRatio);
        let best: HTMLElement | null = null;
        let ratio = 0;
        for (const el of els) {
          const r = seen.get(el) ?? 0;
          if (r > ratio) {
            ratio = r;
            best = el;
          }
        }
        setFloor(best !== null && ratio > FLOOR_SHOWN ? (best.dataset.floor ?? null) : null);
      },
      { threshold: FLOOR_THRESHOLDS },
    );
    els.forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      setFloor(null);
    };
  }, [setFloor]);

  // A link to a section (the landing points at #try-it) lands on it once the page has drawn.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id !== "") document.getElementById(id)?.scrollIntoView();
  }, []);

  // The lamps strike and each floor's drawing is drawn in as it comes into
  // view. Under reduced motion the lines stay fully drawn.
  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playArrival(root.current);
    return () => ctx.revert();
  }, [reduced]);

  const goTo = (id: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
  };

  return (
    <main className="how" id="main" ref={root}>
      <section className="hw-lobby" data-floor="G" aria-labelledby="hw-h">
        <div className="hw-intro">
          <h1 className="hw-display-1" id="hw-h" tabIndex={-1} ref={h1}>
            How Lich <span className="hw-red">works.</span>
          </h1>
          <p className="hw-lede">
            <b>For Node.js teams with a dead npm package.</b> Lich finds the packages nobody maintains any more and fixes each one: remove
            it, replace it, or revive it. A revival keeps the package and swaps in a fixed copy, proven against every call your own tests
            make.
          </p>
          <div className="hw-actions">
            <a className="btn btn-primary btn-big" href={scanHref}>
              <GithubMark />
              {scanLabel}
            </a>
            <a className="btn btn-ghost btn-big" href={TOUR_PATH}>
              Take the tour
            </a>
          </div>
        </div>
        <nav className="hw-board" aria-label="Floors">
          <p className="hw-board-h">
            Floor directory <span>Going down. Each floor opens in the tour, a sample repo.</span>
          </p>
          <ol>
            {stops.map((s) => (
              <li key={s.id} className={`f-${s.floor}`}>
                <a href={`#${s.id}`} onClick={goTo(s.id)}>
                  <span className="hb-lamp" aria-hidden="true" />
                  <span className="hb-floor">{s.floor}</span>
                  <span className="hb-room">{s.room}</span>
                  <span className="hb-verb">{s.verb}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>
      </section>

      {stops.map((s, i) => (
        <section key={s.id} id={s.id} className={`hw-stop f-${s.floor}`} data-floor={s.floor} aria-labelledby={`${s.id}-h`}>
          <div className="hw-lamp" aria-hidden="true" />
          <div className="hw-copy">
            <p className="hw-floor" aria-hidden="true">
              {s.floor}
            </p>
            <p className="mono-label">
              Stop {i + 1} of {stops.length} · {s.room}
            </p>
            <h2 className="display-3" id={`${s.id}-h`}>
              {s.verb}.
            </h2>
            <p className="hw-p">{s.lines[0]}</p>
            <p className="hw-p">{s.lines[1]}</p>
            <ul className="hw-facts" aria-label={s.sampleFacts === false ? "Facts" : "From the sample project"}>
              {s.sampleFacts !== false && <li className="hw-facts-note">Sample project</li>}
              {s.facts.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <a className="hw-text-link" href={s.href}>
              {s.link}
            </a>
            {s.play}
          </div>
          <div className="hw-art">{s.art}</div>
        </section>
      ))}

      <section className="hw-judge" id="try-it" aria-labelledby="try-it-h">
        <h2 className="display-3" id="try-it-h">
          Try the whole flow.
        </h2>
        <p className="hw-p">
          Every step below runs the real product on a real repo. The first two need no Kiro and nothing installed on your computer.
        </p>
        <ol className="hw-judge-steps">
          <li>
            <p className="mono-label">1 · Two minutes, no sign-in</p>
            <p className="hw-p">
              Scan our test app. It has every kind of dead package: some to update, one to replace, one to remove, one with a revival
              ready and one nobody has fixed yet.
            </p>
            <CopyBox text={TEST_APP_URL} label="Test app" />
            <p className="hw-judge-links">
              <a className="hw-text-link" href={TEST_APP_SCAN}>
                Scan it now
              </a>
              <a className="hw-text-link" href="/afterlife/url-regex">
                See a revival on npm, with its proof
              </a>
              <a className="hw-text-link" href={TOUR_PATH}>
                Take the tour of every screen
              </a>
            </p>
          </li>
          <li>
            <p className="mono-label">2 · Ten minutes, a GitHub account</p>
            <ol className="hw-judge-list">
              <li>
                Open the{" "}
                <a className="hw-text-link" href={TEST_APP_URL} target="_blank" rel="noreferrer">
                  test app on GitHub <ExtIcon />
                </a>{" "}
                and press <b>Use this template</b> to copy it to your account.
              </li>
              <li>Sign in to Lich with GitHub and give the Lich Afterlife app access to that copy only.</li>
              <li>
                Scan the copy from <b>Your repos</b> and open <b>url-regex</b>. A revival exists, so Lich opens a pull request that
                swaps in the fixed copy.
              </li>
              <li>
                The Lich check replays your app&rsquo;s own calls into url-regex on the old copy and the fixed one. When it passes, merge.
                The live page says revived, and your app&rsquo;s calls join the afterlife.
              </li>
              <li>Any package with an Update fix works the same way: one click, one pull request, your tests run on it.</li>
            </ol>
          </li>
          <li>
            <p className="mono-label">3 · With Kiro</p>
            <ol className="hw-judge-list">
              <li>
                Replace or remove a package: add <code>KIRO_API_KEY</code> as a secret in your copy, and Kiro moves the calls in your
                GitHub Actions.
              </li>
              <li>
                Revive a package nobody has fixed yet (useragent in the test app): add the Lich Power in Kiro and paste the prompt from its
                revive page.
              </li>
            </ol>
          </li>
        </ol>
      </section>

      <section className="hw-faq" aria-labelledby="faq-h">
        <h2 className="display-3" id="faq-h">
          Questions people ask.
        </h2>
        <div className="hw-faq-grid">
          <article aria-labelledby="faq-forecast">
            <p className="mono-label">Forecast</p>
            <h3 className="hw-faq-h" id="faq-forecast">
              What is Forecast?
            </h3>
            <p className="hw-p">
              Forecast lists packages that look healthy today but may go quiet within a year: no new release, deprecated, or their repository
              archived. A model trained on the release history of past npm packages gives each one a score out of 100.
            </p>
            <p className="hw-p hw-p-small">
              How sure it is: tested on 3,836 packages as they stood on 30 Nov 2025, 7 in 10 of the packages it flagged went quiet within the
              year, and it caught about 3 in 10 of all the ones that did. A forecast never changes a package&rsquo;s fix tier; the scan sets that.
            </p>
          </article>
          <article aria-labelledby="faq-yml">
            <p className="mono-label">lich.yml</p>
            <h3 className="hw-faq-h" id="faq-yml">
              What is the file in my pull request?
            </h3>
            <p className="hw-p">
              A GitHub Actions workflow. On every pull request it records your tests&rsquo; calls into the package, installs the revival,
              replays the calls and posts one comment and a check. A red check names the first call that differs.
            </p>
            <p className="hw-p hw-p-small">Delete it and the checks stop. Nothing else breaks.</p>
          </article>
          <article aria-labelledby="faq-data">
            <p className="mono-label">Your code</p>
            <h3 className="hw-faq-h" id="faq-data">
              What does Lich keep?
            </h3>
            <p className="hw-p">
              A scan reads only <code>package-lock.json</code>. The GitHub App sees only the repos you pick. Calls are recorded on your laptop or
              in your own CI run, and the fix is written on your own Kiro plan.
            </p>
            <p className="hw-p hw-p-small">
              Nothing from a private repo is shared. A public repo&rsquo;s calls join the shared pile only through a pull request to
              lich-afterlife that you can see.
            </p>
          </article>
          <article aria-labelledby="faq-mocks">
            <p className="mono-label">Mocks</p>
            <h3 className="hw-faq-h" id="faq-mocks">
              What if my tests mock the package?
            </h3>
            <p className="hw-p">
              Then the recorded calls hold the mock&rsquo;s answers, not the package&rsquo;s. Lich says so on the soul page and checks the fix
              against souls from other projects instead.
            </p>
            <p className="hw-p hw-p-small">No tests at all works the same way: the shared pile stands in.</p>
          </article>
          <article aria-labelledby="faq-where">
            <p className="mono-label">Laptop or CI</p>
            <h3 className="hw-faq-h" id="faq-where">
              Where does Kiro write the fix?
            </h3>
            <p className="hw-p">
              On your laptop, in Kiro with the Lich Power, on the free plan. Or in your own GitHub Actions, which needs a Kiro API key from a
              paid plan saved as a repo secret.
            </p>
            <p className="hw-p hw-p-small">{CREDIT_LINE}</p>
          </article>
        </div>
      </section>

      <section className="hw-cli" aria-labelledby="cli-h">
        <h2 className="display-3" id="cli-h">
          Or stay in the terminal.
        </h2>
        <p className="hw-p">
          The same steps in three commands: scan, record, revive. Kiro writes the fix on your own Kiro plan, and Lich checks it.
        </p>
        <ol className="hw-cmds">
          <li>
            <span className="mono-label">1 · scan</span>
            <CopyBox text="npx lich-cli scan" label="Scan command" />
          </li>
          <li>
            <span className="mono-label">2 · record</span>
            <CopyBox text="npx lich-cli record url-regex" label="Record command" />
          </li>
          <li>
            <span className="mono-label">3 · revive</span>
            <CopyBox text="npx lich-cli revive url-regex" label="Revive command" />
          </li>
        </ol>
        <p className="hw-power">
          <a className="hw-text-link" href="https://github.com/Pratham2994/lich/tree/main/packages/lich-power" target="_blank" rel="noreferrer">
            Get the Lich Power for Kiro <ExtIcon />
          </a>
        </p>
      </section>

      <section className="hw-end" aria-labelledby="end-h">
        <h2 className="display-3" id="end-h">
          Bring a repo down.
        </h2>
        <p className="hw-p">Scan one of yours, or walk the sample from the scan to the proof.</p>
        <div className="hw-actions">
          <a className="btn btn-primary btn-big" href={scanHref}>
            <GithubMark />
            {scanLabel}
          </a>
          <a className="btn btn-ghost btn-big" href={TOUR_PATH}>
            Take the tour
          </a>
        </div>
      </section>
    </main>
  );
}
