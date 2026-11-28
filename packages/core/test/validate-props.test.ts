// Property tests for the Format_Validator's cross-field rules (design, Correctness Properties).
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { canonicalJson, sha256Hex, soulChecksum, type JsonValue } from "../src/checksum.js";
import type { AdvisoryResult, GrowthClass, ProofReport, TimedInput } from "../src/report.js";
import { REASON_KINDS_BY_SOURCE, type DataSource, type ScanResult } from "../src/scan.js";
import type { NotProvableEntry, SoulCall, SoulDocument } from "../src/soul.js";
import type { TaggedValue } from "../src/tagged.js";
import { validateProofReport, validateScanResult, validateSoul } from "../src/validate.js";
import { arbitraryProofReport, arbitraryScanResult, arbitrarySoul, type ProofReportBreak } from "./arbitraries.js";

// Property 27

// The statements of Property 27, computed from the report alone, without the validator.
// Each entry names the statement that does not hold, so a failure shows which one.
function brokenStatements(r: ProofReport): string[] {
  const out: string[] = [];
  const atMost = (label: string, matched: number, run: number): void => {
    if (matched > run) out.push(`matched count ${label}`);
  };
  r.souls.forEach((s, i) => atMost(`souls/${String(i)}`, s.matched, s.replayed));
  atMost("recorded", r.totals.recordedMatched, r.totals.recordedReplayed);
  atMost("variants", r.totals.variantsMatched, r.totals.variantsRun);
  r.advisories.forEach((a, i) => atMost(`advisories/${String(i)}`, a.attackInputsSafe, a.attackInputsRun));
  if (r.nodeCompat !== undefined) {
    atMost("nodeCompat current", r.nodeCompat.currentMatched, r.nodeCompat.currentReplayed);
    atMost("nodeCompat next", r.nodeCompat.nextMatched, r.nodeCompat.nextReplayed);
  }
  if (r.mutation.mutantsCaught !== undefined && r.mutation.mutantsRun !== undefined) {
    atMost("mutation", r.mutation.mutantsCaught, r.mutation.mutantsRun);
  }
  if (sha256Hex(r.seed.value) !== r.seed.commitment) out.push("seed commitment");

  const timed = (a: AdvisoryResult): TimedInput[] => [...(a.attackTimings ?? []), ...(a.slowCases ?? [])];
  r.advisories.forEach((a, i) => {
    const slowInput = a.slowInput === true || a.attackTimings !== undefined || a.slowCases !== undefined;
    const tol = a.timingTolerance;
    if (slowInput && !(typeof tol === "number" && Number.isFinite(tol) && tol >= 1)) out.push(`tolerance advisories/${String(i)}`);
    if (a.status === "pass") {
      if (timed(a).some((t) => t.growth === "exponential")) out.push(`exponential in pass advisories/${String(i)}`);
      const factor = tol ?? Number.NaN;
      if ((a.slowCases ?? []).some((c) => !(c.newMs <= c.oldMs * factor))) out.push(`slow case advisories/${String(i)}`);
    }
  });

  if (r.verdict === "pass") {
    if (r.failures.length > 0) out.push("pass with failure");
    if (r.safety.some((s) => s.status === "fail")) out.push("pass with failed safety check");
    if (r.safety.some((s) => s.status === "not run")) out.push("pass with safety check not run");
    if (r.advisories.some((a) => a.status === "fail")) out.push("pass with failed advisory");
    if (r.totals.recordedReplayed !== r.totals.recordedMatched) out.push("pass with unmatched totals");
    if (r.mutation.weakProof) out.push("pass with weak proof");
    if (r.advisories.some((a) => timed(a).some((t) => t.growth === "exponential"))) out.push("pass with exponential growth");
  }
  return out;
}

// Rules the generator can break that Property 27 does not state (20.9 and 18.2).
// Reports that break them must still be rejected.
const OUTSIDE_PROPERTY: ReadonlySet<ProofReportBreak> = new Set(["not-applicable-without-detail", "bad-project-id"]);

const GROWTHS: readonly GrowthClass[] = ["exponential", "polynomial", "none"];

// Sets every `oldGrowth` in the report from `picks`, leaving every other field as it was.
function withOldGrowth(base: ProofReport, picks: readonly number[]): ProofReport {
  const r = structuredClone(base);
  let k = 0;
  for (const a of r.advisories) {
    for (const t of [...(a.attackTimings ?? []), ...(a.slowCases ?? [])]) {
      t.oldGrowth = GROWTHS[(picks[k % Math.max(picks.length, 1)] ?? k) % GROWTHS.length] as GrowthClass;
      k += 1;
    }
  }
  return r;
}

describe("Format_Validator proof report rules", () => {
  test("Property 27: A pass verdict implies a consistent report", () => {
    // Feature: core-contracts, Property 27: For all Proof_Reports the validator accepts, every matched count is at most its run or replayed count and the seed's sha256 equals its commitment; every slow-input advisory holds a timingTolerance that is a finite number of at least 1; every advisory with status pass holds no attack input or Slow_Case whose new-version growth is exponential, and no Slow_Case for which newMs <= oldMs * timingTolerance is false; when the verdict is pass, the report also holds no failure entry, no safety check with status fail or not run, no advisory with status fail, equal totals of recorded calls replayed and matched, no set weakProof flag, and no attack input or Slow_Case whose growth is exponential. oldGrowth never changes whether a report is accepted.
    fc.assert(
      fc.property(arbitraryProofReport, fc.array(fc.nat(), { minLength: 1, maxLength: 8 }), ({ report, breaks }, picks) => {
        const result = validateProofReport(report);
        const broken = brokenStatements(report);

        // A report that keeps every rule is accepted, and every statement holds for it.
        // A report that breaks one rule is rejected.
        expect(result.valid).toBe(breaks === null);
        if (result.valid) expect(broken).toEqual([]);
        else expect(result.errors.length).toBeGreaterThan(0);
        // The test's own reading agrees with the generator: a broken rule the property
        // states shows up as a broken statement.
        if (breaks !== null && !OUTSIDE_PROPERTY.has(breaks)) expect(broken.length).toBeGreaterThan(0);

        // Changing only oldGrowth changes neither the result nor its errors.
        expect(validateProofReport(withOldGrowth(report, picks))).toEqual(result);
      }),
      { numRuns: 1000 },
    );
  });
});

// Property 28

type MarkerKind = "unsupported" | "redacted";

// The reasons that cover each marker, as Requirements 11.6 and 11.10 state them.
const COVERING: Record<MarkerKind, readonly string[]> = {
  unsupported: ["unsupported", "depth-limit", "read-threw", "proxy"],
  redacted: ["redacted"],
};
const ALL_REASONS = [
  "unsupported", "redacted", "unfinished-call", "no-integrity", "mocked", "depth-limit", "read-threw", "proxy",
] as const;

// Where the marker goes: in place of the value, inside an array, behind a tableRef, or behind
// a tableRef to an entry that itself holds a tableRef.
type Placement = "direct" | "nested" | "table" | "table-chain";
// What Not_Provable_Entry the injection adds: none, one that covers the marker at its call,
// one at its call with a reason that does not cover it, or one that covers it at another call.
type EntryChoice = "none" | "matching" | "wrong-reason" | "wrong-call";

interface Injection {
  readonly marker: MarkerKind;
  readonly call: number;
  readonly slot: number;
  readonly placement: Placement;
  readonly entry: EntryChoice;
  readonly pick: number;
}

const injectionArb: fc.Arbitrary<Injection> = fc.record({
  marker: fc.constantFrom<MarkerKind>("unsupported", "redacted"),
  call: fc.nat(),
  slot: fc.nat(),
  placement: fc.constantFrom<Placement>("direct", "nested", "table", "table-chain"),
  entry: fc.constantFrom<EntryChoice>("none", "matching", "matching", "wrong-reason", "wrong-call"),
  pick: fc.nat(),
});

function markerValue(kind: MarkerKind): TaggedValue {
  return kind === "unsupported"
    ? { t: "unsupported", v: "WeakMap" }
    : { t: "redacted", typeName: "KeyObject", reason: "secret key material" };
}

// Adds `value` to the Value_Table under its content key and returns a tableRef to it.
function intern(soul: SoulDocument, value: TaggedValue): TaggedValue {
  const key = sha256Hex(canonicalJson(value as unknown as JsonValue));
  soul.valueTable[key] = value;
  return { t: "tableRef", key };
}

// The places in a call that hold one Tagged_Value.
interface Slot {
  readonly get: () => TaggedValue;
  readonly set: (value: TaggedValue) => void;
}

function slotsOf(call: SoulCall): Slot[] {
  const args = call.args;
  const slots: Slot[] = args.map((_, i) => ({ get: () => args[i] as TaggedValue, set: (value) => (args[i] = value) }));
  if (call.result !== undefined) slots.push({ get: () => call.result as TaggedValue, set: (value) => (call.result = value) });
  if (call.thrown !== undefined) slots.push({ get: () => call.thrown as TaggedValue, set: (value) => (call.thrown = value) });
  for (const field of ["stateBefore", "stateAfter"] as const) {
    const state = call[field];
    if (state === undefined) continue;
    for (const member of Object.keys(state)) {
      slots.push({ get: () => state[member] as TaggedValue, set: (value) => (state[member] = value) });
    }
  }
  return slots;
}

interface Planted {
  readonly soul: SoulDocument;
  // The Call_Positions of the calls that hold each marker.
  readonly holders: Record<MarkerKind, Set<number>>;
}

function plant(base: SoulDocument, injections: readonly Injection[]): Planted {
  const soul = structuredClone(base);
  const holders: Record<MarkerKind, Set<number>> = { unsupported: new Set(), redacted: new Set() };
  // Every soul from `arbitrarySoul` starts with a construct call that has arguments, so this is never empty.
  const eligible = soul.calls.flatMap((call, i) => (slotsOf(call).length > 0 ? [i] : []));
  const notProvable = soul.notProvable;
  // Slots that already hold an injected marker. A later injection keeps the value there, so no marker is lost.
  const taken = new Set<string>();

  for (const inj of injections) {
    const position = eligible[inj.call % eligible.length] ?? 0;
    const slots = slotsOf(soul.calls[position] as SoulCall);
    const index = inj.slot % slots.length;
    const slot = slots[index] as Slot;
    const slotKey = `${String(position)}:${String(index)}`;
    const marker = markerValue(inj.marker);
    const current = slot.get();
    let value: TaggedValue;
    switch (inj.placement) {
      case "direct":
        value = taken.has(slotKey) ? { t: "array", v: [current, marker] } : marker;
        break;
      case "nested":
        value = { t: "array", v: [current, marker] };
        break;
      case "table":
        value = intern(soul, { t: "array", v: [current, marker] });
        break;
      case "table-chain":
        value = intern(soul, { t: "array", v: [current, intern(soul, { t: "set", v: [marker] })] });
        break;
    }
    slot.set(value);
    taken.add(slotKey);
    holders[inj.marker].add(position);

    const covering = COVERING[inj.marker];
    const other = ALL_REASONS.filter((r) => !covering.includes(r));
    const detail = "the recorder could not capture this value faithfully";
    switch (inj.entry) {
      case "none":
        break;
      case "matching":
        notProvable.push({ call: position, reason: covering[inj.pick % covering.length] as NotProvableEntry["reason"], detail });
        break;
      case "wrong-reason":
        notProvable.push({ call: position, reason: other[inj.pick % other.length] as NotProvableEntry["reason"], detail });
        break;
      case "wrong-call":
        if (soul.calls.length > 1) {
          const elsewhere = (position + 1 + (inj.pick % (soul.calls.length - 1))) % soul.calls.length;
          notProvable.push({ call: elsewhere, reason: covering[inj.pick % covering.length] as NotProvableEntry["reason"], detail });
        }
        break;
    }
  }
  soul.checksum = soulChecksum(soul);
  return { soul, holders };
}

// The pointers of the calls the validator must reject: those holding a marker with no covering entry.
function uncovered({ soul, holders }: Planted): string[] {
  const reasonsAt = new Map<number, Set<string>>();
  for (const entry of soul.notProvable) {
    if (entry.call === undefined) continue;
    const set = reasonsAt.get(entry.call) ?? new Set<string>();
    set.add(entry.reason);
    reasonsAt.set(entry.call, set);
  }
  const out = new Set<string>();
  for (const kind of ["unsupported", "redacted"] as const) {
    for (const position of holders[kind]) {
      const reasons = reasonsAt.get(position) ?? new Set<string>();
      if (!COVERING[kind].some((r) => reasons.has(r))) out.add(`/calls/${String(position)}`);
    }
  }
  return [...out].sort();
}

describe("Format_Validator soul rules", () => {
  test("Property 28: Unsupported or redacted calls are marked not provable", () => {
    // Feature: core-contracts, Property 28: For all Soul_Documents the validator accepts, every Soul_Call holding an Unsupported_Marker or a Redacted_Marker has a matching Not_Provable_Entry.
    fc.assert(
      fc.property(arbitrarySoul, fc.array(injectionArb, { maxLength: 4 }), (base, injections) => {
        const planted = plant(base, injections);
        const missing = uncovered(planted);
        const { valid, errors } = validateSoul(planted.soul);
        expect(valid).toBe(missing.length === 0);
        // Every error is a marker error, and it names exactly the calls with no covering entry.
        for (const error of errors) expect(error.message).toMatch(/^holds an? (Unsupported|Redacted)_Marker, so it needs/u);
        expect([...new Set(errors.map((e) => e.pointer))].sort()).toEqual(missing);
      }),
      { numRuns: 1000 },
    );
  });
});

// Property 29

describe("Format_Validator scan result rules", () => {
  test("Property 29: A lone replaceable reason is rejected", () => {
    // Feature: core-contracts, Property 29: For all Scan_Results, a Dead_Entry whose only Dead_Reason is `replaceable` makes the validator reject the result with a message naming the entry.
    fc.assert(
      fc.property(arbitraryScanResult, ({ result, loneReplaceable }) => {
        // The entries with only `replaceable`, read from the result itself, agree with the generator.
        const lone = result.dead.flatMap((e, i) => (e.reasons.every((r) => r.kind === "replaceable") ? [{ name: e.name, i }] : []));
        expect(lone.map((e) => e.name)).toEqual(loneReplaceable);

        const { valid, errors } = validateScanResult(result);
        expect(valid).toBe(lone.length === 0);
        // Each lone entry has an error at its reasons that names it.
        for (const { name, i } of lone) {
          const pointer = `/dead/${String(i)}/reasons`;
          expect(errors.some((e) => e.pointer === pointer && e.message.includes(JSON.stringify(name)) && e.message.includes('"replaceable"'))).toBe(true);
        }
        // The generator breaks no other rule, so every error is a lone-replaceable error.
        expect([...new Set(errors.map((e) => e.pointer))].sort()).toEqual(lone.map(({ i }) => `/dead/${String(i)}/reasons`).sort());
      }),
      { numRuns: 1000 },
    );
  });
});
// Property 31

// Extra Not_Checked_Entries for a valid result: each names a dead package or one that is not
// dead, and any source. They hold only kinds of their own source, so 21.16 still holds.
const extraNotCheckedArb = fc.array(
  fc.record({ target: fc.oneof(fc.constant("chalk"), fc.nat()), source: fc.constantFrom(...(Object.keys(REASON_KINDS_BY_SOURCE) as DataSource[])) }),
  { maxLength: 4 },
);

describe("Format_Validator not checked rule", () => {
  test("Property 31: Not checked sources give no reasons", () => {
    // Feature: core-contracts, Property 31: For all Scan_Results, validateScanResult reports a breach exactly when some Not_Checked_Entry names a package p and a source s and the Dead_Entry for p holds a Dead_Reason whose kind is in REASON_KINDS_BY_SOURCE[s]. Each breach gives one error whose pointer is that Dead_Reason and whose message names the Dead_Entry, the kind and the source.
    let broken = 0;
    let keptNearMiss = 0;
    fc.assert(
      fc.property(
        arbitraryScanResult.filter((draw) => draw.loneReplaceable.length === 0),
        extraNotCheckedArb,
        ({ result }, extra) => {
          const added = extra.map(({ target, source }) => ({
            package: typeof target === "number" && result.dead.length > 0 ? (result.dead[target % result.dead.length]?.name ?? "chalk") : "chalk",
            source,
            reasonKinds: [...REASON_KINDS_BY_SOURCE[source]],
          }));
          const doc: ScanResult = { ...result, notChecked: [...result.notChecked, ...added] };
          // The breaches, worked out from the result alone: one per Dead_Reason and source.
          const expected: { pointer: string; name: string; kind: string; source: string }[] = [];
          doc.dead.forEach((entry, i) => {
            const named = new Set(doc.notChecked.filter((n) => n.package === entry.name).map((n) => n.source));
            entry.reasons.forEach((reason, j) => {
              for (const source of named) {
                if ((REASON_KINDS_BY_SOURCE[source] as readonly string[]).includes(reason.kind)) {
                  expected.push({ pointer: `/dead/${String(i)}/reasons/${String(j)}`, name: entry.name, kind: reason.kind, source });
                }
              }
            });
          });
          const { valid, errors } = validateScanResult(doc);
          expect(valid).toBe(expected.length === 0);
          // The draw breaks no other rule, so every error is a breach of this one.
          expect(errors).toHaveLength(expected.length);
          for (const b of expected) {
            const hits = errors.filter(
              (e) =>
                e.pointer === b.pointer &&
                e.message.includes(JSON.stringify(b.name)) &&
                e.message.includes(JSON.stringify(b.kind)) &&
                e.message.includes(`Data_Source ${JSON.stringify(b.source)}`),
            );
            expect(hits).toHaveLength(1);
          }
          if (expected.length > 0) broken++;
          // A valid result that still names a dead package in a Not_Checked_Entry.
          if (expected.length === 0 && doc.notChecked.some((n) => doc.dead.some((e) => e.name === n.package))) keptNearMiss++;
        },
      ),
      { numRuns: 1000 },
    );
    expect(broken).toBeGreaterThan(0);
    expect(keptNearMiss).toBeGreaterThan(0);
  });
});

// Property 32
// Digest length in bytes for each allowed algorithm, written out here so the oracle does not share
// the validator's regex.
const DIGEST_BYTES: Readonly<Record<string, number>> = { sha1: 20, sha256: 32, sha384: 48, sha512: 64 };
const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
// True when `i` is one SRI token: an allowed algorithm, a dash, then base64 of exactly that digest's
// length, with "=" only as the final padding the digest length gives.
function isOneToken(i: string): boolean {
  const dash = i.indexOf("-");
  if (dash < 0) return false;
  const algorithm = i.slice(0, dash);
  // hasOwn, so that "constructor-..." is not read from the prototype.
  if (!Object.hasOwn(DIGEST_BYTES, algorithm)) return false;
  const bytes = DIGEST_BYTES[algorithm] as number;
  const digest = i.slice(dash + 1);
  const padding = (3 - (bytes % 3)) % 3;
  if (digest.length !== Math.ceil(bytes / 3) * 4) return false;
  const body = digest.slice(0, digest.length - padding);
  return [...body].every((c) => BASE64_CHARS.includes(c)) && digest.slice(body.length) === "=".repeat(padding);
}
const base64Run = (length: number): fc.Arbitrary<string> =>
  fc.string({ unit: fc.constantFrom(...BASE64_CHARS), minLength: length, maxLength: length });
const algorithmArb = fc.constantFrom("sha1", "sha256", "sha384", "sha512");
const validTokenArb = algorithmArb.chain((a) => {
  const bytes = DIGEST_BYTES[a] as number;
  const padding = (3 - (bytes % 3)) % 3;
  return base64Run(Math.ceil(bytes / 3) * 4 - padding).map((body) => `${a}-${body}${"=".repeat(padding)}`);
});
const separatorArb = fc.constantFrom(" ", "  ", "\t", "\n", " \t");
// Strings that are one token, near misses of one token, lists of tokens, or anything at all.
const integrityCandidateArb: fc.Arbitrary<string> = fc.oneof(
  validTokenArb,
  // A length near the right one, with or without padding.
  fc
    .tuple(fc.constantFrom("sha1", "sha256", "sha384", "sha512", "sha224", "md5", "SHA512", "sha"), fc.integer({ min: 0, max: 90 }), fc.constantFrom("", "=", "=="))
    .chain(([a, n, pad]) => base64Run(n).map((body) => `${a}-${body}${pad}`)),
  // One valid token with one character swapped, added or removed.
  fc.tuple(validTokenArb, fc.nat(), fc.constantFrom("-", "=", "_", ".", " ", "A", "é")).map(([t, at, c]) => {
    const k = at % (t.length + 1);
    return at % 3 === 0 ? `${t.slice(0, k)}${c}${t.slice(k + 1)}` : at % 3 === 1 ? `${t.slice(0, k)}${c}${t.slice(k)}` : `${t.slice(0, k)}${t.slice(k + 1)}`;
  }),
  // Two or more tokens, as a lockfile may list them.
  fc
    .tuple(fc.array(validTokenArb, { minLength: 2, maxLength: 4 }), separatorArb)
    .map(([tokens, sep]) => tokens.join(sep)),
  // One token with whitespace around it.
  fc.tuple(validTokenArb, separatorArb, fc.boolean()).map(([t, sep, before]) => (before ? `${sep}${t}` : `${t}${sep}`)),
  fc.string(),
);
describe("Format_Validator integrity rule", () => {
  test("Property 32: Integrity is one allowed token", () => {
    // Feature: core-contracts, Property 32: For all strings i, validateSoul accepts a soul whose integrity is i exactly when i is one Subresource Integrity token made with sha1, sha256, sha384 or sha512, with the base64 length and padding of that algorithm's digest. Otherwise, including when i holds two or more tokens, it gives an error at /integrity.
    fc.assert(
      fc.property(arbitrarySoul, integrityCandidateArb, (base, integrity) => {
        const { valid, errors } = validateSoul({ ...base, integrity });
        const expected = isOneToken(integrity);
        expect(valid).toBe(expected);
        // arbitrarySoul breaks no other rule, so a rejection is exactly one error at /integrity.
        if (!expected) expect(errors.map((e) => e.pointer)).toEqual(["/integrity"]);
        if (/\S\s+\S/u.test(integrity)) expect(errors[0]?.message).toContain("keep only the strongest");
      }),
      { numRuns: 1000 },
    );
  });
});
