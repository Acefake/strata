export function p95(values: readonly number[]): number {
  if (!values.length || !values.every(Number.isFinite)) throw Error("invalid sample");
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
}
