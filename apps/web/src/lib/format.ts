// One formatter with a fixed locale, so "1,284" reads the same on every
// device whatever its language setting.
const numbers = new Intl.NumberFormat("en-GB");

export function formatNumber(n: number): string {
  return numbers.format(n);
}
