import * as MenuPrimitive from "@radix-ui/react-dropdown-menu";
import type { ComponentProps } from "react";
import { cn } from "../lib/cn.ts";

export const Menu = MenuPrimitive.Root;
export const MenuTrigger = MenuPrimitive.Trigger;

export function MenuContent(props: ComponentProps<typeof MenuPrimitive.Content>) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        align="end"
        className="menu z-50 w-46 rounded-lg border bg-popover p-1 shadow-xl outline-none"
        sideOffset={4}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

/** Names the items below it. */
export function MenuLabel(props: ComponentProps<typeof MenuPrimitive.Label>) {
  return (
    <MenuPrimitive.Label className="px-2 pt-3 pb-1 text-xs font-semibold" {...props} />
  );
}

export function MenuItem({ className, ...props }: ComponentProps<typeof MenuPrimitive.Item>) {
  return (
    <MenuPrimitive.Item
      className={cn(
        "flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] outline-none data-highlighted:bg-accent max-[560px]:min-h-11 [&_svg]:size-4",
        className,
      )}
      {...props}
    />
  );
}
