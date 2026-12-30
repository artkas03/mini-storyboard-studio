import { useId } from "react";
import { cn } from "../lib/cn.ts";
import { Field, FieldNote, invalidProps, TEXT_AREA } from "./Field.tsx";

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string | undefined;
  error?: string | undefined;
  /** What another tab wrote here meanwhile. */
  news?: string | undefined;
  placeholder?: string;
  isMultiline?: boolean;
  /** Gets the focus when the dialog opens. */
  isFirst?: boolean;
  /** Keeps the focus, unlike a disabled field. */
  isLocked?: boolean;
}

export function TextField(props: TextFieldProps) {
  const { label, value, onChange, hint, error, news, placeholder } = props;
  const { isMultiline = false, isFirst = false, isLocked = false } = props;
  const id = useId();
  const hintId = useId();
  const errorId = useId();

  const control = {
    ...invalidProps(error, errorId),
    ...(!error && hint && { "aria-describedby": hintId }),
    "data-autofocus": isFirst || undefined,
    className: cn(isMultiline ? TEXT_AREA : "field h-9 py-0", isLocked && "opacity-50"),
    id,
    placeholder,
    readOnly: isLocked,
    value,
  };

  return (
    <Field
      below={
        <>
          {hint && (
            <p className="mt-2 text-[13px] leading-4 text-muted-foreground" id={hintId}>
              {hint}
            </p>
          )}
          {error && <FieldNote id={errorId}>{error}</FieldNote>}
          {news && <FieldNote>{news}</FieldNote>}
        </>
      }
      htmlFor={id}
      label={label}
    >
      {isMultiline ? (
        <textarea {...control} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input
          {...control}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}
