import { formatNumber } from "@storyboard/shared";

/** Accepts a comma or a dot, whatever the language of the browser. NaN for anything else. */
export function parseNumber(text: string): number {
  const trimmed = text.trim();
  return /^-?\d+([.,]\d+)?$/.test(trimmed) ? Number(trimmed.replace(",", ".")) : Number.NaN;
}

export function stepNumber(text: string, step: number): string {
  const value = parseNumber(text);
  // Without the rounding 0.2 + 0.1 is 0.30000000000000004.
  return Number.isNaN(value) ? text : formatNumber(Number((value + step).toFixed(6)));
}
