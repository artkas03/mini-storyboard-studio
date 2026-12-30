import type { ComponentProps } from "react";
import { cn } from "../lib/cn.ts";
import { navigate } from "../lib/route.ts";

interface NavLinkProps extends Omit<ComponentProps<"a">, "href" | "onClick"> {
  to: string;
  isCurrent: boolean;
  onNavigate: (() => void) | undefined;
}

export function NavLink({ to, isCurrent, onNavigate, className, ...props }: NavLinkProps) {
  return (
    <a
      aria-current={isCurrent ? "page" : undefined}
      className={cn("queue-row", className)}
      href={to}
      onClick={(event) => {
        // Ctrl, Shift and Cmd open a new tab or window as usual.
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;

        event.preventDefault();
        navigate(to);
        onNavigate?.();
      }}
      {...props}
    />
  );
}
