---
inclusion: fileMatch
fileMatchPattern: "apps/web/**"
---

# Design tokens

Every colour, type, space and motion value of the web app is a design token. This file lists each token by name and value, with what it is for. The tokens are defined once, as custom properties on `:root`, in `apps/web/src/styles/tokens.css`. That file holds nothing else. The values are taken from the design prototype X at its final commit (`68b2ec8`), so the screens can match it within 1% of pixels.

## Rules

- Every other stylesheet uses `var(--...)` for every colour, font, size, length, radius, shadow, easing, duration and z-index. No hex, `rgb()`, `px`, `ms` or `s` value appears outside `tokens.css`.
- Scripts never write a timing number inline. They read the `--dur-*` and `--ease-js-*` tokens through `src/motion/tokens.ts`: `ms(name)` and `sec(name)` give a duration in milliseconds or seconds, and `ease(name)` gives a GSAP ease. The name is the full token name, such as `ms("--dur-toast")`. An unknown name throws, so a typo fails on the first run.
- A position or stagger inside one timeline may be a named constant at the top of that timeline's own file, such as `const LIT_AGAIN_AT = 0.26`. The Motion section lists these constants.
- Screen work never edits `tokens.css` or this file. A missed token goes in a Foundation_Fix that changes only these two files and adds the token to the same group in both.
- A task review runs the two token checks in the ui-foundation design (section "Design tokens", under "Check") from the repo root and expects no output from either. Both are Node one-liners, so they run the same in PowerShell and a POSIX shell. The CSS check finds hex colours, `rgb()` and `rgba()` colours and numbers with `px`, `ms` or `s` in every stylesheet except `tokens.css`, and skips an `@media` or `@container` line whose comment names its `--bp-` token. The script check finds the timing keys `duration`, `ease`, `delay`, `stagger` and `repeatDelay` followed by a quote or a digit, and `setTimeout` or `setInterval` with a raw number, each matched as a whole word only.

## Names and groups

- X's core tokens keep X's names: `--wall`, `--bone`, `--pencil`, `--f-body`, `--edge-strip-h`, `--ease-out` and the rest of the core palette.
- Values that repeat across screens form scales named by value: `--space-14` is 14px, `--text-10-5` is 10.5px, `--leading-1-5` is 1.5, `--tracking-0-14` is 0.14em, `--radius-6` is 6px, `--dur-160` is 160ms. A dot in the value becomes a hyphen, and a minus sign becomes `minus-`. The scales are shared by every Room.
- A colour or shadow that only one Room uses is named `--<room>-<what>`, such as `--lobby-band` or `--radiology-jacket-tab`.
- A duration or wait in a script is `--dur-<what>` in milliseconds, such as `--dur-callback-move-on`. A GSAP ease is `--ease-js-<what>` and holds a GSAP ease name, such as `--ease-js-page-enter: expo.out`. A CSS easing is `--ease-<what>`.
- Each role (Colour, Type, Space, Motion) has a Shared group and a group for each Room in this spec: Lobby (sign in with its callback, and install) and Radiology (landing, repos, scanning and result). A token is Shared when the shell or a shared part uses it, or when screens in two Rooms use it. A token that two screens of one Room use sits in that Room's first block. Every token is in exactly one group. The shell and the being-built screen use only Shared tokens.
- The morgue, séance, darkroom and archive groups come with their own specs. The Shared group already holds the veil colours and the room lights for those Rooms, because the shell plays their light change.
- The afterlife-screens spec adds an "Afterlife screens" block to each role and Room group, and the Archive group for the afterlife and revival screens. Its colours are named `--<room>-<class>-<what>`, from the prototype class that uses them. A value that two of its Rooms use sits in Shared as `--afterlife-<class>-<what>`.
- Values that X uses only for screens outside this spec (the 404 wall, the prototype state picker and the morgue, séance, darkroom and archive stylesheets) are not tokens here.

## Colour

Tints are named after their base colour and alpha: `--bone-a07` is `--bone` at 7%, `--ink-a55` is `--ink` at 55%, `--white-a018` is white at 1.8%. A colour written with a variable alpha, such as the Pulse wedge cells, uses `color-mix(in srgb, var(--bone) calc(var(--d) * 100%), transparent)` (or `var(--ink)` on paper), which draws the same colour as X's `rgb(226 233 236 / var(--d))`. The same value under a core name, such as `#3a4247`, uses the core token (`--bezel-hi`).

### Shared

#### Core palette

| Token | Value | Use |
|---|---|---|
| `--wall` | `#15191c` | The basement wall, page background |
| `--wall-2` | `#1b2024` | Raised wall surfaces |
| `--bezel` | `#252b2f` | Lightbox and machine bezels |
| `--bezel-hi` | `#3a4247` | Bezel highlight, field borders, scrollbar thumb |
| `--bezel-lo` | `#0e1113` | Bezel shadow |
| `--light` | `#e4ebee` | Lightbox when lit |
| `--light-off` | `#2f3539` | Lightbox when dark |
| `--film` | `#0c141a` | Film base, text stroke behind pencil writing |
| `--bone` | `#e2e9ec` | Bone and main text |
| `--bone-2` | `#a9b6be` | Second text |
| `--bone-3` | `#84929b` | Third text, mono labels |
| `--pencil` | `#f24c39` | Red grease pencil, the one accent; focus outline |
| `--pencil-deep` | `#c42d1d` | Darker pencil |
| `--pencil-ink` | `#a8261a` | Pencil on paper |
| `--ink` | `#0c141a` | Ink on paper |
| `--ink-2` | `#3d4a52` | Second ink on paper |
| `--paper` | `#dfe6e9` | Report sheets, consent forms, toasts |
| `--paper-2` | `#cfd8dc` | Second paper |
| `--steel` | `#8f9aa0` | Steel parts, drawer label border |
| `--room-radiology` | `#e4ebee` | Radiology light |
| `--room-lobby` | `#e4ebee` | Lobby light |
| `--room-morgue` | `#b7c6b2` | Morgue light |
| `--room-seance` | `#e5a456` | Séance light |
| `--room-darkroom` | `#c8321e` | Darkroom light |
| `--room-archive` | `#e4ebee` | Archive light |

#### Shell and shared parts

| Token | Value | Use |
|---|---|---|
| `--white` | `#fff` | Text on a pencil selection, hover light on a bone button and a link |
| `--ink-hover` | `#1d2a33` | Ink button hover |
| `--clip-metal` | `#9ea8ad` | Lightbox and paper clips |
| `--hand-metal` | `#f4f7f8` | Metal of the guide pencil |
| `--edge-strip-rule` | `#1f2a31` | Line under the edge strip |
| `--lift-panel-1` | `#2c3337` | Lift panel gradient, top |
| `--lift-panel-2` | `#232a2e` | Lift panel gradient, middle |
| `--lift-panel-3` | `#1f2528` | Lift panel gradient, foot |
| `--lift-screw` | `#1a1f22` | Lift panel screws, callback lamp rim |
| `--lift-screw-slot` | `#4b555b` | Slot in a lift screw |
| `--lift-display` | `#0a0e10` | Floor display glass |
| `--lift-arrow-off` | `#2b3337` | Floor arrow when not lit |
| `--lift-button-hi` | `#5a656b` | Lift button face, light edge |
| `--lift-button-lo` | `#353d42` | Lift button face, dark edge |
| `--lift-button-lit-lo` | `#d5dee2` | Lit lift button face, dark edge (light edge is --white) |
| `--lift-avatar-hi` | `#4a545a` | Account button face, light edge |
| `--gunmetal` | `#2a3135` | Account button face dark edge, callback printer body |
| `--veil-radiology` | `#05080a` | Veil for radiology and the archive |
| `--veil-lobby` | `#0a0d0f` | Veil for the lobby |
| `--veil-morgue` | `#0d130f` | Veil for the morgue |
| `--veil-seance` | `#140c05` | Veil for the séance |
| `--veil-darkroom` | `#1d0402` | Veil for the darkroom |
| `--toast-tape` | `rgba(220, 226, 228, 0.96)` | Toast film tape |
| `--dialog-backdrop` | `rgba(4, 7, 9, 0.74)` | Dim behind a dialog |
| `--black` | `#000` | Shadow line under an ink button, and the solid part of fade masks |
| `--guide-tape` | `rgba(220, 226, 228, 0.97)` | Guide note tape on narrow screens |
| `--veil-darkroom-safelight` | `#7a1208` | Veil colour the darkroom light fades to |
| `--veil-seance-candle` | `#3a1e06` | Veil colour when the séance match strikes |

#### Tints of the core colours

| Token | Value | Use |
|---|---|---|
| `--black-a45` | `rgba(0, 0, 0, 0.45)` | Drop shadow under a toast |
| `--black-a55` | `rgba(0, 0, 0, 0.55)` | Drop shadow under the guide hand |
| `--bone-a035` | `rgba(226, 233, 236, 0.035)` | Unexposed film on the being-built screen |
| `--bone-a045` | `rgba(226, 233, 236, 0.045)` | Large floor number on the being-built screen |
| `--bone-a07` | `rgba(226, 233, 236, 0.07)` | Ghost button hover, faint grid lines |
| `--bone-a08` | `rgba(226, 233, 236, 0.08)` | Lead marker fill |
| `--bone-a20` | `rgba(226, 233, 236, 0.2)` | Guide hand joint fill |
| `--bone-a25` | `rgba(226, 233, 236, 0.25)` | Joining line between steps, on the wall |
| `--bone-a45` | `rgba(226, 233, 236, 0.45)` | Lead marker border, empty film slot text |
| `--bone-a50` | `rgba(226, 233, 236, 0.5)` | "Next" label of the step line on the wall, landing lens ring |
| `--bone-a55` | `rgba(226, 233, 236, 0.55)` | Guide hand joint line, blank film scan line |
| `--bone-a62` | `rgba(226, 233, 236, 0.62)` | Guide hand bone fill |
| `--bone-a92` | `rgba(226, 233, 236, 0.92)` | Guide hand bone outline |
| `--ink-a06` | `rgba(12, 20, 26, 0.06)` | Ghost button and dialog close hover on paper |
| `--ink-a07` | `rgba(12, 20, 26, 0.07)` | Ruled lines on a dialog sheet |
| `--ink-a08` | `rgba(12, 20, 26, 0.08)` | Account menu item and toast dismiss hover |
| `--ink-a18` | `rgba(12, 20, 26, 0.18)` | Rules between facts on a paper form |
| `--ink-a28` | `rgba(12, 20, 26, 0.28)` | Joining line between steps, on paper |
| `--ink-a30` | `rgba(12, 20, 26, 0.3)` | Dialog close border, plain tag border |
| `--ink-a42` | `rgba(12, 20, 26, 0.42)` | Guide hand marrow line |
| `--ink-a48` | `rgba(12, 20, 26, 0.48)` | "Next" label of the step line, on paper |
| `--ink-a50` | `rgba(12, 20, 26, 0.5)` | Struck-through "may not" lines, tiny film marrow, faint ink text |
| `--ink-a55` | `rgba(12, 20, 26, 0.55)` | Ghost button border on paper |
| `--white-a018` | `rgba(255, 255, 255, 0.018)` | Sheen on the lift panel |

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--afterlife-ar-tab-bg` | `rgba(226, 233, 236, 0.06)` | Ar-tab bg |

### Lobby

#### Sign in and its callback

| Token | Value | Use |
|---|---|---|
| `--lobby-printer-slot` | `#101518` | Callback printer slot and band holes |
| `--lobby-band` | `#eef2f3` | Wristband |
| `--lobby-band-snap` | `#cbd3d6` | Wristband snap |

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--lobby-hw-board-bg` | `#0b0e10` | Hw-board bg |
| `--lobby-hw-board-bg-2` | `rgba(255, 255, 255, 0.025)` | Hw-board bg |
| `--lobby-hw-board-border` | `rgba(226, 233, 236, 0.1)` | Hw-board border |
| `--lobby-hw-facts-border` | `rgba(226, 233, 236, 0.22)` | Hw-facts border |
| `--lobby-ln-line` | `rgba(226, 233, 236, 0.82)` | Ln line |

### Radiology

#### Radiology: used by two or more radiology screens

| Token | Value | Use |
|---|---|---|
| `--radiology-film-faint` | `rgba(226, 233, 236, 0.32)` | Tiny film heads, empty jacket film slots |
| `--radiology-cabinet-steel` | `#2b3236` | Drawer front and X-ray machine body |

#### Landing

| Token | Value | Use |
|---|---|---|
| `--radiology-lens-tick` | `rgba(226, 233, 236, 0.6)` | Tick marks round the landing lens |
| `--radiology-treat-note` | `rgba(12, 20, 26, 0.82)` | Treatment note backing |
| `--radiology-proof-wall` | `#120c0c` | Proof preview wall |
| `--radiology-safelight` | `#3a0c07` | Safelight lamp over the proof preview |
| `--radiology-proof-frame-1` | `#5a3e25` | Proof preview frame gradient, light |
| `--radiology-proof-frame-2` | `#3a2615` | Proof preview frame gradient, middle |
| `--radiology-proof-frame-3` | `#2a1b0e` | Proof preview frame gradient, dark |
| `--radiology-proof-film` | `#0e0504` | Proof preview film and its pencil outline |
| `--radiology-proof-edge` | `#c9938a` | Edge print on the proof film |
| `--radiology-proof-caption` | `#b88b84` | Caption under the proof film |
| `--radiology-tiny-bone` | `rgba(226, 233, 236, 0.72)` | Bones on the tiny afterlife films |
| `--radiology-tiny-head-line` | `rgba(226, 233, 236, 0.75)` | Head outline on the tiny films |
| `--radiology-tiny-metal` | `#f6f9fa` | Metal pins and rods on the tiny films |

#### Repos

| Token | Value | Use |
|---|---|---|
| `--radiology-drawer-inside-1` | `#0b0f11` | Inside of the cabinet drawer, back |
| `--radiology-drawer-inside-2` | `#161b1e` | Inside of the cabinet drawer, middle |
| `--radiology-drawer-inside-3` | `#1c2226` | Inside of the cabinet drawer, front |
| `--radiology-drawer-sheen` | `rgba(255, 255, 255, 0.02)` | Sheen on the drawer front |
| `--radiology-drawer-front` | `#3d464b` | Drawer front gradient, light |
| `--radiology-drawer-pull-hi` | `#737e84` | Drawer pull, light |
| `--radiology-drawer-pull-lo` | `#4c565b` | Drawer pull, dark |
| `--radiology-jacket-tab` | `#c9d2d6` | Jacket tab |
| `--radiology-jacket-bones` | `rgba(226, 233, 236, 0.7)` | Bones on a jacket film |
| `--radiology-jacket-bones-fill` | `rgba(226, 233, 236, 0.18)` | Bone fill on a jacket film |
| `--radiology-jacket-ghost` | `rgba(226, 233, 236, 0.26)` | Ghost outline where the patient will stand |
| `--radiology-jacket-blank` | `rgba(12, 20, 26, 0.1)` | Blank jacket while loading |
| `--radiology-jacket-blank-tab` | `#b9c3c8` | Blank jacket tab on a phone |
| `--radiology-jacket-fog-hi` | `#c9d3d7` | Light leak on a fogged jacket film, bright end |
| `--radiology-jacket-fog-lo` | `#7d8a90` | Light leak on a fogged jacket film, faint end |

#### Scanning

| Token | Value | Use |
|---|---|---|
| `--radiology-xray-off-text` | `#4a2a26` | "X-ray on" lamp text when off |
| `--radiology-xray-off` | `#241513` | "X-ray on" lamp when off |
| `--radiology-xray-off-rim` | `#3a2420` | "X-ray on" lamp border when off |
| `--radiology-xray-on-text` | `#fff3f0` | "X-ray on" lamp text when lit |

#### Result

| Token | Value | Use |
|---|---|---|
| `--radiology-sheet-scrollbar` | `#9aa6ac` | Report sheet scrollbar |
| `--radiology-entry-rule` | `rgba(12, 20, 26, 0.22)` | Rule between report entries |
| `--radiology-entry-active` | `rgba(12, 20, 26, 0.035)` | Report entry under the pointer |
| `--radiology-thumb-edge` | `rgba(12, 20, 26, 0.85)` | Edge band on an entry thumbnail |
| `--radiology-ecg-major` | `rgba(226, 233, 236, 0.16)` | Major grid lines on the Heartbeat strip |
| `--radiology-ecg-paper-grid` | `rgba(196, 45, 29, 0.12)` | Heartbeat grid on paper |
| `--radiology-ecg-paper-major` | `rgba(196, 45, 29, 0.26)` | Heartbeat major grid on paper |

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--radiology-nf-bg` | `#050708` | Nf bg |
| `--radiology-nf-dark-bg` | `rgba(2, 3, 4, 0.96)` | Nf-dark bg |

### Archive

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--archive-ar-intake-sheet-bg` | `#ebe1c8` | Ar-intake-sheet bg |
| `--archive-mono-label-text` | `#6d5c3a` | Mono-label text |
| `--archive-rv-of-text` | `#d8b2aa` | Rv-of text |
| `--archive-rv-status-text` | `#dcc6c2` | Rv-status text |
| `--archive-mono-label-text-2` | `#c08a80` | Mono-label text |
| `--archive-rv-copybox-bg` | `#170605` | Rv-copybox bg |
| `--archive-rv-copybox-border` | `rgba(232, 160, 150, 0.25)` | Rv-copybox border |

### Morgue

#### Morgue: package, revive and live

| Token | Value | Use |
|---|---|---|
| `--morgue-morgue-bg` | `#050706` | Colour in `.morgue` |
| `--morgue-mg-string-stroke` | `#c3cbc2` | Colour in `.mg-string path` |
| `--morgue-tag-wrap-filter` | `rgba(0, 0, 0, 0.4)` | Colour in `.tag-wrap` |
| `--morgue-tag-bg` | `rgba(12, 20, 26, 0.05)` | Colour in `.tag` |
| `--morgue-tag-hole-border` | `#9ba5a8` | Colour in `.tag-hole` |
| `--morgue-co-bg` | `rgba(255, 255, 255, 0.04)` | Colour in `.co` |
| `--morgue-co-bg-2` | `#9aa4a6` | Colour in `.co` |
| `--morgue-co-bg-3` | `#79838a` | Colour in `.co` |
| `--morgue-co-bg-4` | `#6c767c` | Colour in `.co` |
| `--morgue-co-hook-bg` | `#d7dddf` | Colour in `.co-hook` |
| `--morgue-co-hook-bg-2` | `#6b7579` | Colour in `.co-hook` |
| `--morgue-co-clip-plate-bg` | `#e3e8ea` | Colour in `.co-clip-plate` |
| `--morgue-co-clip-plate-bg-2` | `#a3adb1` | Colour in `.co-clip-plate` |
| `--morgue-co-clip-plate-bg-3` | `#828c91` | Colour in `.co-clip-plate` |
| `--morgue-co-clip-wire-border` | `#b9c2c5` | Colour in `.co-clip-wire` |
| `--morgue-co-rivet-bg` | `#f4f6f7` | Colour in `.co-rivet` |
| `--morgue-co-rivet-bg-2` | `#7d878b` | Colour in `.co-rivet` |
| `--morgue-fx-name-text` | `#26313a` | Colour in `.fx-name` |
| `--morgue-co-others-border-top` | `rgba(12, 20, 26, 0.2)` | Colour in `.co-others` |
| `--morgue-dl-text` | `rgba(223, 230, 233, 0.55)` | Colour in `.dl i` |
| `--morgue-dl-del-bg` | `rgba(242, 76, 57, 0.17)` | Colour in `.dl-del` |
| `--morgue-dl-del-text` | `#ffc2b9` | Colour in `.dl-del` |
| `--morgue-dl-del-text-2` | `#ff8a7a` | Colour in `.dl-del i` |
| `--morgue-dl-add-bg` | `rgba(223, 230, 233, 0.09)` | Colour in `.dl-add` |
| `--morgue-copybox-btn-border` | `rgba(223, 230, 233, 0.5)` | Colour in `.copybox-btn` |
| `--morgue-copybox-btn-bg` | `#1a2730` | Colour in `.copybox-btn` |
| `--morgue-copybox-btn-bg-2` | `#24343f` | Colour in `.copybox-btn:hover` |
| `--morgue-rv-steps-border-bottom` | `rgba(12, 20, 26, 0.25)` | Colour in `.rv-steps li` |
| `--morgue-s-wait-border` | `rgba(12, 20, 26, 0.4)` | Colour in `.s-wait .lv-mark` |

### Seance

#### Seance: soul

| Token | Value | Use |
|---|---|---|
| `--seance-seance-ledger` | `#e4dac4` | Colour in `.seance` |
| `--seance-seance-ledger-2` | `#d6cab0` | Colour in `.seance` |
| `--seance-seance-bg` | `#070504` | Colour in `.seance` |
| `--seance-sc-slate-text` | `#b49a78` | Colour in `.sc-slate .mono-label` |
| `--seance-sc-word-text-stroke` | `#0b0705` | Colour in `.sc-word .hand-note` |
| `--seance-sc-said-text` | `#f4e6c8` | Colour in `.sc-said.hand-note` |
| `--seance-sc-exact-bg` | `rgba(10, 7, 5, 0.82)` | Colour in `.sc-exact` |
| `--seance-sc-exact-border` | `rgba(229, 164, 86, 0.28)` | Colour in `.sc-exact` |
| `--seance-sc-exact-text` | `#e9dcc4` | Colour in `.sc-exact` |
| `--seance-sc-exact-text-2` | `#ff8a78` | Colour in `.sc-exact .sc-throw` |
| `--seance-sl-book-bg` | `rgba(60, 80, 100, 0.16)` | Colour in `.sl-book` |
| `--seance-sl-book-scrollbar-color` | `rgba(12, 20, 26, 0.35)` | Colour in `.sl-book` |
| `--seance-sl-margin-border-left` | `rgba(196, 45, 29, 0.55)` | Colour in `.sl-margin` |
| `--seance-sl-flag-bg` | `rgba(12, 20, 26, 0.04)` | Colour in `.sl-flag` |
| `--seance-sl-flag-bg-2` | `rgba(196, 45, 29, 0.06)` | Colour in `.sl-flag.is-red` |
| `--seance-sl-flag-text` | `#5a1f16` | Colour in `.sl-flag.is-red p` |
| `--seance-sl-blank-bg` | `#1a120c` | Colour in `.sl-blank .blank-film` |

### Darkroom

#### Darkroom: proof

| Token | Value | Use |
|---|---|---|
| `--darkroom-darkroom-print` | `#e7dedb` | Colour in `.darkroom` |
| `--darkroom-darkroom-print-2` | `#d9cdca` | Colour in `.darkroom` |
| `--darkroom-darkroom-bg` | `#0a0202` | Colour in `.darkroom` |
| `--darkroom-dr-of-text` | `#d8b2aa` | Colour in `.dr-of` |
| `--darkroom-is-fail-text` | `#ffb4a8` | Colour in `.is-fail .dr-num` |
| `--darkroom-dr-verdict-text` | `#dcc6c2` | Colour in `.dr-verdict` |
| `--darkroom-dr-blank-bg` | `#170605` | Colour in `.dr-blank .blank-film` |
| `--darkroom-dr-blank-text` | `#c08a80` | Colour in `.dr-blank .mono-label` |
| `--darkroom-dr-mark-text-stroke` | `#120403` | Colour in `.dr-mark .hand-note` |
| `--darkroom-dr-pin-bg` | `#8a7f74` | Colour in `.dr-pin` |
| `--darkroom-dr-pin-bg-2` | `#b9ada0` | Colour in `.dr-pin` |
| `--darkroom-dr-spec-bg` | `#f1ebe9` | Colour in `.dr-spec pre` |
| `--darkroom-dr-none-bg` | `rgba(200, 50, 30, 0.12)` | Colour in `.dr-none` |
| `--darkroom-dre-line-stroke` | `#6b3a33` | Colour in `.dre-line` |
| `--darkroom-dre-peg-fill` | `#5a3424` | Colour in `.dre-peg` |
| `--darkroom-dre-peg-stroke` | `#2a1410` | Colour in `.dre-peg` |
| `--darkroom-dre-spring-stroke` | `#9a6a5e` | Colour in `.dre-spring` |
| `--darkroom-dre-corner-fill` | `#160807` | Colour in `.dre-corner` |
| `--darkroom-dre-corner-stroke` | `#4a1d17` | Colour in `.dre-corner` |
| `--darkroom-dre-tray-fill` | `#1c0907` | Colour in `.dre-tray` |
| `--darkroom-dre-tray-stroke` | `#4a1a14` | Colour in `.dre-tray` |
| `--darkroom-dre-bath-fill` | `#2c0b08` | Colour in `.dre-bath` |
| `--darkroom-dre-ripple-stroke` | `rgba(200, 50, 30, 0.35)` | Colour in `.dre-ripple` |
| `--darkroom-dre-lip-fill` | `#120504` | Colour in `.dre-lip` |

## Type

Use the four family tokens with the weight and size tokens, for example `font: var(--weight-500) var(--text-10-5) / var(--leading-1-4) var(--f-mono)`. A fluid size keeps its viewport part and takes its ends from the scale, for example `clamp(var(--text-56), calc(7.6vw / var(--z)), var(--text-120))`.

### Shared

#### Families

| Token | Value | Use |
|---|---|---|
| `--f-display` | `'Big Shoulders Display', 'Arial Narrow', sans-serif` | Display face (Big Shoulders Display 600, 800) |
| `--f-body` | `'Atkinson Hyperlegible', system-ui, sans-serif` | Body face (Atkinson Hyperlegible 400, 700) |
| `--f-mono` | `'Martian Mono', ui-monospace, monospace` | Mono face (Martian Mono 400, 500) |
| `--f-hand` | `'Caveat Brush', cursive` | Pencil hand (Caveat Brush 400) |

#### Weights

`--weight-400` 400, `--weight-500` 500, `--weight-700` 700, `--weight-800` 800.

#### Size scale

`--text-6` 6px, `--text-6-5` 6.5px, `--text-8` 8px, `--text-8-5` 8.5px, `--text-9` 9px, `--text-9-5` 9.5px, `--text-10` 10px, `--text-10-5` 10.5px, `--text-11` 11px, `--text-11-5` 11.5px, `--text-12` 12px, `--text-12-5` 12.5px, `--text-13` 13px, `--text-13-5` 13.5px, `--text-14` 14px, `--text-14-5` 14.5px, `--text-15` 15px, `--text-15-5` 15.5px, `--text-16` 16px, `--text-16-5` 16.5px, `--text-17` 17px, `--text-18` 18px, `--text-19` 19px, `--text-19-5` 19.5px, `--text-20` 20px, `--text-21` 21px, `--text-22` 22px, `--text-23` 23px, `--text-24` 24px, `--text-25` 25px, `--text-26` 26px, `--text-28` 28px, `--text-30` 30px, `--text-32` 32px, `--text-34` 34px, `--text-36` 36px, `--text-38` 38px, `--text-40` 40px, `--text-42` 42px, `--text-44` 44px, `--text-46` 46px, `--text-48` 48px, `--text-54` 54px, `--text-56` 56px, `--text-60` 60px, `--text-62` 62px, `--text-64` 64px, `--text-70` 70px, `--text-72` 72px, `--text-80` 80px, `--text-84` 84px, `--text-88` 88px, `--text-100` 100px, `--text-104` 104px, `--text-108` 108px, `--text-120` 120px, `--text-128` 128px, `--text-160` 160px, `--text-380` 380px.

#### Sizes relative to the parent

`--text-0-74em` 0.74em, `--text-0-86em` 0.86em.

#### Line heights

`--leading-0-8` 0.8, `--leading-0-84` 0.84, `--leading-0-86` 0.86, `--leading-0-88` 0.88, `--leading-0-9` 0.9, `--leading-0-92` 0.92, `--leading-0-95` 0.95, `--leading-1` 1, `--leading-1-02` 1.02, `--leading-1-05` 1.05, `--leading-1-1` 1.1, `--leading-1-15` 1.15, `--leading-1-2` 1.2, `--leading-1-3` 1.3, `--leading-1-35` 1.35, `--leading-1-4` 1.4, `--leading-1-42` 1.42, `--leading-1-45` 1.45, `--leading-1-5` 1.5, `--leading-1-55` 1.55, `--leading-1-6` 1.6, `--leading-1-7` 1.7, `--leading-1-9` 1.9.

#### Letter spacing

`--tracking-minus-0-005` -0.005em, `--tracking-0-01` 0.01em, `--tracking-0-02` 0.02em, `--tracking-0-04` 0.04em, `--tracking-0-06` 0.06em, `--tracking-0-08` 0.08em, `--tracking-0-1` 0.1em, `--tracking-0-12` 0.12em, `--tracking-0-14` 0.14em, `--tracking-0-16` 0.16em, `--tracking-0-2` 0.2em, `--tracking-0-22` 0.22em, `--tracking-0-24` 0.24em.

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--text-92` | `92px` | Size scale |
| `--text-58` | `58px` | Size scale |
| `--text-52` | `52px` | Size scale |
| `--text-17-5` | `17.5px` | Size scale |
| `--text-76` | `76px` | Size scale |
| `--tracking-0-03` | `0.03em` | Letter spacing |
| `--leading-1-65` | `1.65` | Line heights |
| `--weight-600` | `600` | Weights |

### Lobby

None. The Lobby screens use the shared type tokens.

### Radiology

None. The Radiology screens use the shared type tokens.

### Morgue

#### Morgue: package, revive and live

| Token | Value | Use |
|---|---|---|
| `--text-27` | `27px` | Text size |
| `--leading-1-08` | `1.08` | Line height |

### Seance

#### Seance: soul

| Token | Value | Use |
|---|---|---|
| `--text-50` | `50px` | Text size |

### Darkroom

#### Darkroom: proof

| Token | Value | Use |
|---|---|---|
| `--text-68` | `68px` | Text size |

## Space

The length scale covers every pixel length outside a shadow: margins, padding, gaps, sizes, offsets, borders, outlines and text strokes. A negative length is `calc(-1 * var(--space-7))`. A shadow is one token with its whole value, because its parts never appear apart.

### Shared

#### Shell sizes and the root zoom

| Token | Value | Use |
|---|---|---|
| `--edge-strip-h` | `36px` | Edge strip height on a desktop |
| `--edge-h` | `var(--edge-strip-h)` | Everything above a screen: the edge strip |
| `--lift-w` | `92px` | Lift panel width on a desktop |
| `--z` | `1` | Root zoom factor; viewport units are divided by it |

#### Length scale

`--space-0` 0px, `--space-0-6` 0.6px, `--space-0-75` 0.75px, `--space-1` 1px, `--space-1-5` 1.5px, `--space-2` 2px, `--space-3` 3px, `--space-4` 4px, `--space-5` 5px, `--space-6` 6px, `--space-7` 7px, `--space-8` 8px, `--space-9` 9px, `--space-10` 10px, `--space-11` 11px, `--space-12` 12px, `--space-13` 13px, `--space-14` 14px, `--space-15` 15px, `--space-16` 16px, `--space-17` 17px, `--space-18` 18px, `--space-20` 20px, `--space-21` 21px, `--space-22` 22px, `--space-24` 24px, `--space-25` 25px, `--space-26` 26px, `--space-28` 28px, `--space-30` 30px, `--space-31` 31px, `--space-32` 32px, `--space-34` 34px, `--space-36` 36px, `--space-38` 38px, `--space-40` 40px, `--space-42` 42px, `--space-44` 44px, `--space-46` 46px, `--space-48` 48px, `--space-50` 50px, `--space-52` 52px, `--space-54` 54px, `--space-55` 55px, `--space-56` 56px, `--space-58` 58px, `--space-60` 60px, `--space-62` 62px, `--space-64` 64px, `--space-66` 66px, `--space-68` 68px, `--space-70` 70px, `--space-72` 72px, `--space-74` 74px, `--space-76` 76px, `--space-78` 78px, `--space-80` 80px, `--space-82` 82px, `--space-84` 84px, `--space-86` 86px, `--space-88` 88px, `--space-90` 90px, `--space-92` 92px, `--space-96` 96px, `--space-98` 98px, `--space-100` 100px, `--space-102` 102px, `--space-104` 104px, `--space-108` 108px, `--space-110` 110px, `--space-112` 112px, `--space-118` 118px, `--space-120` 120px, `--space-124` 124px, `--space-130` 130px, `--space-140` 140px, `--space-150` 150px, `--space-160` 160px, `--space-170` 170px, `--space-176` 176px, `--space-180` 180px, `--space-190` 190px, `--space-196` 196px, `--space-200` 200px, `--space-210` 210px, `--space-220` 220px, `--space-238` 238px, `--space-240` 240px, `--space-260` 260px, `--space-270` 270px, `--space-290` 290px, `--space-300` 300px, `--space-376` 376px, `--space-386` 386px, `--space-394` 394px, `--space-400` 400px, `--space-408` 408px, `--space-418` 418px, `--space-420` 420px, `--space-426` 426px, `--space-432` 432px, `--space-440` 440px, `--space-460` 460px, `--space-470` 470px, `--space-480` 480px, `--space-484` 484px, `--space-492` 492px, `--space-500` 500px, `--space-508` 508px, `--space-520` 520px, `--space-560` 560px, `--space-600` 600px, `--space-620` 620px, `--space-640` 640px, `--space-680` 680px, `--space-720` 720px, `--space-780` 780px, `--space-800` 800px, `--space-820` 820px, `--space-900` 900px, `--space-999` 999px, `--space-1100` 1100px, `--space-1140` 1140px, `--space-1180` 1180px, `--space-1280` 1280px, `--space-1340` 1340px.

#### Radii

`--radius-1` 1px, `--radius-2` 2px, `--radius-3` 3px, `--radius-4` 4px, `--radius-5` 5px, `--radius-6` 6px, `--radius-8` 8px, `--radius-9` 9px, `--radius-10` 10px, `--radius-12` 12px, `--radius-38` 38px.

#### Text measures

| Token | Value | Use |
|---|---|---|
| `--measure-built-detail` | `56ch` | Longest line of the detail text on the being-built screen |

#### Zoom on large monitors

| Token | Value | Use |
|---|---|---|
| `--zoom-large` | `1.125` | Root zoom at --bp-large-w and --bp-large-h |
| `--zoom-larger` | `1.2` | Root zoom at --bp-large-w and --bp-larger-h |
| `--zoom-largest` | `1.333` | Root zoom at --bp-largest-w and --bp-largest-h |

#### Breakpoints

| Token | Value | Use |
|---|---|---|
| `--bp-narrow` | `1023px` | Phone and tablet: max-width |
| `--bp-phone` | `640px` | Phone: max-width |
| `--bp-short` | `800px` | Short screens: max-height |
| `--bp-shorter` | `760px` | Shorter screens (1280x720): max-height |
| `--bp-landscape` | `500px` | Phone landscape: max-height, with --bp-narrow |
| `--bp-wide` | `1024px` | Desktop: min-width, the other side of --bp-narrow |
| `--bp-sheet` | `560px` | Narrow sheet: container max-width |
| `--bp-large-w` | `1800px` | Large monitor: min-width |
| `--bp-large-h` | `1000px` | Large monitor: min-height |
| `--bp-larger-h` | `1150px` | Larger monitor: min-height, with --bp-large-w |
| `--bp-largest-w` | `2200px` | Largest monitor: min-width |
| `--bp-largest-h` | `1250px` | Largest monitor: min-height |

A custom property cannot be read inside a media query. Each `@media` or `@container` rule writes the number and carries a comment naming its token, for example `/* --bp-narrow */`. `src/shell/hooks.ts` builds its `matchMedia` queries from the numbers of `--bp-narrow`, `--bp-phone` and `--bp-short`. The large-monitor rules set `--z` and `zoom` on `:root` to the matching `--zoom-*` token.

#### Stacking order

| Token | Value | Use |
|---|---|---|
| `--z-page-1` | `1` | Film inside a jacket |
| `--z-page-2` | `2` | Paper form over its clip, jacket tab |
| `--z-page-3` | `3` | Edge print, notches and lead markers on a film |
| `--z-page-4` | `4` | Pencil marks on a film |
| `--z-page-5` | `5` | Landing lens ring |
| `--z-page-6` | `6` | Copy and sample stamps over a film |
| `--z-page-7` | `7` | Bone name tip on the result film |
| `--z-page-8` | `8` | Clips over a lightbox |
| `--z-page-leaving` | `30` | The page that is leaving during a transition (set from script) |
| `--z-veil` | `35` | Veil |
| `--z-edge-strip` | `40` | Edge strip, and the guide on a phone |
| `--z-lift` | `41` | Lift panel |
| `--z-guide` | `45` | Guide corner |
| `--z-menu` | `60` | Account menu |
| `--z-guide-toasts` | `70` | Guide corner while it holds toasts |
| `--z-skip` | `100` | Skip link |

These are X's z-index values. The page layers 1 to 8 order the parts inside one page or film. `--z-page-leaving` is set from the Page_Stage script on the page that is leaving. A dialog needs no z-index, because `showModal()` puts it in the top layer.

#### Shadows

| Token | Value | Use |
|---|---|---|
| `--shadow-button` | `inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 2px 0 #8f9ca4, 0 10px 22px rgba(0, 0, 0, 0.38)` | Large bone button |
| `--shadow-button-pressed` | `inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 1px 0 #8f9ca4, 0 4px 10px rgba(0, 0, 0, 0.38)` | Large bone button, pressed |
| `--shadow-button-ink` | `inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 0 #000, 0 8px 18px rgba(12, 20, 26, 0.3)` | Ink button on paper |
| `--shadow-lightbox` | `inset 0 0 0 1px rgba(0, 0, 0, 0.3), inset 0 3px 8px rgba(0, 0, 0, 0.22)` | Lightbox panel |
| `--shadow-film` | `0 1px 3px rgba(0, 0, 0, 0.45)` | Film on the lightbox |
| `--shadow-clip` | `inset 0 1px 0 rgba(255, 255, 255, 0.55), inset 0 -3px 0 rgba(0, 0, 0, 0.22), 0 4px 7px rgba(0, 0, 0, 0.45)` | Lightbox and paper clips |
| `--shadow-edge-strip` | `0 1px 0 #05080a` | Edge strip |
| `--shadow-lift` | `inset -1px 0 0 rgba(255, 255, 255, 0.05), 6px 0 18px rgba(0, 0, 0, 0.35)` | Lift panel |
| `--shadow-lift-screw` | `inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 0 rgba(255, 255, 255, 0.06)` | Lift panel screw |
| `--shadow-lift-display` | `inset 0 2px 5px rgba(0, 0, 0, 0.8), 0 1px 0 rgba(255, 255, 255, 0.07)` | Floor display |
| `--shadow-lift-button` | `0 0 0 3px #161a1d, 0 0 0 4px #3c454a, inset 0 1px 0 rgba(255, 255, 255, 0.25), inset 0 -2px 3px rgba(0, 0, 0, 0.4), 0 3px 5px rgba(0, 0, 0, 0.5)` | Lift button |
| `--shadow-lift-button-lit` | `0 0 0 3px #161a1d, 0 0 0 4px var(--pencil), inset 0 -2px 3px rgba(0, 0, 0, 0.18), 0 3px 5px rgba(0, 0, 0, 0.5)` | Lit lift button |
| `--shadow-lift-button-open` | `0 0 0 3px #161a1d, 0 0 0 4px var(--bone-2), inset 0 1px 0 rgba(255, 255, 255, 0.25)` | Account button with its menu open |
| `--shadow-account-menu` | `0 2px 0 rgba(0, 0, 0, 0.25), 0 18px 40px rgba(0, 0, 0, 0.55)` | Account menu |
| `--shadow-dialog` | `0 2px 0 rgba(0, 0, 0, 0.25), 0 30px 60px rgba(0, 0, 0, 0.55)` | Dialog sheet |
| `--shadow-dialog-clip` | `inset 0 1px 0 rgba(255, 255, 255, 0.55), inset 0 -3px 0 rgba(0, 0, 0, 0.22), 0 3px 5px rgba(0, 0, 0, 0.3)` | Dialog clip |
| `--shadow-lift-phone` | `inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 -6px 18px rgba(0, 0, 0, 0.4)` | Lift row on a phone |
| `--shadow-lift-button-phone` | `0 0 0 2px #161a1d, 0 0 0 3px #3c454a, inset 0 1px 0 rgba(255, 255, 255, 0.25), inset 0 -2px 3px rgba(0, 0, 0, 0.4), 0 2px 4px rgba(0, 0, 0, 0.5)` | Lift button on a phone |
| `--shadow-lift-button-lit-phone` | `0 0 0 2px #161a1d, 0 0 0 3px var(--pencil), inset 0 -2px 3px rgba(0, 0, 0, 0.18), 0 2px 4px rgba(0, 0, 0, 0.5)` | Lit lift button on a phone |
| `--shadow-lift-button-open-phone` | `0 0 0 2px #161a1d, 0 0 0 3px var(--bone-2), inset 0 1px 0 rgba(255, 255, 255, 0.25)` | Account button, menu open, on a phone |
| `--shadow-dialog-actions` | `0 -10px 16px -12px rgba(12, 20, 26, 0.35)` | Dialog action row fixed at the foot |
| `--shadow-flow-nav` | `0 -12px 16px -14px rgba(12, 20, 26, 0.45)` | Way back row when it sticks |
| `--shadow-scanbar` | `0 -18px 24px rgba(226, 233, 236, 0.06)` | Glow above the blank film scan line |

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--space-158` | `158px` | Length scale |
| `--space-340` | `340px` | Length scale |
| `--space-380` | `380px` | Length scale |
| `--space-880` | `880px` | Length scale |
| `--space-1000` | `1000px` | Length scale |
| `--space-1300` | `1300px` | Length scale |
| `--bp-tablet-w` | `641px` | Tablet: min-width, the other side of --bp-phone |
| `--bp-laptop-w` | `1366px` | Laptop: max-width |

### Lobby

#### Lobby: used by sign in and install

| Token | Value | Use |
|---|---|---|
| `--lobby-card-shadow` | `0 2px 0 rgba(0, 0, 0, 0.25), 0 28px 56px rgba(0, 0, 0, 0.55)` | Sign-in form and the filed install slip |

#### Sign in and its callback

| Token | Value | Use |
|---|---|---|
| `--measure-sign-in-state` | `42ch` | Longest line of the cancelled and error state text |
| `--lobby-printer-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.1)` | Callback printer body |
| `--lobby-led-shadow` | `0 0 0 2px #1a1f22` | Callback printer lamp |
| `--lobby-printer-slot-shadow` | `inset 0 8px 14px rgba(0, 0, 0, 0.6)` | Callback printer slot |
| `--lobby-band-shadow` | `inset 0 -3px 0 rgba(0, 0, 0, 0.1), 0 6px 10px rgba(0, 0, 0, 0.4)` | Wristband |
| `--lobby-band-snap-shadow` | `inset 0 2px 3px rgba(0, 0, 0, 0.2), 0 0 0 3px #eef2f3` | Wristband snap |

#### Install

| Token | Value | Use |
|---|---|---|
| `--measure-install-head` | `56ch` | Longest line of the install heading text |
| `--measure-install-line` | `40ch` | Longest line of a consent form's line |
| `--measure-install-go` | `52ch` | Longest line of the text beside "Continue to GitHub" |
| `--measure-install-done` | `48ch` | Longest line of the filed slip text |
| `--lobby-consent-shadow` | `0 2px 0 rgba(0, 0, 0, 0.25), 0 20px 40px rgba(0, 0, 0, 0.45)` | Consent form |
| `--lobby-consent-on-shadow` | `0 0 0 3px var(--bone), 0 2px 0 rgba(0, 0, 0, 0.25), 0 30px 50px rgba(0, 0, 0, 0.55)` | Chosen consent form |

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--lobby-hw-board-shadow` | `inset 0 0 0 1px #000, inset 0 3px 10px rgba(0, 0, 0, 0.8), 0 18px 40px rgba(0, 0, 0, 0.45)` | Hw-board shadow |
| `--lobby-hb-lamp-shadow` | `0 1px 3px rgba(0, 0, 0, 0.6)` | Hb-lamp shadow |

### Radiology

#### Landing

| Token | Value | Use |
|---|---|---|
| `--radiology-measure-lede` | `46ch` | Longest line of the hero line under the headline |
| `--radiology-measure-section` | `58ch` | Longest line of a section's lede |
| `--radiology-lens-ring-shadow` | `0 0 0 1px rgba(12, 20, 26, 0.6), inset 0 0 0 6px rgba(226, 233, 236, 0.04)` | Landing lens ring |
| `--radiology-safelight-glow` | `inset 0 -10px 0 #c8321e, 0 40px 120px 40px rgba(200, 50, 30, 0.16)` | Safelight glow over the proof preview |
| `--radiology-proof-frame-shadow` | `inset 0 1px 0 rgba(255, 220, 170, 0.25), inset 0 0 0 1px rgba(0, 0, 0, 0.5), 0 26px 50px rgba(0, 0, 0, 0.6)` | Proof preview frame |
| `--radiology-proof-film-shadow` | `inset 0 0 0 1px rgba(0, 0, 0, 0.6)` | Proof preview film |
| `--radiology-after-wall-shadow` | `inset 0 2px 8px rgba(0, 0, 0, 0.35)` | Afterlife wall |
| `--radiology-after-film-shadow` | `0 10px 20px rgba(0, 0, 0, 0.4)` | Afterlife film |
| `--radiology-after-clip-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.55), 0 3px 5px rgba(0, 0, 0, 0.4)` | Afterlife film clip |

#### Repos

| Token | Value | Use |
|---|---|---|
| `--radiology-measure-line` | `44ch` | Longest line of the text under the heading and of the empty cabinet note |
| `--radiology-drawer-inside-shadow` | `inset 0 0 0 1px #2a3236, inset 0 30px 40px rgba(0, 0, 0, 0.6)` | Inside of the drawer |
| `--radiology-drawer-front-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 18px 30px rgba(0, 0, 0, 0.5)` | Drawer front |
| `--radiology-drawer-pull-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.3), 0 4px 6px rgba(0, 0, 0, 0.45)` | Drawer pull |
| `--radiology-jacket-tab-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.5)` | Jacket tab |
| `--radiology-jacket-film-shadow` | `0 -2px 8px rgba(0, 0, 0, 0.4)` | Film peeking out of a jacket |
| `--radiology-jacket-shadow` | `0 -6px 14px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.6)` | Jacket body |
| `--radiology-cabinet-empty-shadow` | `0 24px 50px rgba(0, 0, 0, 0.5)` | Empty cabinet note |
| `--radiology-cabinet-button-shadow` | `0 2px 0 #000, 0 8px 18px rgba(12, 20, 26, 0.3)` | Button on the empty cabinet note |
| `--radiology-jacket-tab-phone-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 10px 20px rgba(0, 0, 0, 0.35)` | Jacket tab on a phone |
| `--radiology-jacket-phone-shadow` | `0 2px 6px rgba(0, 0, 0, 0.18)` | Jacket body on a phone |

#### Scanning

| Token | Value | Use |
|---|---|---|
| `--radiology-measure-fail` | `46ch` | Longest line of the scan failure text |
| `--radiology-machine-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 20px 40px rgba(0, 0, 0, 0.4)` | X-ray machine |

#### Result

| Token | Value | Use |
|---|---|---|
| `--radiology-measure-report` | `64ch` | Longest line of the report summary and an entry's advice |
| `--radiology-measure-reason` | `60ch` | Longest line of an entry's reason |
| `--radiology-measure-clean` | `50ch` | Longest line of the clean report summary |
| `--radiology-bone-tip-shadow` | `0 8px 18px rgba(0, 0, 0, 0.45)` | Bone name tip |
| `--radiology-sheet-shadow` | `0 2px 0 rgba(0, 0, 0, 0.25), 0 24px 48px rgba(0, 0, 0, 0.5)` | Report sheet |
| `--radiology-sheet-clip-shadow` | `inset 0 -3px 0 rgba(0, 0, 0, 0.22), 0 4px 7px rgba(0, 0, 0, 0.35)` | Report sheet clip |
| `--radiology-sheet-button-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 0 #000, 0 6px 14px rgba(12, 20, 26, 0.28)` | Ink button on the report sheet and the scan failure note |
| `--radiology-thumb-shadow` | `0 0 0 5px var(--light), 0 0 0 6px rgba(12, 20, 26, 0.25), 0 8px 16px rgba(0, 0, 0, 0.3)` | Entry thumbnail |

### Archive

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--archive-ar-filter-shadow` | `inset 0 1px 3px rgba(0, 0, 0, 0.5)` | Ar-filter shadow |
| `--archive-on-shadow` | `0 2px 0 #8f9ca4` | On shadow |
| `--archive-ar-clip-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.55), inset 0 -3px 0 rgba(0, 0, 0, 0.22), 0 4px 7px rgba(0, 0, 0, 0.4)` | Ar-clip shadow |
| `--archive-ar-sheet-shadow` | `0 2px 3px rgba(0, 0, 0, 0.35), 0 16px 26px rgba(0, 0, 0, 0.3)` | Ar-sheet shadow |
| `--archive-ar-intake-sheet-shadow` | `0 2px 3px rgba(0, 0, 0, 0.25), 0 16px 26px rgba(0, 0, 0, 0.22)` | Ar-intake-sheet shadow |
| `--archive-btn-primary-shadow` | `0 2px 0 #000, 0 8px 18px rgba(12, 20, 26, 0.25)` | Btn-primary shadow |
| `--archive-measure-rv-of` | `24ch` | Rv-of measure |

### Morgue

#### Morgue: package, revive and live

| Token | Value | Use |
|---|---|---|
| `--morgue-mg-stamp-text-shadow` | `0 1px 2px rgba(6, 10, 8, 0.85)` | Shadow of `.mg-stamp .stamp-sub` |
| `--space-272` | `272px` | Length |
| `--space-6-5` | `6.5px` | Length |
| `--morgue-tag-hole-shadow` | `inset 0 1px 1px rgba(0, 0, 0, 0.4), 0 1px 0 rgba(255, 255, 255, 0.6)` | Shadow of `.tag-hole` |
| `--space-452` | `452px` | Length |
| `--morgue-co-shadow` | `inset 0 1px 0 rgba(255, 255, 255, 0.4), inset 0 -2px 0 rgba(0, 0, 0, 0.25), 0 3px 0 #2c3438, 0 26px 44px rgba(0, 0, 0, 0.6)` | Shadow of `.co` |
| `--morgue-co-hook-shadow` | `0 3px 4px rgba(0, 0, 0, 0.6)` | Shadow of `.co-hook` |
| `--space-168` | `168px` | Length |
| `--radius-14` | `14px` | Corner radius |
| `--morgue-co-clip-plate-shadow` | `inset 0 1px 0 #fff, inset 0 -3px 0 rgba(0, 0, 0, 0.25), 0 6px 10px rgba(0, 0, 0, 0.45)` | Shadow of `.co-clip-plate` |
| `--morgue-co-clip-wire-shadow` | `0 -1px 0 rgba(0, 0, 0, 0.3)` | Shadow of `.co-clip-wire` |
| `--morgue-co-rivet-shadow` | `0 1px 1px rgba(0, 0, 0, 0.5)` | Shadow of `.co-rivet` |
| `--morgue-co-paper-shadow` | `0 1px 0 rgba(0, 0, 0, 0.2), 0 2px 6px rgba(0, 0, 0, 0.18)` | Shadow of `.co-paper` |
| `--morgue-dlg-v-order-shadow` | `0 -10px 14px -8px rgba(12, 20, 26, 0.18)` | Shadow of `.dlg-v-order .dlg-actions` |
| `--space-330` | `330px` | Length |
| `--space-350` | `350px` | Length |
| `--space-1-6` | `1.6px` | Length |
| `--space-2-5` | `2.5px` | Length |
| `--space-580` | `580px` | Length |

### Seance

#### Seance: soul

| Token | Value | Use |
|---|---|---|
| `--seance-sl-book-shadow` | `-6px 0 0 -2px #2a1a10, -10px 2px 0 -3px #1a100a, 0 2px 4px rgba(0, 0, 0, 0.5), 0 28px 50px rgba(0, 0, 0, 0.65)` | Shadow of `.sl-book` |
| `--space-368` | `368px` | Length |

### Darkroom

#### Darkroom: proof

| Token | Value | Use |
|---|---|---|
| `--space-360` | `360px` | Length |
| `--darkroom-dr-sheet-shadow` | `0 2px 3px rgba(0, 0, 0, 0.5), 0 26px 50px rgba(0, 0, 0, 0.6)` | Shadow of `.dr-sheet` |
| `--darkroom-dr-pin-shadow` | `0 6px 10px rgba(0, 0, 0, 0.45)` | Shadow of `.dr-pin` |
| `--space-280` | `280px` | Length |
| `--bp-height-920` | `920px` | Breakpoint of a media rule |

## Motion

Under Reduced_Motion every CSS transition and animation is off, and each script uses its `-reduced` token where one exists or skips the motion. A GSAP tween with no ease uses GSAP's default, `power1.out`; the tables say where X relies on it.

### Shared

#### Easing curves

| Token | Value | Use |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Most CSS motion |
| `--ease-snap` | `cubic-bezier(0.2, 1.8, 0.4, 1)` | Button and lift button press, result circle hover |
| `--ease-backdrop` | `ease-out` | Dialog backdrop dimming in |
| `--ease-scanbar` | `steps(18)` | Blank film scan line |

#### Duration scale for CSS

`--dur-100` 100ms, `--dur-120` 120ms, `--dur-140` 140ms, `--dur-150` 150ms, `--dur-160` 160ms, `--dur-180` 180ms, `--dur-200` 200ms, `--dur-220` 220ms, `--dur-250` 250ms, `--dur-260` 260ms, `--dur-300` 300ms, `--dur-320` 320ms, `--dur-350` 350ms, `--dur-400` 400ms, `--dur-700` 700ms, `--dur-1400` 1400ms.

Which CSS motion uses which tokens:

| Motion | Duration | Easing |
|---|---|---|
| Button press (transform) | `--dur-140` | `--ease-snap` |
| Button colour, border and shadow | `--dur-120` | browser default |
| Text field border | `--dur-150` | browser default |
| Edge strip link colour and border | `--dur-120` | browser default |
| Lift floor number slides in (`floor-in`) | `--dur-160` | `--ease-out` |
| Lift arrow lights | `--dur-100` | browser default |
| Lift button press (transform) | `--dur-120` | `--ease-snap` |
| Lift button background and colour | `--dur-150` | browser default |
| Account menu opens (`menu-in`, `menu-up` on a phone) | `--dur-180` | `--ease-out` |
| Guide corner tucks away (transform) | `--dur-320` | `--ease-out` |
| Guide corner fades | `--dur-200` | browser default |
| Toast peek and fan (transform, opacity) | `--dur-220` | `--ease-out` |
| Toast tape laid on (`tape-on`) | `--dur-260` | `--ease-out` |
| Dialog sheet rises (`sheet-in`) | `--dur-320` | `--ease-out` |
| Dialog backdrop dims (`dim-in`) | `--dur-250` | `--ease-backdrop` |
| Blank film scan line (`scanbar`, repeats) | `--dur-1400` | `--ease-scanbar` |
| Install: consent form lifts when chosen (transform, shadow) | `--dur-300` | `--ease-out` |
| Install: consent form background | `--dur-200` | browser default |
| Landing: afterlife film lifts on hover | `--dur-250` | `--ease-out` |
| Landing: touch lens notes fade | `--dur-200` | browser default |
| Repos: film slides out of its jacket | `--dur-350` | `--ease-out` |
| Repos: jacket shadow | `--dur-300` | browser default |
| Repos: jacket action arrow | `--dur-200` | `--ease-out` |
| Scanning: "X-ray on" lamp | `--dur-100` | browser default |
| Scanning and result: pencil circle draws (`draw`) | `--dur-400` | `--ease-out` |
| Scanning: step mark draws (`draw`) | `--dur-300` | `--ease-out` |
| Scanning: running step spinner (`spin`, repeats) | `--dur-700` | `--ease-spin` |
| Scanning: found package slides in (`found-in`) | `--dur-350` | `--ease-out` |
| Result: fracture circle grows on hover | `--dur-250` | `--ease-snap` |
| Result: bone name tip fades | `--dur-100` | browser default |
| Result: entry highlight | `--dur-150` | browser default |

#### Durations and waits in scripts

| Token | Value | Use |
|---|---|---|
| `--dur-font-wait` | `1500ms` | main.tsx: longest wait for the four first faces before mounting |
| `--dur-preload-after-engine` | `1200ms` | App: other screen chunks preload this long after the engine loads |
| `--dur-preload-fallback` | `4000ms` | App: preload starts this long after start if the engine has not loaded |
| `--dur-idle-fallback` | `200ms` | App: timer used in place of requestIdleCallback where it is missing |
| `--dur-engine-warm-fallback` | `300ms` | film/load.ts: timer used in place of requestIdleCallback before the engine warms up |
| `--dur-engine-warm-timeout` | `3000ms` | film/load.ts: requestIdleCallback timeout for warming the engine |
| `--dur-wait-blank` | `400ms` | useWait: blank films with a scan line after this wait |
| `--dur-wait-long` | `4000ms` | useWait: the Guide_Note says what is happening after this wait |
| `--dur-toast` | `5000ms` | A Toast with no action is removed after this |
| `--dur-guide-rise` | `220ms` | Guide: the hand rises 26 px and fades in |
| `--dur-guide-write-base` | `250ms` | Guide: writing time before the per-character part |
| `--dur-guide-write-per-char` | `24ms` | Guide: writing time added per character |
| `--dur-guide-write-max` | `1100ms` | Guide: longest writing time |
| `--dur-guide-bob` | `70ms` | Guide: one pencil bob while writing (yoyo) |
| `--dur-guide-bob-period` | `140ms` | Guide: bob repeats = round(writing time / this) |
| `--dur-guide-mark` | `350ms` | Guide: the strike or tick under the note draws in |
| `--dur-guide-tap` | `180ms` | Guide: one tap of the loading loop (yoyo, repeats for ever) |
| `--dur-guide-tap-rest` | `500ms` | Guide: rest between loading taps (repeatDelay) |
| `--dur-guide-rest` | `5000ms` | Guide: on narrow screens the note tucks away after this |
| `--dur-lift-step-max` | `150ms` | Lift floor tick: longest step (each step is the shorter of this and the total divided by the steps) |
| `--dur-lift-tick-total` | `520ms` | Lift floor tick: time shared out over the steps |
| `--dur-lift-arrow-hold` | `260ms` | Lift floor tick: the arrow stays lit this long after the last step |
| `--dur-page-leave-dip` | `70ms` | Same-Room transition: the leaving film dips 14 px |
| `--dur-page-leave-drop` | `300ms` | Same-Room transition: the leaving film drops and fades |
| `--dur-page-leave-drawer` | `300ms` | Into the morgue from a film: the leaving page slides left and fades |
| `--dur-page-leave-fade` | `160ms` | Room change: the leaving page fades |
| `--dur-page-enter-film` | `460ms` | Same-Room transition: the new film slides up |
| `--dur-page-enter-delay` | `160ms` | Delay before a new film or drawer wall enters |
| `--dur-page-enter-drawer` | `500ms` | Morgue: the drawer wall slides in |
| `--dur-page-enter-drawer-delay` | `120ms` | Morgue: delay before the drawer wall enters when the last page was a film |
| `--dur-page-enter-fade` | `300ms` | Room change: the new page fades in |
| `--dur-veil-blink-in` | `140ms` | Veil, into radiology, lobby or archive from the morgue, darkroom or séance: lights go out |
| `--dur-veil-blink-dip` | `50ms` | Veil, into radiology, lobby or archive from the morgue, darkroom or séance: first blink |
| `--dur-veil-blink-back` | `40ms` | Veil, into radiology, lobby or archive from the morgue, darkroom or séance: second blink |
| `--dur-veil-strike-in` | `100ms` | Veil, morgue: lights go out before the tube strikes |
| `--dur-veil-strike-out` | `240ms` | Veil, morgue: the tube comes on |
| `--dur-veil-dark-in` | `120ms` | Veil, darkroom and séance: lights go out |
| `--dur-veil-safelight` | `180ms` | Veil, darkroom: the safelight colour and its settle |
| `--dur-veil-out` | `300ms` | Veil: the new light comes up (every Room but the morgue) |
| `--dur-film-scan-cycle` | `7500ms` | Film_Engine: one auto scan cycle |
| `--dur-film-scan-sweep` | `3400ms` | Film_Engine: the scan line sweeps the film |
| `--dur-film-skin-close` | `1000ms` | Film_Engine: after the first sweep the skin closes over the bones |

Named constants in the shell files:

- `src/shell/Guide.tsx`: the note and the hand start writing at 0.18 s, while the hand is still rising. The writing time is `min(--dur-guide-write-max, --dur-guide-write-base + characters × --dur-guide-write-per-char)`. The step count is `max(8, round(0.9 × characters))`, built as `steps(n)`; 8 and 0.9 are named constants. The hand rises 26 px and bobs 3 px; the loading tap moves 5 px and turns 3°.
- `src/shell/LiftPanel.tsx`: each step lasts `min(--dur-lift-step-max, --dur-lift-tick-total / steps)`.
- `src/shell/PageStage.tsx`: the leaving film dips 14 px, then drops by 0.9 of the window height; into the morgue the leaving page moves left by 0.35 of the window width; a new film rises from `min(220 px, 0.24 × window height)`; the morgue drawer wall comes from `min(140 px, 0.1 × window width)`. Every transition ends within 700 ms.
- `src/shell/veil.ts`: no veil plays between radiology, lobby and archive, which share one light; `lightChanges(from, to)` decides. Every other Room change plays its veil, scaled so the darkest step is 0.6 opacity, never a blackout. On a Room change the new page fades in from 0 ms while the old page holds, then fades over the end of that fade, so a page is always on screen. Coming back into radiology, lobby or archive, the lights blink at 0.24 s and 0.3 s and the light comes up at 0.36 s. The morgue tube flickers at 0.17 s, 0.22 s, 0.3 s and 0.34 s and comes on at 0.4 s. The darkroom safelight starts at 0.16 s and comes up at 0.36 s. The séance match strikes at 0.2 s, the candles catch at 0.26 s and 0.31 s, and the light comes up at 0.36 s. Tweens with no ease token (the blink dip and back) use GSAP's default.
- `src/film/engine.ts`: the skin film's first sweep starts when the landing sets the beam; the skin then closes for `--dur-film-skin-close`; later passes run every `--dur-film-scan-cycle` and sweep for `--dur-film-scan-sweep` in 30 snapped steps. Lens and turn speeds are scene data, not tokens.

#### GSAP eases

| Token | Value | Use |
|---|---|---|
| `--ease-js-page-leave` | `power3.in` | Leaving film drop and the drawer slide |
| `--ease-js-page-leave-dip` | `power1.out` | Leaving film dip |
| `--ease-js-page-fade-out` | `power1.in` | Leaving page fade on a Room change |
| `--ease-js-page-enter` | `expo.out` | New film and drawer wall entering |
| `--ease-js-page-fade-in` | `power2.out` | New page fade on a Room change |
| `--ease-js-veil-in` | `power2.in` | Veil: lights go out |
| `--ease-js-veil-out` | `power2.out` | Veil: the new light comes up |
| `--ease-js-veil-safelight` | `power1.inOut` | Veil, darkroom: colour change to the safelight |
| `--ease-js-veil-settle` | `power1.out` | Veil, darkroom: the safelight settles |
| `--ease-js-guide-rise` | `power2.out` | Guide: the hand rises |
| `--ease-js-guide-bob` | `sine.inOut` | Guide: pencil bob |
| `--ease-js-guide-mark` | `power2.out` | Guide: strike or tick draws in |
| `--ease-js-guide-tap` | `power2.in` | Guide: loading tap |
| `--ease-js-arrive` | `expo.out` | Paper, jackets and notes arriving: sign-in form, install forms and slip, landing opening and treatment lines, repos jackets, scan failure note, result panel, sheet and entries |
| `--ease-js-pencil` | `power3.out` | A pencil stroke drawing in: sign-in note, landing treatment circles and proof tick, result circles |
| `--ease-js-stamp` | `power4.in` | A rubber stamp landing: sign-in state stamp, install Filed stamp, landing hero stamp |

### Lobby

#### Lobby: used by sign in and install

| Token | Value | Use |
|---|---|---|
| `--dur-lobby-paper` | `600ms` | Sign-in form and install filed slip slide in |
| `--dur-lobby-stamp` | `240ms` | Sign-in state stamp and install Filed stamp land |

#### Sign in and its callback

| Token | Value | Use |
|---|---|---|
| `--dur-sign-in-pencil-fade` | `300ms` | Sign in: the pencil note fades in (GSAP default ease) |
| `--dur-sign-in-pencil-fade-delay` | `500ms` | Sign in: delay before the pencil note fades in |
| `--dur-sign-in-pencil-draw` | `500ms` | Sign in: the pencil arrow draws in |
| `--dur-sign-in-pencil-draw-delay` | `550ms` | Sign in: delay before the pencil arrow draws |
| `--dur-sign-in-stamp-delay` | `350ms` | Sign in: delay before the cancelled or error stamp lands |
| `--dur-callback-move-on` | `2600ms` | Callback: replace the entry with /repos or /install after this |
| `--dur-callback-move-on-reduced` | `1400ms` | Callback: the same wait under Reduced_Motion |
| `--dur-callback-start` | `250ms` | Callback: delay before the wristband timeline starts |
| `--dur-callback-band` | `1400ms` | Callback: the wristband prints out |
| `--dur-callback-line` | `10ms` | Callback: each printed line appears |
| `--dur-callback-line-stagger` | `180ms` | Callback: gap between printed lines |
| `--dur-callback-led` | `120ms` | Callback: one blink of the printer lamp (yoyo, 9 repeats) |
| `--ease-js-callback-band` | `steps(28)` | Callback: the wristband moves in 28 steps |

Named constants in `src/screens/sign-in/timeline.ts`: the printed lines start at 0.2 s into the wristband timeline, and the printer lamp blinks 9 times (yoyo). The sign-in form slides 40 px and turns 4°, using `--dur-lobby-paper` and `--ease-js-arrive`; the state stamp uses `--dur-lobby-stamp` and `--ease-js-stamp`; the pencil arrow uses `--ease-js-pencil`.

#### Install

| Token | Value | Use |
|---|---|---|
| `--dur-install-stamp-delay` | `300ms` | Install: delay before the Filed stamp lands |
| `--dur-install-forms` | `700ms` | Install: the two consent forms slide in |
| `--dur-install-forms-stagger` | `100ms` | Install: gap between the two forms |
| `--dur-install-sign` | `550ms` | Install: the chosen form is signed |
| `--dur-install-continue` | `900ms` | Install: after Continue to GitHub, replace the entry with ?state=installed |
| `--dur-install-continue-reduced` | `200ms` | Install: the same wait under Reduced_Motion |
| `--ease-js-install-sign` | `steps(12)` | Install: the signature writes in 12 steps |

The forms rise 50 px and turn 3° each way, with `--ease-js-arrive`. The filed slip uses `--dur-lobby-paper` and `--ease-js-arrive`; the Filed stamp uses `--dur-lobby-stamp` and `--ease-js-stamp`.

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--dur-how-lamps-delay` | `450ms` | How: wait before the floor lamps strike in turn |
| `--dur-how-lamp` | `320ms` | How: one floor lamp strikes |
| `--dur-how-floor` | `400ms` | How: the floor name lights up |
| `--dur-how-draw` | `900ms` | How: a drawing draws in when its stop is first seen |
| `--dur-how-draw-stagger` | `30ms` | How: gap between the lines of a drawing |
| `--ease-js-how-lamp` | `none` | How: the lamp flickers at an even rate |
| `--ease-js-how-draw` | `power2.out` | How: a line draws in |

### Radiology

#### Radiology: used by two or more radiology screens

| Token | Value | Use |
|---|---|---|
| `--dur-radiology-scan-step` | `30ms` | One step of a stepped scan pass: landing treatments film, result arrival |
| `--ease-js-jaw-open` | `power3.out` | The skull's jaw drops: landing first pass, first fracture on the scan |
| `--ease-js-pop` | `back.out(3)` | Jaw closing (landing, scanning) and the result letters popping in |

#### Landing

| Token | Value | Use |
|---|---|---|
| `--dur-landing-stamp` | `220ms` | Landing opening: the hero Sample_Stamp lands |
| `--dur-landing-hint` | `400ms` | Landing opening: "Look closer." fades in |
| `--dur-landing-jaw-open` | `140ms` | Landing: the jaw drops as the first pass reaches the skull |
| `--dur-landing-jaw-hold` | `300ms` | Landing: the jaw stays open (delay) |
| `--dur-landing-jaw-close` | `450ms` | Landing: the jaw closes |
| `--dur-landing-blink` | `80ms` | Landing: the skull's eyes close |
| `--dur-landing-blink-hold` | `60ms` | Landing: the eyes stay closed (delay) |
| `--dur-landing-blink-open` | `140ms` | Landing: the eyes open (GSAP default ease) |
| `--dur-landing-look-from` | `2600ms` | Landing idle: the skull turns to the copy this long after the scan starts |
| `--dur-landing-look-until` | `6200ms` | Landing idle: the skull turns back at this time |
| `--dur-landing-idle-blink` | `4300ms` | Landing idle: the skull blinks at this time |
| `--dur-landing-rest-blink` | `650ms` | Landing: the pointer rests this long on the skull before it blinks |
| `--dur-landing-tour-start` | `900ms` | Landing touch: the lens tour starts after this |
| `--dur-landing-tour-step` | `2600ms` | Landing touch: time at each tour stop |
| `--dur-landing-tour-settle` | `700ms` | Landing touch: the lens settles this long at a new stop before the skull may blink |
| `--dur-landing-tap-hold` | `4200ms` | Landing touch: a tap holds the lens this long |
| `--dur-landing-treat-circle` | `400ms` | Treatments: each pencil circle draws |
| `--dur-landing-treat-kind` | `400ms` | Treatments: each treatment word writes |
| `--dur-landing-treat-body` | `500ms` | Treatments: each note body rises in |
| `--dur-landing-treat-stagger` | `280ms` | Treatments: gap between the three treatments |
| `--dur-landing-proof-count` | `1800ms` | Proof preview: the ghost aligns and the count runs to 12,408 |
| `--dur-landing-proof-ghost-out` | `250ms` | Proof preview: the ghost exposure fades |
| `--dur-landing-proof-bump` | `70ms` | Proof preview: the frame bumps once (yoyo, 1 repeat) |
| `--dur-landing-proof-set` | `10ms` | Proof preview: the set mark appears |
| `--dur-landing-proof-stroke` | `400ms` | Proof preview: the pencil tick draws |
| `--ease-js-landing-blink` | `power2.in` | Landing: the eyes close |
| `--ease-js-landing-treat-kind` | `steps(8)` | Treatments: the treatment word writes in 8 steps |
| `--ease-js-landing-proof-count` | `steps(24)` | Proof preview: ghost and count move in 24 steps |
| `--ease-js-landing-ghost-out` | `power2.in` | Proof preview: the ghost fades |
| `--ease-js-landing-proof-bump` | `power2.out` | Proof preview: the frame bump |

Named constants in `src/screens/landing/timeline.ts`. The opening, with `--ease-js-arrive` as its default ease: lit at 0.1 s, dimmed at 0.17 s, lit again at 0.26 s, the film snaps to 35%, 70% and 100% at 0.36 s, 0.48 s and 0.6 s, the stamp lands at 0.7 s (`--dur-landing-stamp`, `--ease-js-stamp`), the scan starts at 0.75 s, and "Look closer." fades in at 1.5 s. The jaw uses `--ease-js-jaw-open` and `--ease-js-pop`. The treatments: 24 scan steps of `--dur-radiology-scan-step` from 0 s, the circles at 0.7 s (`--ease-js-pencil`), the treatment words at 0.85 s and the note bodies at 1.0 s (`--ease-js-arrive`), played once at 72% of the viewport. The proof preview: ghost and count from 0.3 s, the ghost fades at 2.0 s, the frame bumps at 2.1 s, the set mark and the pencil tick (`--ease-js-pencil`) at 2.15 s, and a redraw at 2.5 s, played once at 70% of the viewport.

#### Repos

| Token | Value | Use |
|---|---|---|
| `--dur-repos-loading` | `900ms` | Repos: the loading state on the first visit of a page load |
| `--dur-repos-jackets` | `600ms` | Repos: each jacket and its film rise in |
| `--dur-repos-jackets-stagger` | `70ms` | Repos: gap between jackets |
| `--dur-repos-films-delay` | `150ms` | Repos: delay before the films rise in their jackets |

The jackets rise 120 px and their films 40 px, with `--ease-js-arrive`.

#### Scanning

| Token | Value | Use |
|---|---|---|
| `--ease-spin` | `linear` | Spinner on the running scan step |
| `--dur-scan` | `4800ms` | Scanning: the whole exposure; each of the five steps is done at its fifth |
| `--dur-scan-jaw-open` | `160ms` | Scanning: the jaw opens 0.42 rad at the first fracture |
| `--dur-scan-jaw-hold` | `350ms` | Scanning: the jaw stays open (delay) |
| `--dur-scan-jaw-close` | `500ms` | Scanning: the jaw closes |
| `--dur-scan-done-after` | `100ms` | Scanning: the film is ready this long after the exposure ends |
| `--dur-scan-done-wait` | `1100ms` | Scanning: wait before the Result_Screen |
| `--dur-scan-done-wait-reduced` | `1600ms` | Scanning: the same wait under Reduced_Motion |
| `--dur-scan-left-toast` | `2400ms` | Scanning: the Toast after leaving early (toastLater) |
| `--dur-scan-rate-limit` | `120000ms` | Scanning rate-limited: the countdown starts at 2:00 |
| `--dur-scan-countdown-tick` | `1000ms` | Scanning rate-limited: one countdown tick |
| `--dur-scan-fail-in` | `500ms` | Scanning failure: each part of the note rises in |
| `--dur-scan-fail-stagger` | `70ms` | Scanning failure: gap between the parts |
| `--ease-js-scan` | `none` | Scanning: bones appear at an even rate |
| `--ease-js-scan-counter` | `steps(60)` | Scanning: the package counter moves in 60 steps |

Named constants in `src/screens/scanning/timeline.ts`: the jaw opens 0.42 rad, using `--ease-js-jaw-open` and then `--ease-js-pop`. Step `i` is done at `i / 5` of `--dur-scan`. The failure note parts rise 18 px with `--ease-js-arrive`.

#### Result

| Token | Value | Use |
|---|---|---|
| `--dur-result-panel` | `500ms` | Result: the lightbox panel slides down |
| `--dur-result-circle` | `400ms` | Result: each fracture circle draws |
| `--dur-result-letter` | `300ms` | Result: each fracture letter pops in |
| `--dur-result-mark-stagger` | `200ms` | Result: gap between circles, and between letters |
| `--dur-result-sheet` | `550ms` | Result: the report sheet slides in |
| `--dur-result-entry` | `500ms` | Result: each entry rises in |
| `--dur-result-entry-stagger` | `120ms` | Result: gap between entries |
| `--dur-result-tip` | `2600ms` | Result touch: a bone name shows this long after a tap |

Named constants in `src/screens/result/timeline.ts`: the panel at 0 s (slides 6% of its height, `--ease-js-arrive`), 22 scan steps of `--dur-radiology-scan-step` from 0.15 s, the sheet at 0.1 s (40 px, `--ease-js-arrive`), the entries at 0.35 s (30 px, `--ease-js-arrive`), the circles at 0.8 s (`--ease-js-pencil`), the letters at 0.95 s (`--ease-js-pop`), and the auto scan again at 1.0 s. The loading note changes after `--dur-wait-long`.

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--dur-nf-lights-out` | `80ms` | Not found: the lights come back after the first dark |
| `--dur-nf-flicker` | `50ms` | Not found: the lights dip |
| `--dur-nf-flicker-back` | `60ms` | Not found: the lights return after the dip |
| `--dur-nf-beam-hop` | `420ms` | Not found: the torch moves between stops |
| `--dur-nf-beam-land` | `700ms` | Not found: the torch moves to the empty film |
| `--dur-nf-beam-widen` | `300ms` | Not found: the beam widens on the empty film |
| `--ease-js-nf-beam` | `sine.inOut` | Not found: the torch moves |
| `--ease-js-nf-widen` | `power2.out` | Not found: the beam widens |

### Archive

#### Afterlife screens

| Token | Value | Use |
|---|---|---|
| `--dur-archive-films` | `500ms` | Afterlife: each film is clipped up onto the wall |
| `--dur-archive-films-stagger` | `60ms` | Afterlife: gap between films |
| `--dur-archive-films-delay` | `100ms` | Afterlife: delay before the first film |

### Morgue

#### Morgue: package, revive and live

| Token | Value | Use |
|---|---|---|
| `--dur-0` | `0ms` | CSS duration |
| `--dur-600` | `600ms` | CSS duration |
| `--dur-1100` | `1100ms` | CSS duration |
| `--dur-2300` | `2300ms` | CSS duration |
| `--dur-900` | `900ms` | CSS duration |
| `--dur-package-tag-swing` | `2600ms` | Package: the toe tag swings in |
| `--ease-js-package-tag-swing` | `elastic.out(1, 0.22)` | Package: the toe tag swing |
| `--dur-package-scroll-wait` | `1700ms` | Package, stacked layout: wait before the circled button scrolls into view |
| `--dur-package-twitch-wait` | `4600ms` | Package: the sheet twitches once this long after the drawer opens |
| `--dur-package-sheet` | `600ms` | Package and revive: the clipboard sheet drops in |
| `--dur-package-sheet-delay` | `150ms` | Package and revive: delay before the clipboard drops in |
| `--dur-package-fix` | `400ms` | Package: each fix row and its tick draw in |
| `--dur-package-fix-stagger` | `90ms` | Package: gap between the fix rows |
| `--dur-package-fix-delay` | `450ms` | Package: delay before the fix rows rise |
| `--dur-package-tick-delay` | `950ms` | Package: delay before the pencil tick draws |
| `--dur-package-rec` | `450ms` | Package: the recommended circle draws |
| `--dur-package-rec-delay` | `1050ms` | Package: delay before the recommended circle draws |
| `--dur-package-wall` | `620ms` | Package scene: the drawer wall slides away |
| `--dur-package-light` | `180ms` | Package scene: the tube light comes on |
| `--dur-package-slide` | `1050ms` | Package scene: the drawer slides out |
| `--dur-package-slide-settle` | `120ms` | Package scene: the drawer settles at the end of its slide |
| `--dur-package-slide-short` | `800ms` | Package scene: a drawer slide with no duration given |
| `--dur-package-breathe` | `1600ms` | Package scene: the sheet breathes in or out |
| `--dur-package-download-release` | `1000ms` | Package: the patch file link is released this long after the download |
| `--ease-js-package-draw` | `power2.out` | Package, revive: strokes, counts and the tube light |
| `--ease-js-package-slide` | `power3.inOut` | Package scene: the drawer slide |
| `--ease-js-package-breathe` | `sine.inOut` | Package scene: the sheet breathes |
| `--dur-revive-start` | `500ms` | Live: delay before the check counters start |
| `--dur-revive-record` | `2400ms` | Live: the recorded-calls counter runs to 12,408 |
| `--dur-revive-match` | `1800ms` | Live: the matching-calls counter runs to 12,408 |
| `--dur-revive-result` | `500ms` | Live: the result sheet rises in |
| `--ease-js-revive-count` | `power1.inOut` | Live: the recorded-calls counter |

### Seance

#### Seance: soul

| Token | Value | Use |
|---|---|---|
| `--dur-soul-first-ask` | `1500ms` | Soul: wait before the first ledger line is asked |
| `--dur-soul-idle-hello` | `12000ms` | Soul: idle time before the planchette spells HELLO |
| `--dur-soul-hello-poll` | `1000ms` | Soul: how often the idle time is checked |
| `--dur-soul-hello-rest` | `900ms` | Soul: wait after HELLO before the planchette returns to rest |
| `--dur-soul-wander` | `2400ms` | Soul, touch: the idle planchette moves on its own this often |
| `--dur-soul-book` | `600ms` | Soul: the ledger book slides in |
| `--dur-soul-book-delay` | `100ms` | Soul: delay before the ledger book slides in |
| `--dur-soul-row` | `350ms` | Soul: each ledger row slides in |
| `--dur-soul-row-stagger` | `50ms` | Soul: gap between ledger rows |
| `--dur-soul-row-delay` | `350ms` | Soul: delay before the ledger rows slide in |
| `--dur-soul-candle` | `500ms` | Soul scene: each candle catches |
| `--dur-soul-glide-base` | `320ms` | Soul scene: shortest glide of the planchette between letters |
| `--dur-soul-glide-max` | `550ms` | Soul scene: longest extra time added to a glide, for the longest distance |
| `--dur-soul-loop-out` | `200ms` | Soul scene: the planchette loops off a repeated letter |
| `--dur-soul-loop-back` | `220ms` | Soul scene: the planchette loops back onto a repeated letter |
| `--dur-soul-wobble` | `70ms` | Soul scene: the planchette wobbles as it settles on a letter |
| `--dur-soul-pause` | `200ms` | Soul scene: pause on a letter before the next |
| `--dur-soul-pause-last` | `100ms` | Soul scene: pause on the last letter |
| `--ease-js-soul-candle` | `power2.out` | Soul scene: a candle catches, and the planchette loops back |
| `--ease-js-soul-loop` | `power1.inOut` | Soul scene: the loop off a repeated letter |
| `--ease-js-soul-glide` | `power2.inOut` | Soul scene: the glide between letters |
| `--ease-js-soul-yaw-out` | `sine.out` | Soul scene: the planchette turns towards its target |
| `--ease-js-soul-yaw-in` | `sine.in` | Soul scene: the planchette turns back |
| `--ease-js-soul-wobble` | `sine.inOut` | Soul scene: the settle wobble |

### Darkroom

#### Darkroom: proof

| Token | Value | Use |
|---|---|---|
| `--dur-proof-shake` | `450ms` | Proof scene: the plate shakes when a check fails |
| `--dur-proof-face-in` | `500ms` | Proof scene: the face on the failed plate appears |
| `--dur-proof-face-out` | `900ms` | Proof scene: the face on the failed plate fades |
| `--dur-proof-face-hold` | `350ms` | Proof scene: the face stays this long |
| `--dur-proof-start` | `700ms` | Proof: delay before the plate develops |
| `--dur-proof-develop` | `2200ms` | Proof: the plate develops when every call matches |
| `--dur-proof-develop-fail` | `2600ms` | Proof: the plate develops when one call differs |
| `--dur-proof-ghost-out` | `300ms` | Proof: the ghost exposure fades |
| `--dur-proof-note` | `600ms` | Proof: the pencil note writes in |
| `--dur-proof-note-delay` | `250ms` | Proof: delay before the pencil note writes in |
| `--ease-js-proof-in` | `power2.in` | Proof: the ghost and the face fade |
| `--ease-js-proof-out` | `power2.out` | Proof: the face fades out |
| `--ease-js-proof-note` | `steps(14)` | Proof: the pencil note writes in 14 steps |

