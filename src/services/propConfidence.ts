const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function propConfidence(base: number, indicators: readonly (readonly [number | undefined, number])[]) {
  return clamp(indicators.reduce((score, [value, weight]) =>
    value !== undefined && Number.isFinite(value) ? score + weight * (clamp(value) - base) : score, base));
}
