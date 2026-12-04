// Small edits to package.json text that keep the user's formatting: only the changed values and
// the new members are written, so a revive's diff shows the lines it changed and nothing else.

interface Member {
  key: string;
  valueStart: number;
  valueEnd: number;
  value: Node;
}

type Node = { kind: "object"; start: number; end: number; members: Member[] } | { kind: "other"; start: number; end: number };

class Parser {
  pos = 0;
  constructor(private readonly text: string) {}

  private ws(): void {
    while (this.pos < this.text.length && " \t\r\n".includes(this.text[this.pos] ?? "")) this.pos++;
  }

  private fail(): never {
    throw new SyntaxError(`package.json: unexpected text at ${this.pos}`);
  }

  private string(): string {
    const start = this.pos;
    this.pos++; // opening quote
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos];
      if (ch === "\\") this.pos += 2;
      else if (ch === '"') {
        this.pos++;
        return JSON.parse(this.text.slice(start, this.pos)) as string;
      } else this.pos++;
    }
    return this.fail();
  }

  value(): Node {
    this.ws();
    const start = this.pos;
    const ch = this.text[this.pos];
    if (ch === "{") {
      this.pos++;
      const members: Member[] = [];
      this.ws();
      if (this.text[this.pos] === "}") {
        this.pos++;
        return { kind: "object", start, end: this.pos, members };
      }
      for (;;) {
        this.ws();
        if (this.text[this.pos] !== '"') this.fail();
        const key = this.string();
        this.ws();
        if (this.text[this.pos] !== ":") this.fail();
        this.pos++;
        const value = this.value();
        members.push({ key, valueStart: value.start, valueEnd: value.end, value });
        this.ws();
        if (this.text[this.pos] === ",") {
          this.pos++;
          continue;
        }
        if (this.text[this.pos] === "}") {
          this.pos++;
          return { kind: "object", start, end: this.pos, members };
        }
        this.fail();
      }
    }
    if (ch === "[") {
      this.pos++;
      this.ws();
      if (this.text[this.pos] === "]") {
        this.pos++;
        return { kind: "other", start, end: this.pos };
      }
      for (;;) {
        this.value();
        this.ws();
        if (this.text[this.pos] === ",") {
          this.pos++;
          continue;
        }
        if (this.text[this.pos] === "]") {
          this.pos++;
          return { kind: "other", start, end: this.pos };
        }
        this.fail();
      }
    }
    if (ch === '"') {
      this.string();
      return { kind: "other", start, end: this.pos };
    }
    const literal = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(this.text.slice(this.pos));
    if (literal === null) this.fail();
    this.pos += literal[0].length;
    return { kind: "other", start, end: this.pos };
  }
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

function lineIndent(text: string, pos: number): string {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? "";
}

/**
 * Points `name` at `spec` in package.json text: the override (added when missing) and any direct
 * entry in dependencies, devDependencies or optionalDependencies. Everything else is kept byte for byte.
 */
export function pointPackageAt(text: string, name: string, spec: string): string {
  const parser = new Parser(text);
  const root = parser.value();
  if (root.kind !== "object") throw new SyntaxError("package.json is not a JSON object");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const first = root.members[0];
  const indent = first !== undefined ? lineIndent(text, first.valueStart) : "  ";
  // The step one level in, worked out from the root members' own indent.
  const step = indent === "" ? "  " : indent;
  const quoted = JSON.stringify(spec);
  const edits: Edit[] = [];

  for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
    const section = root.members.find((m) => m.key === field)?.value;
    if (section?.kind !== "object") continue;
    const entry = section.members.find((m) => m.key === name);
    if (entry !== undefined) edits.push({ start: entry.valueStart, end: entry.valueEnd, text: quoted });
  }

  const member = `${JSON.stringify(name)}: ${quoted}`;
  const overrides = root.members.find((m) => m.key === "overrides");
  if (overrides === undefined) {
    const last = root.members[root.members.length - 1];
    const block = `"overrides": {${eol}${indent}${step}${member}${eol}${indent}}`;
    if (last === undefined) edits.push({ start: root.start, end: root.end, text: `{${eol}${step}${block}${eol}}` });
    else edits.push({ start: last.valueEnd, end: last.valueEnd, text: `,${eol}${indent}${block}` });
  } else if (overrides.value.kind !== "object") {
    throw new SyntaxError('package.json "overrides" is not an object');
  } else {
    const entry = overrides.value.members.find((m) => m.key === name);
    const last = overrides.value.members[overrides.value.members.length - 1];
    if (entry !== undefined) edits.push({ start: entry.valueStart, end: entry.valueEnd, text: quoted });
    else if (last !== undefined) edits.push({ start: last.valueEnd, end: last.valueEnd, text: `,${eol}${lineIndent(text, last.valueStart)}${member}` });
    else edits.push({ start: overrides.value.start, end: overrides.value.end, text: `{${eol}${indent}${step}${member}${eol}${indent}}` });
  }

  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}
