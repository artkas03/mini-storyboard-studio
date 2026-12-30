import { createCharacterSchema } from "@storyboard/shared";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { errorMessage, fieldErrors } from "../api.ts";
import { charactersQuery } from "../store/queries.ts";
import { useSaveCharacter } from "../store/useCharacters.ts";
import { firstIssues } from "../lib/issues.ts";
import { showToast } from "../lib/toast.tsx";
import { TEXTS } from "../texts.ts";
import { Dialog } from "../ui/dialog.tsx";
import { FormDialog } from "../ui/FormDialog.tsx";
import { FormFooter } from "../ui/FormFooter.tsx";
import { TextField } from "../ui/TextField.tsx";

const FIELDS = ["name", "look", "outfit"] as const;
type FieldName = (typeof FIELDS)[number];
type Draft = Record<FieldName, string>;

const EMPTY: Draft = { name: "", look: "", outfit: "" };

/** The character to edit; `id` is null for a new one. */
export interface CharacterTarget {
  id: string | null;
}

interface CharacterDialogProps {
  target: CharacterTarget | null;
  /** The scene already has its shots, and its page shows only the names of the characters. */
  isInSplitScene?: boolean;
  onClose: () => void;
  /** Null when the focus goes back to the opener. */
  getNextFocus?: () => HTMLElement | null;
}

export function CharacterDialog({ target, ...props }: CharacterDialogProps) {
  return (
    <Dialog onOpenChange={props.onClose} open={target !== null}>
      {target && <Content id={target.id} {...props} />}
    </Dialog>
  );
}

type ContentProps = Omit<CharacterDialogProps, "target"> & CharacterTarget;

function Content({ id, isInSplitScene = false, onClose, getNextFocus }: ContentProps) {
  const { data: characters = [] } = useQuery(charactersQuery);
  const current: Draft = characters.find((character) => character.id === id) ?? EMPTY;
  const [opened] = useState(current);
  // Only what was typed: the other fields follow the character when another tab changes it.
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const draft: Draft = { ...current, ...edits };
  const [invalid, setInvalid] = useState<Partial<Draft> | null>(null);
  const save = useSaveCharacter();

  const errors: Partial<Draft> = { ...fieldErrors(save.error, FIELDS), ...invalid };
  const hasFieldError = Object.keys(errors).length > 0;
  const isTyped = (field: FieldName) => draft[field].trim() !== current[field];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;

    const { name, look, outfit } = draft;
    const parsed = createCharacterSchema.safeParse({ name, look, outfit });
    if (!parsed.success) {
      setInvalid(firstIssues(parsed.error, FIELDS));
      return;
    }

    const fields = changed(parsed.data, current);
    if (Object.keys(fields).length === 0) {
      onClose();
      return;
    }

    save.mutate(id === null ? { id, fields: parsed.data } : { id, fields }, {
      onSuccess: (saved) => {
        onClose();
        // The other pages show the whole character right away.
        if (!isInSplitScene) return;

        const text = id === null ? TEXTS.character.created : TEXTS.character.saved;
        showToast({ kind: "success", text: text(saved.name), about: saved.id });
      },
    });
  };

  const { hints, titleHint, createHint } = TEXTS.character;
  const hintOf = { name: hints.name, look: id && hints.look, outfit: id && hints.outfit };

  return (
    <FormDialog
      className="max-w-[560px]"
      failure={invalid ?? save.error}
      getNextFocus={getNextFocus}
      hasUnsavedText={FIELDS.some(isTyped)}
      onClose={onClose}
      title={id === null ? TEXTS.character.create : TEXTS.character.edit(opened.name)}
    >
      {(cancel) => (
        <form noValidate onSubmit={onSubmit}>
          <div className="flex max-h-[calc(100vh-188px)] flex-col gap-5 overflow-y-auto p-6 [&>*]:shrink-0">
            <p className="text-[13px] leading-4 text-muted-foreground">
              {id === null && isInSplitScene ? `${titleHint}. ${createHint}` : titleHint}
            </p>
            {FIELDS.map((field) => (
              <TextField
                error={errors[field]}
                hint={hintOf[field] || undefined}
                isFirst={field === "name"}
                isMultiline={field !== "name"}
                key={field}
                label={TEXTS.character.fields[field]}
                news={
                  isTyped(field) && current[field] !== opened[field]
                    ? TEXTS.character.changedElsewhere(current[field])
                    : undefined
                }
                onChange={(value) => {
                  setEdits((typed) => ({ ...typed, [field]: value }));
                  setInvalid(null);
                  save.reset();
                }}
                value={draft[field]}
              />
            ))}
          </div>
          <FormFooter
            error={save.error && !hasFieldError ? errorMessage(save.error) : null}
            isBusy={save.isPending}
            onCancel={cancel}
          />
        </form>
      )}
    </FormDialog>
  );
}

function changed(fields: Draft, current: Draft): Partial<Draft> {
  return Object.fromEntries(
    FIELDS.filter((field) => fields[field] !== current[field]).map((field) => [
      field,
      fields[field],
    ]),
  );
}
