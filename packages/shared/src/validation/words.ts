export interface Word {
  raw: string;
  /** Normalised for comparison: case, apostrophes and outer punctuation do not matter. */
  key: string;
}

const APOSTROPHES = /[’‘ʼ`]/g;

/** The same for every way to write a name: case, apostrophes and spaces do not matter. */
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

/** For a message to the user: "2,5". */
export const formatNumber = (value: number) => String(value).replace(".", ",");

const SHORT_LENGTH = 200;

/** For a message to the user. Cuts between words. */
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
