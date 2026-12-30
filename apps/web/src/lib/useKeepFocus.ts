import { type FocusEvent, useLayoutEffect, useRef } from "react";

/** A pressed button often disappears, and then the focus would fall back to the page. */
export function useKeepFocus<T extends HTMLElement>(findNext: (group: T) => HTMLElement | null) {
  const ref = useRef<T>(null);
  const hadFocus = useRef(false);

  useLayoutEffect(() => {
    if (!hadFocus.current || !ref.current || document.activeElement !== document.body) return;

    hadFocus.current = false;
    findNext(ref.current)?.focus({ preventScroll: true });
  });

  return {
    ref,
    onFocus: ({ target }: FocusEvent) => {
      // React also reports the focus inside a dialog that the group has opened.
      hadFocus.current = ref.current?.contains(target) ?? false;
    },
    onBlur: () => {
      hadFocus.current = false;
    },
  };
}
