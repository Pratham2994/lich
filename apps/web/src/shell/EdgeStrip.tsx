import { useCallback, useLayoutEffect, useRef } from "react";
import { deadPackages, scanKey, today, type Catalogue } from "../lib/api";
import { formatNumber } from "../lib/format";
import type { RepoView, ScanView } from "../lib/view";
import { repoPath, useRoute, type Route } from "../router";
import { useApp, type Session } from "./app-state";
import { usePeeked } from "./hooks";

// The print along the top edge of an X-ray film. It is also the breadcrumb:
// each part that names a place links back up to it.

export type EdgeItem = { label: string; href?: string; current?: boolean };

// The Scanning_Screen's failure states. Only these stop the exposure: an
// unknown ?state= shows the default screen, so the strip must not say
// "Exposure stopped" over a film that is still exposing.
const SCAN_FAILURES: ReadonlySet<string> = new Set(["no-lockfile", "access-lost", "rate-limited", "error"]);

/** What other screens have already loaded. The strip never starts a request. */
export type Loaded = { scan?: ScanView; repos?: RepoView[]; catalogue?: Catalogue };

/** The strip's items for a route, in order, with X's labels. */
export function items(route: Route, session: Session, loaded: Loaded = {}): EdgeItem[] {
  const owner = route.params.owner ?? "";
  const name = route.params.name ?? "";
  const pkg = route.params.pkg ?? "";
  const repo = loaded.scan?.repo ?? loaded.repos?.find((r) => r.owner === owner && r.name === name) ?? null;
  const date = today();

  const radiology: EdgeItem = { label: "Lich radiology", href: session.signedIn ? "/repos" : "/" };
  // Signed out, the visitor has no cabinet to go back to.
  const cabinet: EdgeItem[] = session.signedIn ? [{ label: "Film cabinet", href: "/repos" }] : [];
  const patient = (current = false): EdgeItem =>
    current
      ? { label: `Patient ${owner}/${name}`, current: true }
      : { label: `Patient ${owner}/${name}`, href: repoPath(owner, name) };
  // A scoped name such as @scope/x holds a slash, so it is escaped to stay
  // one path part.
  const drawerPath = `${repoPath(owner, name)}/${encodeURIComponent(pkg)}`;

  switch (route.name) {
    case "landing":
      return [
        { label: "Lich radiology", current: true },
        { label: "Front view X-ray" },
        { label: date },
        { label: "Ready for a patient" },
      ];
    case "sign-in":
      return [
        { label: "Lich admissions", current: true },
        { label: "Desk 1" },
        { label: date },
        { label: "Visitors sign in here" },
      ];
    case "callback":
      return [{ label: "Lich admissions", href: "/sign-in" }, { label: "Printing your wristband" }, { label: date }];
    case "install":
      return route.state === "installed"
        ? [{ label: "Lich admissions", href: "/sign-in" }, { label: "Consent filed", current: true }, { label: date }]
        : [
            { label: "Lich admissions", href: "/sign-in" },
            { label: "Consent", current: true },
            { label: "One form to sign" },
          ];
    case "repos":
      return [
        radiology,
        { label: "Film cabinet", current: true },
        ...(loaded.repos ? [{ label: `${loaded.repos.length} patients` }] : []),
        { label: date },
      ];
    case "scanning": {
      const stopped = (route.state !== null && SCAN_FAILURES.has(route.state)) || repo?.failed != null;
      return [
        radiology,
        ...cabinet,
        patient(),
        { label: stopped ? "Exposure stopped" : "Exposure in progress", current: true },
        // A repo with no lockfile has no package count yet.
        { label: repo?.packages ? `${formatNumber(repo.packages)} packages` : "Lockfile pending" },
      ];
    }
    case "result":
      return [
        radiology,
        ...cabinet,
        patient(true),
        { label: "Front view X-ray" },
        { label: repo?.lastScan ?? date },
        ...(repo?.packages ? [{ label: `${formatNumber(repo.packages)} packages` }] : []),
      ];
    case "package":
    case "revive":
    case "live": {
      // The version comes from this repo's scan; the sample list only stands in before it loads on the tour.
      const dead = loaded.scan ? loaded.scan.dead.find((d) => d.id === pkg) : deadPackages().find((d) => d.id === pkg);
      const onDrawer = route.name === "package";
      const last: EdgeItem[] =
        route.name === "revive"
          ? [{ label: "On the slab", current: true }]
          : route.name === "live"
            ? [{ label: "Live check", current: true }]
            : dead
              ? [{ label: `Version ${dead.version}` }]
              : [];
      return [
        { label: "Lich morgue" },
        patient(),
        onDrawer ? { label: `Drawer ${pkg}`, current: true } : { label: `Drawer ${pkg}`, href: drawerPath },
        ...last,
      ];
    }
    case "soul":
      return [
        { label: "Lich séance table" },
        patient(),
        { label: pkg, href: drawerPath },
        { label: "The soul", current: true },
      ];
    case "proof":
      return [
        { label: "Lich darkroom" },
        patient(),
        { label: pkg, href: drawerPath },
        { label: "Proof report", current: true },
      ];
    case "afterlife":
      return [
        { label: "Lich film archive", current: true },
        ...(loaded.catalogue ? [{ label: `${loaded.catalogue.totals.revivals} revivals` }] : []),
        { label: date },
      ];
    case "revival":
      return [{ label: "Lich film archive", href: "/afterlife" }, { label: `@lich-afterlife/${pkg}`, current: true }];
    case "how":
      return [{ label: "Lich" }, { label: "How it works", current: true }, { label: "Five rooms, one basement" }];
    case "unknown":
      return [radiology, { label: "Patient unknown", current: true }, { label: date }];
  }
}

export function EdgeStrip() {
  const route = useRoute();
  const { session } = useApp();
  const scan = usePeeked<ScanView>(scanKey(route.params.owner ?? "", route.params.name ?? ""));
  const repos = usePeeked<RepoView[]>("repos");
  const catalogue = usePeeked<Catalogue>("catalogue");
  const list = items(route, session, { scan, repos, catalogue });
  const olRef = useRef<HTMLOListElement>(null);
  const trail = list.map((x) => x.label).join("|");
  // On a phone the strip scrolls sideways. It opens scrolled so the current
  // crumb shows whole, with the crumb before it (the patient, on most pages)
  // when both fit. It fades only on the side that has more to see.
  const fade = useCallback(() => {
    const el = olRef.current;
    if (!el) return;
    el.classList.toggle("fade-l", el.scrollLeft > 1);
    el.classList.toggle("fade-r", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);
  useLayoutEffect(() => {
    const el = olRef.current;
    if (!el) return;
    const at = (li: Element) => li.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
    const pad = parseFloat(getComputedStyle(el).paddingLeft);
    const marked = el.querySelector('[aria-current="page"]')?.closest("li") ?? el.lastElementChild;
    if (marked) {
      const before = marked.previousElementSibling;
      // Both crumbs fit when the current one still ends inside the strip with
      // its right padding left over.
      const both = before && at(marked) + marked.getBoundingClientRect().width - at(before) <= el.clientWidth - 2 * pad;
      el.scrollLeft = at(both ? before : marked) - pad;
    }
    fade();
  }, [trail, fade]);
  return (
    <header className="edge-strip">
      <nav aria-label="Where you are" className="es-nav">
        <ol ref={olRef} onScroll={fade}>
          {list.map((item, i) => (
            // X marks the items after the third with es-extra. No rule
            // styles it: on a narrow screen the strip clips and fades its
            // overflow, so these are the items that go first.
            <li key={`${i}:${item.label}`} className={i > 2 ? "es-extra" : undefined}>
              {item.href !== undefined ? (
                <a href={item.href}>{item.label}</a>
              ) : (
                <span aria-current={item.current ? "page" : undefined}>{item.label}</span>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <div className="es-notches" aria-hidden="true">
        <i />
        <i className="v" />
        <i />
      </div>
    </header>
  );
}
