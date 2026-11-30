import type { ReactNode } from "react";

// One drawing per floor: white pencil on film, red for the marks. Every
// stroke has pathLength 1, so the draw-in is one dash tween (timeline.ts).

export function Film({ children, label }: { children: ReactNode; label: string }) {
  return (
    <svg viewBox="0 0 420 320" role="img" aria-label={label}>
      <rect x="1" y="1" width="418" height="318" rx="10" className="fb" />
      {children}
    </svg>
  );
}

export function ArtXray() {
  const ribs = [0, 1, 2, 3, 4, 5];
  return (
    <Film label="An X-ray of a ribcage with one rib circled in red.">
      <path className="ln" pathLength={1} d="M210 40 L210 290" />
      {ribs.map((i) => (
        <g key={i}>
          <path className="ln" pathLength={1} d={`M206 ${70 + i * 34} C 160 ${60 + i * 34}, 110 ${80 + i * 34}, 96 ${120 + i * 34}`} />
          <path className="ln" pathLength={1} d={`M214 ${70 + i * 34} C 260 ${60 + i * 34}, 310 ${80 + i * 34}, 324 ${120 + i * 34}`} />
        </g>
      ))}
      <path className="ln red" pathLength={1} d="M262 150 c 30 -16 66 -6 70 16 c 4 22 -34 36 -64 30 c -26 -6 -34 -30 -6 -46" />
      {/* the note sits in the clear corner above the ribs, with a pencil line down to the ring */}
      <path className="ln red" pathLength={1} d="M356 66 Q 346 108 322 146" />
      <text x="404" y="54" className="hw-mark" textAnchor="end">
        url-regex
      </text>
    </Film>
  );
}

export function ArtDrawer() {
  return (
    <Film label="A steel morgue drawer pulled out, a toe tag hanging from it.">
      <path className="ln" pathLength={1} d="M60 60 h300 v200 h-300 z" />
      <path className="ln" pathLength={1} d="M80 80 h120 v80 h-120 z M220 80 h120 v80 h-120 z M80 180 h120 v60 h-120 z" />
      <path className="ln" pathLength={1} d="M220 180 h120 v60 h-120 z M250 210 h60" />
      <path className="ln" pathLength={1} d="M110 160 l-40 90 h210 l-40 -90" />
      <path className="ln red" pathLength={1} d="M150 230 q -40 20 -60 50 M88 276 l-24 -6 l-4 36 l46 6 z" />
      <text x="230" y="300" className="hw-mark">
        Revive
      </text>
    </Film>
  );
}

export function ArtBoard() {
  const letters = "ABCDEFGHIJKLM".split("");
  return (
    <Film label="A talking board with a planchette over the letter T.">
      {letters.map((l, i) => {
        const a = -0.9 + (1.8 * i) / 12;
        const x = 210 + Math.sin(a) * 160;
        const y = 250 - Math.cos(a) * 150;
        return (
          <text key={l} x={x} y={y} className="hw-letter" transform={`rotate(${(a * 180) / Math.PI} ${x} ${y})`}>
            {l}
          </text>
        );
      })}
      <text x="60" y="64" className="hw-letter big">
        YES
      </text>
      <text x="318" y="64" className="hw-letter big">
        NO
      </text>
      <path className="ln" pathLength={1} d="M210 150 C 240 170, 262 200, 256 228 C 250 250, 226 252, 210 242 C 194 252, 170 250, 164 228 C 158 200, 180 170, 210 150 Z" />
      <circle className="ln red" pathLength={1} cx="210" cy="206" r="18" />
      <text x="80" y="296" className="hw-mark">
        TEST → YES
      </text>
    </Film>
  );
}

export function ArtPlate({ caption }: { caption: string }) {
  const ribs = (dx: number, cls: string) =>
    [0, 1, 2, 3].map((i) => (
      <path
        key={cls + i}
        className={`ln ${cls}`}
        pathLength={1}
        d={`M${120 + dx} ${90 + i * 40} C ${190 + dx} ${70 + i * 40}, ${250 + dx} ${84 + i * 40}, ${300 + dx} ${120 + i * 40}`}
      />
    ));
  return (
    <Film label="Two X-ray films laid on top of each other, a ghost image shifted to one side.">
      <path className="ln" pathLength={1} d="M70 50 h280 a 30 30 0 0 1 30 30 v160 a 30 30 0 0 1 -30 30 h-280 a 30 30 0 0 1 -30 -30 v-160 a 30 30 0 0 1 30 -30 z" />
      {ribs(0, "")}
      {ribs(18, "ghost")}
      <text x="150" y="296" className="hw-mark">
        {caption}
      </text>
    </Film>
  );
}

export function ArtWall() {
  const tilts = [-3, 2, -1];
  return (
    <Film label="Three healed films hanging from a wire.">
      <path className="ln" pathLength={1} d="M20 60 C 140 74, 280 74, 400 60" />
      {[60, 170, 280].map((x, i) => (
        <g key={x} transform={`rotate(${tilts[i] ?? 0} ${x + 40} 70)`}>
          <path className="ln" pathLength={1} d={`M${x} 80 h80 v110 h-80 z M${x + 32} 62 h16 v24 h-16 z`} />
          <path className="ln" pathLength={1} d={`M${x + 18} 170 C ${x + 30} 130, ${x + 50} 120, ${x + 64} 100`} />
        </g>
      ))}
      <text x="70" y="250" className="hw-mark">
        @lich-afterlife/url-regex
      </text>
    </Film>
  );
}
