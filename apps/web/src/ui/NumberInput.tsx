import type { ComponentProps } from "react";
import { stepNumber } from "../lib/number.ts";

interface NumberInputProps extends Omit<ComponentProps<"input">, "type" | "onChange"> {
  value: string;
  /** For the arrow keys. */
  step: number;
  onChange: (value: string) => void;
}

/** Not type="number": in some languages the browser drops a comma, and "0,5" becomes 5. */
export function NumberInput({ value, step, onChange, ...props }: NumberInputProps) {
  return (
    <input
      autoComplete="off"
      inputMode="decimal"
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;

        event.preventDefault();
        onChange(stepNumber(value, event.key === "ArrowUp" ? step : -step));
      }}
      type="text"
      value={value}
      {...props}
    />
  );
}
