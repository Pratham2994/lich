import { useId } from "react";
import { formatNumber } from "../../lib/format";
import type { RepoView } from "../../lib/view";

// The small film that peeks out of each jacket, drawn on a 160 by 120 box.
// It shows the repo's last scan at a glance: fogged when the scan failed,
// unexposed when there is no scan yet, else a chest film with each dead
// package circled in pencil. The jacket's own text says all of this, so the
// film is hidden from screen readers.

const RIBS = [0, 1, 2, 3, 4, 5];

// Where each sample dead package sits on the chest film, so the circles
// land on the same ribs as on the big film.
const SPOTS: Readonly<Record<string, readonly [number, number]>> = {
  "url-regex": [104, 44],
  request: [80, 58],
  "left-pad": [52, 72],
};
const MIDDLE: readonly [number, number] = [80, 50];

function Fogged() {
  // useId keeps the gradient's id unique if more than one scan has failed.
  // Its punctuation is dropped, because url(#...) reads only a plain name.
  const leak = `jf-leak-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg className="jf jf-fog" viewBox="0 0 160 120" aria-hidden="true">
      <defs>
        <radialGradient id={leak} cx="0.86" cy="0.1" r="0.9">
          <stop offset="0" className="jf-leak-0" />
          <stop offset="0.45" className="jf-leak-1" />
          <stop offset="1" className="jf-leak-2" />
        </radialGradient>
      </defs>
      <rect width="160" height="120" className="jf-base" />
      <rect width="160" height="120" fill={`url(#${leak})`} />
      <text x="10" y="13" className="jf-edge">
        FOGGED · NO LOCKFILE
      </text>
      <rect x="58" y="24" width="44" height="54" rx="2" className="jf-slot" />
      <text x="80" y="47" className="jf-slot-t" textAnchor="middle">
        package-
      </text>
      <text x="80" y="57" className="jf-slot-t" textAnchor="middle">
        lock.json
      </text>
      <path d="M54 22 L106 82 M106 22 L54 82" className="jf-cross" />
    </svg>
  );
}

function Unexposed({ packages }: { packages: number | null }) {
  return (
    <svg className="jf" viewBox="0 0 160 120" aria-hidden="true">
      <rect width="160" height="120" className="jf-base" />
      <text x="10" y="13" className="jf-edge">
        {packages === null ? "UNEXPOSED · NOT SCANNED" : `UNEXPOSED · ${formatNumber(packages)} PACKAGES`}
      </text>
      <g className="jf-ghost">
        <ellipse cx="80" cy="34" rx="11" ry="12" />
        <path d="M80 46 V 120 M60 60 C 50 66, 48 80, 50 96 M100 60 C 110 66, 112 80, 110 96 M58 58 H 102" />
      </g>
      <text x="122" y="40" className="jf-mark">
        here
      </text>
      <path d="M120 44 C 108 48, 100 50, 94 50" className="jf-arrow" />
    </svg>
  );
}

function Chest({ dead }: { dead: string[] }) {
  return (
    <svg className="jf" viewBox="0 0 160 120" aria-hidden="true">
      <rect width="160" height="120" className="jf-base" />
      <g className="jf-bones">
        <ellipse cx="80" cy="14" rx="11" ry="12" />
        <path d="M80 26 V 108" className="jf-spine" />
        {RIBS.map((i) => (
          <g key={i}>
            <path d={`M78 ${34 + i * 11} C 60 ${30 + i * 11}, 44 ${38 + i * 11}, ${48 + i * 1.5} ${52 + i * 11}`} />
            <path d={`M82 ${34 + i * 11} C 100 ${30 + i * 11}, 116 ${38 + i * 11}, ${112 - i * 1.5} ${52 + i * 11}`} />
          </g>
        ))}
      </g>
      {dead.map((id, i) => {
        const [x, y] = SPOTS[id] ?? MIDDLE;
        // Each circle leans a little further, as a hand would draw them.
        return (
          <ellipse
            key={id}
            cx={x}
            cy={y}
            rx="9"
            ry="7"
            className="jf-circle"
            transform={`rotate(${i * 20 - 10} ${x} ${y})`}
          />
        );
      })}
      <text x="10" y="112" className="jf-edge">
        FRONT VIEW X-RAY
      </text>
    </svg>
  );
}

export function JacketFilm({ repo }: { repo: RepoView }) {
  if (repo.failed !== null) return <Fogged />;
  if (repo.lastScan === null) return <Unexposed packages={repo.packages > 0 ? repo.packages : null} />;
  return <Chest dead={repo.dead ?? []} />;
}
