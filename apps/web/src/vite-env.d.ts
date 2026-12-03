/// <reference types="vite/client" />

// This font package exports its CSS as "./600" rather than "./600.css", and
// vite/client types only paths ending in .css.
declare module "@fontsource/big-shoulders-display/*";

// A fingerprint of the scan rules (scanner, core, scan API), set in vite.config.ts.
declare const __LICH_BUILD__: string;
