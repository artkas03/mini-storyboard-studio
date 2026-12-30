/** Remembers small conveniences only, so a browser that forbids storage loses nothing important. */
export const localStore = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },

  set(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {}
  },

  remove(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {}
  },
};
