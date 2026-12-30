import { formatNumber } from "@storyboard/shared";

export function parseNumber(text: string): number {
  const trimmed = text.trim();
  return /^-?\d+([.,]\d+)?$/.test(trimmed) ? Number(trimmed.replace(",", ".")) : Number.NaN;
}

export function stepNumber(text: string, step: number): string {
  const value = parseNumber(text);
  return Number.isNaN(value) ? text : formatNumber(Number((value + step).toFixed(6)));
}
