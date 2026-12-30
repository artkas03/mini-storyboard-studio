import { useCallback, useState } from "react";

export function useMeasured(dimension: "offsetWidth" | "offsetHeight") {
  const [size, setSize] = useState(0);

  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;

      const measure = () => setSize(element[dimension]);
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(element);

      return () => observer.disconnect();
    },
    [dimension],
  );

  return { ref, size };
}
