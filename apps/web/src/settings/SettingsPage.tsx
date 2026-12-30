import type { Settings } from "@storyboard/shared";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { errorMessage, fieldErrors } from "../api.ts";
import { cn } from "../lib/cn.ts";
import { settingsQuery } from "../store/queries.ts";
import { useSaveSettings } from "../store/useSettings.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { LeaveGuard } from "../ui/LeaveGuard.tsx";
import { NumberInput } from "../ui/NumberInput.tsx";
import { PageTitle } from "../ui/PageTitle.tsx";
import { type ControlProps, ModelField } from "./ModelField.tsx";
import {
  isSame,
  parseDraft,
  NUMBER_FIELDS,
  type SettingErrors,
  SETTING_NAMES,
  type SettingName,
  type SettingsDraft,
  toDraft,
} from "./settingsForm.ts";

export function SettingsPage() {
  const { data, error, refetch } = useQuery(settingsQuery);

  return (
    <main className="mx-auto max-w-160 px-6 pt-8 pb-16 max-[560px]:px-3">
      <PageTitle className="mb-5">{TEXTS.settings.title}</PageTitle>
      {!data && error ? (
        <div className="flex flex-col items-start gap-4">
          <p role="alert">{errorMessage(error)}</p>
          <Button onClick={() => void refetch()}>{TEXTS.tryAgain}</Button>
        </div>
      ) : (
        <SettingsForm settings={data} />
      )}
    </main>
  );
}

/** Without settings it is only disabled, so nothing moves when they arrive. */
function SettingsForm({ settings }: { settings: Settings | undefined }) {
  const save = useSaveSettings();
  // Only what was typed: the other fields follow the server.
  const [edits, setEdits] = useState<Partial<SettingsDraft>>({});

  const draft = settings && { ...toDraft(settings), ...edits };
  const parsed = draft && parseDraft(draft);
  const errors: SettingErrors = { ...fieldErrors(save.error, SETTING_NAMES), ...parsed?.errors };
  const isChanged = !!settings && !!parsed?.settings && !isSame(parsed.settings, settings);
  // A value that cannot be saved yet was typed too.
  const isUnsaved = parsed?.settings ? isChanged : Object.keys(edits).length > 0;
  const formError = save.error && Object.keys(errors).length === 0 && errorMessage(save.error);

  const change = (edit: Partial<SettingsDraft>) => {
    setEdits((current) => ({ ...current, ...edit }));
    save.reset();
  };

  const models = {
    usedIds: settings ? [settings.llmModelId, settings.reserveLlmModelId] : [],
    // It may have been chosen in either field, but not saved yet.
    onDeleted: (id: string) =>
      setEdits(({ llmModelId, reserveLlmModelId, ...others }) => ({
        ...others,
        ...(llmModelId !== undefined && llmModelId !== id && { llmModelId }),
        ...(reserveLlmModelId !== undefined && reserveLlmModelId !== id && { reserveLlmModelId }),
      })),
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!parsed?.settings || !isChanged || save.isPending) return;

    // Something may be typed while the answer is on its way.
    save.mutate(parsed.settings, {
      onSuccess: () => setEdits((current) => (current === edits ? {} : current)),
    });
  };

  return (
    <form
      aria-label={TEXTS.settings.title}
      className="node px-5 pt-1 pb-5 max-[560px]:px-4"
      noValidate
      onSubmit={submit}
    >
      {isUnsaved && <LeaveGuard />}
      {NUMBER_FIELDS.map(({ name, step }) => (
        <Row error={errors[name]} key={name} name={name}>
          {(control) => (
            <NumberInput
              {...control}
              className="field h-11 w-23 shrink-0"
              disabled={!draft}
              onChange={(value) => change({ [name]: value })}
              step={step}
              value={draft?.[name] ?? ""}
            />
          )}
        </Row>
      ))}
      <Row error={errors.llmModelId} name="llmModelId">
        {(control) => (
          <ModelField
            {...control}
            {...models}
            onChange={(llmModelId) => change({ llmModelId })}
            value={draft?.llmModelId}
          />
        )}
      </Row>
      <Row error={errors.reserveLlmModelId} name="reserveLlmModelId">
        {(control) => (
          <ModelField
            {...control}
            {...models}
            onChange={(reserveLlmModelId) => change({ reserveLlmModelId })}
            onChooseNone={() => change({ reserveLlmModelId: null })}
            value={draft?.reserveLlmModelId}
          />
        )}
      </Row>
      <div className="mt-5 flex min-h-9 items-center gap-4">
        <Button disabled={!isChanged || save.isPending} type="submit">
          {TEXTS.settings.save}
        </Button>
        <p role="status">
          {save.isSuccess && (
            <span className="fade-in inline-flex items-center gap-1.5 text-approved">
              <Check aria-hidden className="size-4" />
              {TEXTS.settings.saved}
            </span>
          )}
        </p>
        {formError && (
          <p className="text-destructive-text" role="alert">
            {formError}
          </p>
        )}
      </div>
    </form>
  );
}

interface RowProps {
  name: SettingName;
  error: string | undefined;
  children: (control: ControlProps) => ReactNode;
}

function Row({ name, error, children }: RowProps) {
  const id = useId();
  const errorId = useId();
  const unit = TEXTS.settings.units[name];
  const hint = TEXTS.settings.hints[name];

  return (
    <div className="border-b pt-4">
      <div className="flex items-center gap-4 max-[560px]:gap-3">
        <label className="min-w-0 flex-1 font-medium" htmlFor={id}>
          {TEXTS.settings.fields[name]}
        </label>
        {children({ "aria-describedby": errorId, "aria-invalid": error !== undefined, id })}
        <span className={cn("w-8 shrink-0 text-muted-foreground", !unit && "max-[560px]:hidden")}>
          {unit}
        </span>
      </div>
      {/* The place is kept, so that nothing moves while typing. */}
      <p
        className={cn(
          "grid text-[13px] leading-4 *:[grid-area:1/1]",
          hint ? "min-h-11 pt-4 pb-3 max-[560px]:min-h-15" : "min-h-6 pt-1 max-[560px]:min-h-10",
        )}
        id={errorId}
      >
        {/* Keeps its height behind an error, and is not read then. */}
        {hint && <span className={cn("text-muted-foreground", error && "invisible")}>{hint}</span>}
        {error && <span className="text-destructive-text">{error}</span>}
      </p>
    </div>
  );
}
