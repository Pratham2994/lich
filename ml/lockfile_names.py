"""Adds the packages found in real lockfiles to ml/data/packages.jsonl.

Forecast scores packages that sit in real projects, many of them old transitive dependencies,
so it trains on the same kind of package. Already collected names are skipped.

Usage: python ml/lockfile_names.py
"""

import json
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from collect import DATA, OUT, archived_dates, compact, get_json

LOCKFILES = [
    "npm/cli/package-lock.json",
    "mozilla/pdf.js/package-lock.json",
    "jhipster/generator-jhipster/package-lock.json",
    "socketio/socket.io/package-lock.json",
    "jquery/jquery/package-lock.json",
    "nestjs/nest/package-lock.json",
    "webpack/webpack-dev-server/package-lock.json",
    "serverless/serverless/package-lock.json",
    "apache/superset/superset-frontend/package-lock.json",
    "parse-community/parse-server/package-lock.json",
    "mattermost/mattermost/webapp/package-lock.json",
    "nodemailer/nodemailer/package-lock.json",
    "winstonjs/winston/package-lock.json",
    "tj/commander.js/package-lock.json",
    "ionic-team/ionic-framework/package-lock.json",
]


def names_in(path):
    owner, repo, rest = path.split("/", 2)
    doc = get_json(f"https://raw.githubusercontent.com/{owner}/{repo}/HEAD/{rest}")
    names = set()
    for key, entry in ((doc or {}).get("packages") or {}).items():
        if "node_modules/" not in key or not isinstance(entry, dict) or entry.get("link"):
            continue
        names.add(entry.get("name") or key.rsplit("node_modules/", 1)[1])
    return names


def main():
    have = set()
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            have = {json.loads(line)["name"] for line in f}
    wanted = set()
    for path in LOCKFILES:
        found = names_in(path)
        wanted |= found
        print(f"{path}: {len(found)} names, {len(wanted)} total", flush=True)
    new = sorted(wanted - have)
    print(f"{len(new)} new names to fetch", flush=True)
    records = []
    with ThreadPoolExecutor(16) as pool:
        for k, rec in enumerate(pool.map(compact, new)):
            if rec:
                records.append(rec)
            if k % 500 == 0:
                print(f"registry {k}/{len(new)}", flush=True)
    import subprocess
    token = os.environ.get("GITHUB_TOKEN") or subprocess.run(["gh", "auth", "token"], capture_output=True, text=True).stdout.strip()
    archived = archived_dates([r["repo"] for r in records if r["repo"]], token) if token else {}
    with open(OUT, "a", encoding="utf-8") as f:
        for r in records:
            r["archivedAt"] = archived.get(r["repo"]) if r["repo"] else None
            r["repoFound"] = r["repo"] in archived if r["repo"] else False
            r["source"] = "lockfile"
            f.write(json.dumps(r) + "\n")
    print(f"added {len(records)} records")


if __name__ == "__main__":
    main()
