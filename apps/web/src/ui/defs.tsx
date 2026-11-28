// The SVG filters that pencil marks and stamps point at by id. The shell
// draws each once, so every mark on every screen shares one definition.

// Kept out of the layout: a zero-size SVG still takes a line box if it flows.
const hidden = { position: "absolute" } as const;

// "grease": the waxy, broken edge of a red china marker. The noise shifts
// the stroke a little and knocks small holes in it.
export function PencilDefs() {
  return (
    <svg width="0" height="0" style={hidden} aria-hidden="true">
      <defs>
        <filter id="grease" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" xChannelSelector="R" yChannelSelector="G" result="d" />
          <feComponentTransfer in="n" result="holes">
            <feFuncA type="discrete" tableValues="1 1 1 1 0.55 1 1" />
          </feComponentTransfer>
          <feComposite in="d" in2="holes" operator="in" />
        </filter>
      </defs>
    </svg>
  );
}

// "ink": a rubber stamp's print. Fine noise pits the ink, and a slow noise
// shakes the edge so no line is ruler straight.
export function StampDefs() {
  return (
    <svg width="0" height="0" style={hidden} aria-hidden="true">
      <defs>
        <filter id="ink" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="11" result="n" />
          <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.2 1.55" result="holes" />
          <feComposite in="SourceGraphic" in2="holes" operator="in" result="pitted" />
          <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="1" seed="3" result="w" />
          <feDisplacementMap in="pitted" in2="w" scale="2" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
  );
}
