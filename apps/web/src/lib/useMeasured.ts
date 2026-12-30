import { useCallback, useState } from "react";

/** The size of an element in pixels, kept up to date. */
export function useMeasured(dimension: "offsetWidth" | "offsetHeight") {
  const [size, setSize] = useState(0);

  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;

      const measure = () => setSize(element[dimension]);
      // At once, before the first paint; the observer is late by a frame.
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(element);

      return () => observer.disconnect();
    },
    [dimension],
  );

  return { ref, size };
}
