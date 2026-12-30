import { type CreateModel, createModelSchema, type Model } from "@storyboard/shared";
import { type FormEvent, useState } from "react";
import { errorMessage, fieldErrors, isNotFound } from "../api.ts";
import { firstIssues } from "../lib/issues.ts";
import { type ModelChange, useSaveModel } from "../store/useModels.ts";
import { TEXTS } from "../texts.ts";
import { FormDialog } from "../ui/FormDialog.tsx";
import { FormFooter } from "../ui/FormFooter.tsx";
import { TextField } from "../ui/TextField.tsx";

const FIELDS = ["title", "name"] as const;
type Draft = Record<(typeof FIELDS)[number], string>;

interface ModelDialogProps {
  /** Null for a new one. */
  model: Model | null;
  /** The settings use this model now. */
  isInUse: boolean;
  onSaved: (model: Model) => void;
  onClose: () => void;
  getNextFocus: () => HTMLElement | null;
}

const EMPTY: Draft = { title: "", name: "" };

export function ModelDialog(props: ModelDialogProps) {
  const { model, isInUse, onSaved, onClose, getNextFocus } = props;
  const before: Draft = model ?? EMPTY;
  const [draft, setDraft] = useState<Draft>({ title: before.title, name: before.name });
  const [invalid, setInvalid] = useState<Partial<Draft> | null>(null);
  const save = useSaveModel();
  const isChecking = save.isPending && save.variables.fields.name !== undefined;

  const refused = fieldErrors(save.error, FIELDS);
  const errors: Partial<Draft> = { ...refused, ...invalid };

  const isRenamed = draft.name.trim() !== before.name;
  const nameHint = isInUse && isRenamed ? TEXTS.models.fromNextBreakdown : TEXTS.models.nameHint;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;

    const parsed = createModelSchema.safeParse(draft);
    if (!parsed.success) {
      setInvalid(firstIssues(parsed.error, FIELDS));
      return;
    }

    const change = changeOf(model, parsed.data);
    if (!change) {
      onClose();
      return;
    }

    save.mutate(change, {
      onSuccess: (saved) => {
        onSaved(saved);
        onClose();
      },
      // Deleted in another tab: there is nothing to edit any more.
      onError: (error) => model && isNotFound(error) && onClose(),
    });
  };

  return (
    <FormDialog
      className="max-w-[560px]"
      getNextFocus={getNextFocus}
      failure={invalid ?? save.error}
      hasUnsavedText={FIELDS.some((field) => draft[field].trim() !== before[field])}
      onClose={onClose}
      title={model ? TEXTS.models.edit : TEXTS.models.add}
    >
      {(cancel) => (
        <form noValidate onSubmit={onSubmit}>
          <div className="flex flex-col gap-5 p-6">
            {FIELDS.map((field) => (
              <TextField
                error={errors[field]}
                hint={field === "name" ? nameHint : undefined}
                isFirst={field === "title"}
                isLocked={save.isPending}
                key={field}
                label={TEXTS.models[field]}
                onChange={(value) => {
                  setDraft((current) => ({ ...current, [field]: value }));
                  setInvalid(null);
                  save.reset();
                }}
                placeholder={field === "name" ? TEXTS.models.namePlaceholder : undefined}
                value={draft[field]}
              />
            ))}
            {/* In full: it may say how to set the key, which is too long for the footer. */}
            {save.error && Object.keys(refused).length === 0 && (
              <p className="text-[13px] leading-5 break-words text-destructive-text" role="alert">
                {errorMessage(save.error)}
              </p>
            )}
          </div>
          <FormFooter
            error={null}
            isBusy={save.isPending}
            note={isChecking && TEXTS.models.checking}
            onCancel={cancel}
            submitLabel={model ? undefined : TEXTS.models.save}
          />
        </form>
      )}
    </FormDialog>
  );
}

/** Only what has changed, or a new title would wait for Google too. Null without changes. */
function changeOf(model: Model | null, fields: CreateModel): ModelChange | null {
  if (!model) return { id: null, fields };

  const title = fields.title === model.title ? undefined : fields.title;
  const name = fields.name === model.name ? undefined : fields.name;
  if (title === undefined && name === undefined) return null;

  return { id: model.id, fields: { title, name } };
}
