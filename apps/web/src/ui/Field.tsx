import type { ReactNode } from "react";

/** Three lines that grow with the text up to a limit. */
export const TEXT_AREA = "field field-sizing-content min-h-20 max-h-32 leading-5";

/** One row of a form: the name above, what is wrong and how to solve it below. */
interface FieldProps {
  label: string;
  /** The input that the label names. */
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

/** Ties a field to the note that explains its error. */
export const invalidProps = (error: string | undefined, errorId: string) => ({
  "aria-invalid": error !== undefined,
  "aria-describedby": error ? errorId : undefined,
});
