// Forecast: how likely a maintained package is to go quiet within the next 12 months (no new
// release, or deprecated, or its repo archived), from its release history alone. The model is
// trained offline in ml/train.py and exported as plain tree arrays, so scanning needs no Python.
// It learned only from packages that released in the year before, so it only scores those. It
// never sets a verdict.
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
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/;

export const FORECAST_VERSION = MODEL.version;
export const FORECAST_THRESHOLD = MODEL.threshold;
export const FORECAST_BACKTEST = MODEL.backtest;

// The same features, in the same order, as `features_at` in ml/train.py.
export function forecastFeatures(state: PackageState, now: Date): number[] | undefined {
  const releases = (state.releases ?? [])
    .map((r) => ({ version: r.version, at: Date.parse(r.at) }))
    .filter((r) => !Number.isNaN(r.at) && r.at <= now.getTime())
    .sort((a, b) => a.at - b.at);
  if (releases.length === 0) return undefined;
  const first = releases[0];
  const last = releases[releases.length - 1];
  if (first === undefined || last === undefined) return undefined;
  const created = state.created !== undefined && !Number.isNaN(Date.parse(state.created)) ? Date.parse(state.created) : first.at;
  const t = now.getTime();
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
    releases.filter((r) => r.at > t - 365 * DAY).length,
    releases.filter((r) => r.at > t - 90 * DAY).length,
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

const YEAR_MS = 365 * DAY;

// Undefined for a package that did not release in the last year: it is quiet already, which is
// outside what the model learned.
export function forecastFor(state: PackageState, now: Date): number | undefined {
  const recent = (state.releases ?? []).some((r) => {
    const at = Date.parse(r.at);
    return !Number.isNaN(at) && at <= now.getTime() && at > now.getTime() - YEAR_MS;
  });
  if (!recent) return undefined;
  const x = forecastFeatures(state, now);
  return x === undefined ? undefined : predict(x);
}
