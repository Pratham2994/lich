// Forecast scores the risk of no new release, deprecation or repo archival within 365 days.
// The model is trained offline in ml/train.py. Its inputs are release history and npm metadata.
import model from "./forecast-model.json" with { type: "json" };
import type { PackageState } from "./state.js";

interface Tree {
  feature: number[];
  threshold: number[];
  left: number[];
  right: number[];
  value: number[];
}

interface Model {
  kind: "gbdt" | "rf";
  features: string[];
  trees: Tree[];
  init?: number;
  learningRate?: number;
  version: string;
  threshold: number;
  backtest: Record<string, number | string>;
}

const MODEL = model as Model;
const DAY = 86_400_000;
const MIN_AGE_MS = 90 * DAY;
const YEAR_MS = 365 * DAY;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/;

export const FORECAST_VERSION = MODEL.version;
export const FORECAST_THRESHOLD = MODEL.threshold;
export const FORECAST_BACKTEST = MODEL.backtest;

// The same features, in the same order, as `features_at` in ml/train.py.
export function forecastFeatures(state: PackageState, now: Date): number[] | undefined {
  const t = now.getTime();
  const releases = (state.releases ?? [])
    .map((r) => ({ version: r.version, at: Date.parse(r.at) }))
    .filter((r) => r.at <= t)
    // Python sorts matching timestamps by version as text.
    .sort((a, b) => a.at - b.at || (a.version < b.version ? -1 : a.version > b.version ? 1 : 0));
  if (releases.length === 0) return undefined;
  const first = releases[0];
  const last = releases[releases.length - 1];
  if (first === undefined || last === undefined) return undefined;
  const createdAt = Date.parse(state.created ?? "");
  const created = Number.isNaN(createdAt) ? first.at : createdAt;
  if (t - created < MIN_AGE_MS) return undefined;
  const majors = new Set<number>();
  let pre = 0;
  let latestMajor = 0;
  for (const r of releases) {
    const m = SEMVER.exec(r.version);
    if (!m) continue;
    latestMajor = Number(m[1]);
    majors.add(latestMajor);
    if (m[4] !== undefined) pre++;
  }
  const gaps: number[] = [];
  for (let i = 1; i < releases.length; i++) {
    const a = releases[i - 1];
    const b = releases[i];
    if (a && b) gaps.push((b.at - a.at) / DAY);
  }
  return [
    (t - created) / DAY,
    (t - last.at) / DAY,
    releases.length,
    releases.filter((r) => r.at > t - YEAR_MS).length,
    releases.filter((r) => r.at > t - MIN_AGE_MS).length,
    majors.size,
    latestMajor,
    gaps.length > 0 ? gaps.reduce((s, g) => s + g, 0) / gaps.length : 0,
    gaps.length > 0 ? (gaps[gaps.length - 1] ?? 0) : 0,
    pre / releases.length,
    state.maintainers ?? 0,
    state.repo !== undefined ? 1 : 0,
    state.name.startsWith("@") ? 1 : 0,
  ];
}

// scikit-learn sends a sample left when its value is at most the threshold.
function leaf(tree: Tree, x: readonly number[]): number {
  let node = 0;
  for (;;) {
    const left = tree.left[node] ?? -1;
    if (left === -1) return tree.value[node] ?? 0;
    const f = tree.feature[node] ?? 0;
    node = (x[f] ?? 0) <= (tree.threshold[node] ?? 0) ? left : (tree.right[node] ?? -1);
    if (node === -1) return 0;
  }
}

export function predict(x: readonly number[]): number {
  if (MODEL.kind === "rf") {
    const sum = MODEL.trees.reduce((s, tree) => s + leaf(tree, x), 0);
    return sum / Math.max(1, MODEL.trees.length);
  }
  const raw = MODEL.trees.reduce((s, tree) => s + (MODEL.learningRate ?? 0.1) * leaf(tree, x), MODEL.init ?? 0);
  return 1 / (1 + Math.exp(-raw));
}

// Training excluded packages that had already gone quiet, were deprecated or were archived.
export function forecastFor(state: PackageState, now: Date): number | undefined {
  if (state.latestDeprecated || state.reasons.some((reason) => reason.kind === "archived")) return undefined;
  const t = now.getTime();
  const recent = (state.releases ?? []).some((r) => {
    const at = Date.parse(r.at);
    return at <= t && at > t - YEAR_MS;
  });
  if (!recent) return undefined;
  const x = forecastFeatures(state, now);
  return x === undefined ? undefined : predict(x);
}
