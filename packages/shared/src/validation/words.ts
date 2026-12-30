export interface Word {
  raw: string;
  key: string;
}

const APOSTROPHES = /[’‘ʼ`]/g;

export function toNameKey(name: string): string {
  return name.normalize("NFC").replace(APOSTROPHES, "'").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Spaces, dashes and ellipses separate words; hyphens and apostrophes stay inside a word. */
export function splitWords(text: string): Word[] {
  return text
    .normalize("NFC")
    .replace(APOSTROPHES, "'")
    .split(/(?:\s|[—–…]|-{2,}|\.{2,})+/u)
    .map((raw) => ({
      raw,
      key: raw.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""),
    }))
    .filter((word) => word.key !== "");
}

export const formatNumber = (value: number) => String(value).replace(".", ",");

const SHORT_LENGTH = 200;

export function shorten(text: string): string {
  if (text.length <= SHORT_LENGTH) return text;
  return `${text.slice(0, SHORT_LENGTH).replace(/\s+\S*$/, "")}…`;
}

export function countWords(text: string): number {
  return splitWords(text).length;
}

export function maxWords(durationSec: number, wordsPerSecond: number): number {
  // The epsilon guards against products like 2.9999999999999996.
  return Math.max(0, Math.floor(durationSec * wordsPerSecond + 1e-9));
}
