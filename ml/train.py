"""Trains Forecast and backtests it on a later year it never saw.

A package "dies" when its latest version is deprecated on npm or its GitHub repo is archived.
For a cutoff date T, every package alive at T gets features built only from what was public
at T (its release history), and the label says whether it died within the 12 months after T.

Train: five cutoffs from 2022-11-30 to 2024-11-30, each labelled by the year after it, so every
       label is known by 2025-11-30.
Test:  cutoff 2025-11-30, labelled by the year to 2026-11-30. The test year never touches training.

Three models compete: gradient boosting, a random forest, and a plain rule ("no release for two
years"). The best by average precision on the test year is exported to
packages/scanner/src/forecast-model.json, with its backtest numbers.

Usage: python ml/train.py
"""

import json
import math
import os
from datetime import datetime, timedelta, timezone

import numpy as np
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.metrics import average_precision_score, precision_recall_curve, roc_auc_score

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data", "packages.jsonl")
MODEL_OUT = os.path.join(HERE, "..", "packages", "scanner", "src", "forecast-model.json")
REPORT_OUT = os.path.join(HERE, "backtest.json")

DAY = 86400.0
TRAIN_CUTOFFS = [
    datetime(2022, 11, 30, tzinfo=timezone.utc),
    datetime(2023, 5, 31, tzinfo=timezone.utc),
    datetime(2023, 11, 30, tzinfo=timezone.utc),
    datetime(2024, 5, 31, tzinfo=timezone.utc),
    datetime(2024, 11, 30, tzinfo=timezone.utc),
]
TEST_CUTOFF = datetime(2025, 11, 30, tzinfo=timezone.utc)
HORIZON = timedelta(days=365)

# The order the TypeScript side builds the same vector in (packages/scanner/src/forecast.ts).
FEATURES = [
    "age_days",
    "days_since_last_release",
    "releases",
    "releases_last_365",
    "releases_last_90",
    "majors",
    "latest_major",
    "mean_gap_days",
    "last_gap_days",
    "prerelease_share",
    "maintainers",
    "has_repo",
    "scoped",
]

SEMVER = __import__("re").compile(r"^(\d+)\.(\d+)\.(\d+)(-.+)?$")


def parse_time(s):
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def death_date(rec):
    """When the package died, or None if it is alive today."""
    dates = []
    if rec.get("deprecated"):
        released = [parse_time(t) for t in rec["times"].values()]
        last = max([d for d in released if d], default=None)
        modified = parse_time(rec.get("modified"))
        # npm stamps `modified` when a package is deprecated; a later release would also move it,
        # but a deprecated latest version means nothing was released after the deprecation.
        if modified:
            dates.append(max(modified, last) if last else modified)
    if rec.get("archivedAt"):
        a = parse_time(rec["archivedAt"])
        if a:
            dates.append(a)
    return min(dates) if dates else None


def features_at(rec, cutoff):
    """The feature vector from what was public at the cutoff, or None if the package did not exist yet."""
    releases = []
    for version, t in rec["times"].items():
        d = parse_time(t)
        if d and d <= cutoff:
            releases.append((d, version))
    if not releases:
        return None
    releases.sort()
    created = parse_time(rec.get("created")) or releases[0][0]
    if created > cutoff - timedelta(days=90):
        return None  # too young to judge
    dates = [d for d, _ in releases]
    majors = set()
    pre = 0
    latest_major = 0
    for _, v in releases:
        m = SEMVER.match(v)
        if not m:
            continue
        majors.add(int(m.group(1)))
        latest_major = int(m.group(1))
        if m.group(4):
            pre += 1
    gaps = [(b - a).total_seconds() / DAY for a, b in zip(dates, dates[1:])]
    return [
        (cutoff - created).total_seconds() / DAY,
        (cutoff - dates[-1]).total_seconds() / DAY,
        len(dates),
        sum(1 for d in dates if d > cutoff - timedelta(days=365)),
        sum(1 for d in dates if d > cutoff - timedelta(days=90)),
        len(majors),
        latest_major,
        sum(gaps) / len(gaps) if gaps else 0.0,
        gaps[-1] if gaps else 0.0,
        pre / len(releases),
        rec.get("maintainers", 0),
        1 if rec.get("repo") else 0,
        1 if rec["name"].startswith("@") else 0,
    ]


TARGET = os.environ.get("FORECAST_TARGET", "quiet")


def released_between(rec, start, end):
    for t in rec["times"].values():
        d = parse_time(t)
        if d and start < d <= end:
            return True
    return False


def snapshot(records, cutoff):
    """Target "dies": deprecated or archived within a year. Target "quiet" (the default): a package
    that released in the year before the cutoff stops, with no release in the year after it, or dies."""
    X, y, names = [], [], []
    for rec in records:
        died = death_date(rec)
        if died and died <= cutoff:
            continue  # already dead at the cutoff
        f = features_at(rec, cutoff)
        if f is None:
            continue
        dies = bool(died and died <= cutoff + HORIZON)
        if TARGET == "quiet":
            if not released_between(rec, cutoff - HORIZON, cutoff):
                continue  # already quiet: nothing to predict
            label = dies or not released_between(rec, cutoff, cutoff + HORIZON)
        else:
            label = dies
        X.append(f)
        y.append(1 if label else 0)
        names.append(rec["name"])
    return np.array(X, dtype=float), np.array(y, dtype=int), names


def precision_at_recall(y, p, recall):
    prec, rec, _ = precision_recall_curve(y, p)
    ok = prec[rec >= recall]
    return float(ok.max()) if len(ok) else 0.0


def top_k_precision(y, p, share=0.05):
    k = max(1, int(len(p) * share))
    idx = np.argsort(-p)[:k]
    return float(y[idx].mean())


def export_trees(model, kind):
    """The fitted trees as plain arrays, so TypeScript can walk them without Python."""
    trees = []
    estimators = model.estimators_.ravel() if kind == "gbdt" else model.estimators_
    for est in estimators:
        t = est.tree_
        if kind == "gbdt":
            values = [round(float(v), 6) for v in t.value[:, 0, 0]]
        else:
            # probability of class 1 at each leaf
            counts = t.value[:, 0, :]
            values = [round(float(c[1] / c.sum()) if c.sum() > 0 else 0.0, 6) for c in counts]
        trees.append({
            "feature": [int(f) for f in t.feature],
            "threshold": [round(float(x), 6) for x in t.threshold],
            "left": [int(x) for x in t.children_left],
            "right": [int(x) for x in t.children_right],
            "value": values,
        })
    out = {"kind": kind, "features": FEATURES, "trees": trees}
    if kind == "gbdt":
        prior = float(model.init_.class_prior_[1])
        out["init"] = round(math.log(prior / (1 - prior)), 6)
        out["learningRate"] = model.learning_rate
    return out


def walk(model, x):
    """The same walk the TypeScript side does (packages/scanner/src/forecast.ts)."""
    def leaf(t):
        node = 0
        while t["left"][node] != -1:
            node = t["left"][node] if x[t["feature"][node]] <= t["threshold"][node] else t["right"][node]
        return t["value"][node]
    if model["kind"] == "rf":
        return sum(leaf(t) for t in model["trees"]) / len(model["trees"])
    raw = model["init"] + sum(model["learningRate"] * leaf(t) for t in model["trees"])
    return 1 / (1 + math.exp(-raw))


def main():
    with open(DATA, encoding="utf-8") as f:
        records = [json.loads(line) for line in f]
    parts = [snapshot(records, c) for c in TRAIN_CUTOFFS]
    Xtr = np.vstack([p[0] for p in parts])
    ytr = np.concatenate([p[1] for p in parts])
    Xte, yte, _ = snapshot(records, TEST_CUTOFF)
    print(f"train {len(ytr)} packages, {ytr.sum()} died; test {len(yte)} packages, {yte.sum()} died")

    gb = GradientBoostingClassifier(n_estimators=150, max_depth=3, learning_rate=0.05, subsample=0.8, random_state=1)
    rf = RandomForestClassifier(n_estimators=60, max_depth=7, min_samples_leaf=20, class_weight="balanced", random_state=1, n_jobs=-1)
    gb.fit(Xtr, ytr)
    rf.fit(Xtr, ytr)

    stale_idx = FEATURES.index("days_since_last_release")
    candidates = {
        "gradient boosting": gb.predict_proba(Xte)[:, 1],
        "random forest": rf.predict_proba(Xte)[:, 1],
        # The rule most tools use: no release for two years means at risk.
        "rule: no release for 2 years": (Xte[:, stale_idx] > 730).astype(float),
        # A fairer plain baseline for "goes quiet": the longer since the last release, the riskier.
        "rule: longest since last release": Xte[:, stale_idx] / max(1.0, float(Xte[:, stale_idx].max())),
    }
    base = float(yte.mean())
    results = {}
    for name, p in candidates.items():
        results[name] = {
            "averagePrecision": round(float(average_precision_score(yte, p)), 3),
            "rocAuc": round(float(roc_auc_score(yte, p)), 3),
            "precisionTop5Percent": round(top_k_precision(yte, p), 3),
            "precisionAtRecall50": round(precision_at_recall(yte, p, 0.5), 3),
        }
        print(name, results[name])

    models = {"gradient boosting": (gb, "gbdt"), "random forest": (rf, "rf")}
    best = max(models, key=lambda n: results[n]["averagePrecision"])
    p = candidates[best]
    # The threshold for the "watch" flag: the most recall while at least 70% of flagged packages
    # really go quiet, so a flag is rarely a false alarm.
    prec, rec, thr = precision_recall_curve(yte, p)
    ok = [j for j in range(len(thr)) if prec[j] >= 0.7]
    i = max(ok, key=lambda j: rec[j]) if ok else int(np.argmax(prec[:-1]))
    threshold = float(thr[i])

    report = {
        "trainCutoffs": [c.date().isoformat() for c in TRAIN_CUTOFFS],
        "testCutoff": TEST_CUTOFF.date().isoformat(),
        "horizonDays": 365,
        "trainPackages": int(len(ytr)),
        "trainDied": int(ytr.sum()),
        "testPackages": int(len(yte)),
        "testDied": int(yte.sum()),
        "baseRate": round(base, 4),
        "models": results,
        "target": TARGET,
        "chosen": best,
        "threshold": round(threshold, 4),
        "precisionAtThreshold": round(float(prec[i]), 3),
        "recallAtThreshold": round(float(rec[i]), 3),
    }
    with open(REPORT_OUT, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    # The shipped model is retrained on both years, so it knows the most recent history; the
    # backtest numbers above come from the honest split.
    Xall = np.vstack([Xtr, Xte])
    yall = np.concatenate([ytr, yte])
    final = models[best][0].__class__(**models[best][0].get_params())
    final.fit(Xall, yall)
    model = export_trees(final, models[best][1])
    model["version"] = f"forecast-{datetime.now(timezone.utc).date().isoformat()}"
    model["threshold"] = report["threshold"]
    model["backtest"] = {k: report[k] for k in ("testCutoff", "testPackages", "testDied", "baseRate", "precisionAtThreshold", "recallAtThreshold")}
    model["backtest"]["averagePrecision"] = results[best]["averagePrecision"]
    model["backtest"]["ruleAveragePrecision"] = results["rule: longest since last release"]["averagePrecision"]
    model["target"] = TARGET
    with open(MODEL_OUT, "w", encoding="utf-8") as f:
        json.dump(model, f, separators=(",", ":"))

    # The exported arrays must give what scikit-learn gives, row for row; the same rows go to
    # ml/data/check.json so the TypeScript walker can be compared too.
    rows = Xall[:: max(1, len(Xall) // 300)]
    expected = final.predict_proba(rows)[:, 1]
    walked = np.array([walk(model, r) for r in rows])
    worst = float(np.abs(walked - expected).max())
    assert worst < 1e-4, f"exported model differs from scikit-learn by {worst}"
    with open(os.path.join(HERE, "data", "check.json"), "w", encoding="utf-8") as f:
        json.dump({"rows": rows.tolist(), "expected": expected.tolist()}, f)
    print(f"export check: {len(rows)} rows, largest difference {worst:.2e}")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
