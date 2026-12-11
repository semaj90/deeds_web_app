export function buggyNumericOrder(values: number[]): number[] {
  // BUG: Array.sort() without a comparator sorts numbers lexicographically.
  return values.sort();
}

export function fixedNumericOrder(values: readonly number[]): number[] {
  // FIX: copy the readonly input and use numeric ordering.
  return [...values].sort((left, right) => left - right);
}
