import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../lib/cn.ts";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border text-sm font-medium whitespace-nowrap transition-[background-color,color,transform] active:scale-[0.98] disabled:cursor-not-allowed disabled:border-border disabled:bg-transparent disabled:text-[#8a8a8a] disabled:active:scale-100 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-primary bg-primary text-primary-foreground hover:bg-[#d4d4d4]",
        outline: "border-input bg-white/[0.045] hover:bg-white/[0.09]",
        destructive: "border-[#dc2626] bg-[#dc2626] text-white hover:bg-[#b91c1c]",
        ghost: "border-transparent hover:bg-accent disabled:border-transparent",
      },
      size: {
        default: "h-9 px-4 max-[560px]:h-11",
        compact: "h-9 px-2 text-[13px] max-[560px]:h-11",
        sm: "h-8 px-2 text-[13px] max-[560px]:h-11",
        icon: "size-8 p-0 max-[560px]:size-11",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return (
    <button className={cn(buttonVariants({ variant, size }), className)} type={type} {...props} />
  );
}

interface IconButtonProps extends Omit<ButtonProps, "aria-label" | "title" | "size"> {
  label: string;
}

export function IconButton({ label, variant = "ghost", ...props }: IconButtonProps) {
  return <Button aria-label={label} size="icon" title={label} variant={variant} {...props} />;
}
