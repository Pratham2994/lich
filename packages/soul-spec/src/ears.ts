export interface Clause {
  readonly condition: string;
  readonly behaviour: string;
}

export function current(c: Clause): string {
  return `WHEN ${c.condition} THEN the system ${c.behaviour}`;
}

export function expected(c: Clause): string {
  return `WHEN ${c.condition} THEN the system SHALL ${c.behaviour}`;
}

export function unchanged(c: Clause): string {
  return `WHEN ${c.condition} THEN the system SHALL CONTINUE TO ${c.behaviour}`;
}

// Input text such as advisory summaries can hold newlines; a clause must stay on one line.
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
