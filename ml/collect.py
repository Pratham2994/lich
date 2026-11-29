"""Collects the npm history Forecast trains on.

Writes ml/data/packages.jsonl: one compact record per package with its release dates, its
latest version's deprecation, its maintainers and its GitHub repo, plus the date the repo was
archived when it was. Nothing here runs at scan time.

Usage: python ml/collect.py [target_count]
Needs a GitHub token in GITHUB_TOKEN (or `gh auth token`) for the archived dates.
"""

import json
import os
import random
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
OUT = os.path.join(DATA, "packages.jsonl")
UA = "lich-forecast-collector"

# Common words npm packages use as keywords, so the sample spans many kinds of package.
WORDS = (
    "parser cli react vue angular webpack babel eslint plugin loader http server client api json yaml "
    "markdown css sass less postcss test mock assert date time string array object util promise async "
    "stream file fs path url query cookie session auth jwt crypto hash uuid random color image svg "
    "canvas chart graph tree list cache queue redis mongo sql mysql postgres orm database log logger "
    "debug error config env dotenv validate schema form input router middleware express koa fastify "
    "socket websocket email mail template html dom browser node typescript types polyfill shim compat "
    "regex glob minify compress zip build bundle gulp grunt rollup vite jest mocha chai sinon karma "
    "lint format prettier style theme icon font i18n locale translate currency number math stats "
    "geo map location event emitter observable state store redux flux immutable deep clone merge "
    "diff patch semver version git github npm package registry download upload proxy request fetch "
    "ajax xml csv excel pdf print terminal color ansi spinner progress prompt argv args command shell"
).split()


def get_json(url, headers=None, data=None, tries=4):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, **(headers or {})})
            with urllib.request.urlopen(req, timeout=60) as res:
                return json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (429, 500, 502, 503, 504):
                time.sleep(2 ** attempt * 2)
                continue
            return None
        except Exception:
            time.sleep(2 ** attempt)
    return None


def search_names(target):
    names = set()
    rng = random.Random(7)
    words = WORDS[:]
    rng.shuffle(words)
    for word in words:
        if len(names) >= target:
            break
        # Low popularity weight so the sample is not only the famous packages.
        for weights in ((0.1, 0.4, 0.5), (0.5, 0.25, 0.25)):
            for offset in (0, 250):
                q = urllib.parse.urlencode(
                    {"text": f"keywords:{word}", "size": 250, "from": offset,
                     "popularity": weights[0], "quality": weights[1], "maintenance": weights[2]}
                )
                doc = get_json(f"https://registry.npmjs.org/-/v1/search?{q}")
                for o in (doc or {}).get("objects", []):
                    names.add(o["package"]["name"])
        print(f"search {word}: {len(names)} names", flush=True)
    return sorted(names)


def registry_url(name):
    if name.startswith("@") and "/" in name:
        scope, rest = name[1:].split("/", 1)
        return f"https://registry.npmjs.org/@{urllib.parse.quote(scope)}%2F{urllib.parse.quote(rest)}"
    return "https://registry.npmjs.org/" + urllib.parse.quote(name)


GH = re.compile(r"github\.com[/:]([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/#].*)?$")


def compact(name):
    doc = get_json(registry_url(name), {"Accept": "application/json"})
    if not doc or "time" not in doc:
        return None
    times = {v: t for v, t in doc["time"].items() if v not in ("created", "modified")}
    latest = (doc.get("dist-tags") or {}).get("latest")
    versions = doc.get("versions") or {}
    latest_manifest = versions.get(latest) or {}
    repo = doc.get("repository")
    url = repo.get("url") if isinstance(repo, dict) else repo if isinstance(repo, str) else None
    m = GH.search(url or "")
    return {
        "name": name,
        "created": doc["time"].get("created"),
        "modified": doc["time"].get("modified"),
        "times": times,
        "latest": latest,
        "deprecated": bool(latest_manifest.get("deprecated")),
        "maintainers": len(doc.get("maintainers") or []),
        "repo": f"{m.group(1)}/{m.group(2)}" if m else None,
        "deps": len(latest_manifest.get("dependencies") or {}),
        "types": bool(latest_manifest.get("types") or latest_manifest.get("typings")),
    }


def archived_dates(repos, token):
    out = {}
    repos = sorted(set(repos))
    for i in range(0, len(repos), 80):
        chunk = repos[i : i + 80]
        parts = []
        for j, full in enumerate(chunk):
            owner, name = full.split("/", 1)
            parts.append(f'r{j}: repository(owner: {json.dumps(owner)}, name: {json.dumps(name)}) {{ isArchived archivedAt }}')
        query = "query { " + " ".join(parts) + " }"
        doc = get_json(
            "https://api.github.com/graphql",
            {"Authorization": f"bearer {token}", "Content-Type": "application/json"},
            json.dumps({"query": query}).encode(),
        )
        data = (doc or {}).get("data") or {}
        for j, full in enumerate(chunk):
            r = data.get(f"r{j}")
            if r is not None:
                out[full] = r.get("archivedAt") if r.get("isArchived") else None
        print(f"github {i + len(chunk)}/{len(repos)}", flush=True)
    return out


def main():
    target = int(sys.argv[1]) if len(sys.argv) > 1 else 4000
    os.makedirs(DATA, exist_ok=True)
    names = search_names(target)
    print(f"{len(names)} names; fetching registry documents", flush=True)
    records = []
    with ThreadPoolExecutor(16) as pool:
        for k, rec in enumerate(pool.map(compact, names)):
            if rec:
                records.append(rec)
            if k % 250 == 0:
                print(f"registry {k}/{len(names)}", flush=True)
    token = os.environ.get("GITHUB_TOKEN") or subprocess.run(["gh", "auth", "token"], capture_output=True, text=True).stdout.strip()
    archived = archived_dates([r["repo"] for r in records if r["repo"]], token) if token else {}
    with open(OUT, "w", encoding="utf-8") as f:
        for r in records:
            r["archivedAt"] = archived.get(r["repo"]) if r["repo"] else None
            r["repoFound"] = r["repo"] in archived if r["repo"] else False
            f.write(json.dumps(r) + "\n")
    print(f"wrote {len(records)} records to {OUT}")


if __name__ == "__main__":
    main()
