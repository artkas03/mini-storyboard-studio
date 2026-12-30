import type { ReactNode } from "react";

export const TEXT_AREA = "field field-sizing-content min-h-20 max-h-32 leading-5";

interface FieldProps {
  label: string;
  htmlFor: string;
  children: ReactNode;
  below?: ReactNode;
}

export function Field({ label, htmlFor, children, below }: FieldProps) {
  return (
    <div>
      <label className="mb-2 block text-[13px] leading-4 text-muted-foreground" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {below}
    </div>
  );
}

export function FieldNote({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p className="mt-2 text-[13px] leading-4 text-destructive-text" id={id}>
      {children}
    </p>
  );
}

export const invalidProps = (error: string | undefined, errorId: string) => ({
  "aria-invalid": error !== undefined,
  "aria-describedby": error ? errorId : undefined,
});
