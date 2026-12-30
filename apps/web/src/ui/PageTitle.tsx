import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "../lib/cn.ts";

let isFirstPage = true;

interface PageTitleProps {
  children: ReactNode;
  className?: string;
  /** For a title that may be cut. */
  tooltip?: string;
}

/** Takes the focus after a page change, so that keyboard and screen reader follow. */
export function PageTitle({ children, className, tooltip }: PageTitleProps) {
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!isFirstPage) title.current?.focus({ preventScroll: true });
    isFirstPage = false;
  }, []);

  return (
    <h1
      className={cn("text-2xl font-semibold", className)}
      ref={title}
      tabIndex={-1}
      title={tooltip}
    >
      {children}
    </h1>
  );
}
