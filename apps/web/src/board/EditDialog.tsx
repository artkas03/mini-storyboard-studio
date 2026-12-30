import { type Character, formatNumber, type Settings, type ShotView, type Take } from "@storyboard/shared";
import { Image } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { errorMessage, fieldErrors } from "../api.ts";
import { useKeepFocus } from "../lib/useKeepFocus.ts";
import { useEditShot } from "../store/useSceneData.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { FieldNote } from "../ui/Field.tsx";
import { FormDialog } from "../ui/FormDialog.tsx";
import { FormFooter } from "../ui/FormFooter.tsx";
import { ActionField, CharactersField, DurationField, LineFields } from "./EditFields.tsx";
import {
  changedFields,
  describe,
  type EditDraft,
  EDIT_FIELDS,
  type EditField,
  type FieldErrors,
  fittingDuration,
  hasUnsavedText,
  limitErrors,
  lossNote,
  missingErrors,
  toDraft,
  twinsOf,
  withTwin,
  wordCount,
} from "./editDraft.ts";
import { PictureDialog } from "./PictureDialog.tsx";
import { EnlargeButton } from "./ShotPicture.tsx";
import { isRemark, isStale } from "./shotState.ts";
import { TakePicture } from "./TakePicture.tsx";
import type { Picture } from "./usePicture.ts";

interface EditDialogProps {
  shot: ShotView;
  /** The take that the card shows. */
  shown: Take | undefined;
  picture: Picture;
  onPick: (take: Take) => void;
  settings: Settings;
  characters: readonly Character[];
  onClose: () => void;
  getNextFocus: () => HTMLElement | null;
}

export function EditDialog({ isOpen, ...props }: EditDialogProps & { isOpen: boolean }) {
  return (
    <Dialog onOpenChange={props.onClose} open={isOpen}>
      {isOpen && <EditContent {...props} />}
    </Dialog>
  );
}

function EditContent(props: EditDialogProps) {
  const { shot, shown, picture, onPick, settings, characters, onClose, getNextFocus } = props;
  const save = useEditShot(shot.id);
  const [opened] = useState(shot);
  // Only what was typed: the other fields follow the shot, also when another tab changes it.
  const [edits, setEdits] = useState<Partial<EditDraft>>({});
  const draft: EditDraft = { ...toDraft(shot), ...edits };
  const [missing, setMissing] = useState<FieldErrors | null>(null);
  const { ref: form, ...keepFocus } = useKeepFocus<HTMLFormElement>((element) =>
    element.querySelector("button[type=submit]"),
  );

  const update = (change: Partial<EditDraft>) => {
    setEdits((current) => ({ ...current, ...change }));
    setMissing(null);
    save.reset();
  };

  const replace = (twin: Character) => update(withTwin(draft, twin, characters));

  const limits = limitErrors(draft, settings, characters);
  const refused = fieldErrors(save.error, EDIT_FIELDS);
  const errors: FieldErrors = { ...refused, ...missing, ...limits };
  const hasTwin = twinsOf([...draft.characters, draft.speaker], characters).length > 0;
  const isBlocked = Object.keys(limits).length > 0 || hasTwin;

  const isValid = !isBlocked && Object.keys(missingErrors(draft)).length === 0;

  const words = wordCount(draft, settings);
  const longer = words.count > words.limit ? fittingDuration(words.count, settings) : null;

  const edited = changedFields(shot, draft);
  const remark = edited.line === undefined ? shot.issues.find(isRemark) : undefined;
  const changedElsewhere = changedFields(opened, toDraft(shot));

  const notesOf = (field: EditField) => ({
    error: errors[field],
    news:
      edited[field] !== undefined && field in changedElsewhere
        ? TEXTS.edit.changedElsewhere[field](describe(shot, field, characters))
        : undefined,
  });

  const submit = (acceptLine: boolean) => {
    const empty = missingErrors(draft);
    const isEmpty = Object.keys(empty).length > 0;
    setMissing(isEmpty ? empty : null);
    if (isBlocked || save.isPending || isEmpty) return;

    const edit = changedFields(shot, draft, acceptLine);
    if (Object.keys(edit).length === 0) onClose();
    else save.mutate(edit, { onSuccess: onClose });
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit(false);
  };

  const opensOnLine = useRef(remark !== undefined);
  useEffect(() => {
    const invalid = form.current?.querySelector<HTMLElement>("[aria-invalid=true], [name=replace]");
    const line = form.current?.querySelector<HTMLElement>("[name=line]");
    const first = invalid ?? (opensOnLine.current ? line : null);
    (first ?? form.current?.querySelector<HTMLElement>("textarea"))?.focus();
  }, [form]);

  return (
    <FormDialog
      className="max-w-[920px]"
      failure={missing ?? save.error}
      getNextFocus={getNextFocus}
      hasUnsavedText={hasUnsavedText(shot, draft)}
      onClose={onClose}
      title={TEXTS.edit.form(shot.n)}
    >
      {(cancel) => (
        <form
          {...keepFocus}
          aria-label={TEXTS.edit.form(shot.n)}
          noValidate
          onSubmit={onSubmit}
          ref={form}
        >
          {/* The same height with any fields: the buttons never move away from the pointer. */}
          <div className="flex h-[min(640px,calc(100vh-188px))]">
            <Frame onPick={onPick} picture={picture} shot={shot} shown={shown} />
            <div className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-6 [&>*]:shrink-0">
              <DurationField
                {...notesOf("duration")}
                onChange={(duration) => update({ duration })}
                value={draft.duration}
              />
              <CharactersField
                {...notesOf("characters")}
                characters={characters}
                onChange={(ids) => update({ characters: ids })}
                onReplace={replace}
                value={draft.characters}
              />
              <ActionField
                {...notesOf("action")}
                onChange={(action) => update({ action })}
                value={draft.action}
              />
              <LineFields
                {...notesOf("line")}
                characters={characters}
                draft={draft}
                onChange={update}
                onReplace={replace}
                words={words}
              >
                {remark && <FieldNote>{remark.message}</FieldNote>}
                {(longer !== null || remark) && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {longer !== null && (
                      <Button
                        onClick={() => update({ duration: formatNumber(longer) })}
                        size="sm"
                        variant="outline"
                      >
                        {TEXTS.edit.stretch(longer)}
                      </Button>
                    )}
                    {remark && (
                      <Button
                        disabled={isBlocked}
                        onClick={() => submit(true)}
                        size="sm"
                        variant="outline"
                      >
                        {TEXTS.edit.acceptLine}
                      </Button>
                    )}
                  </div>
                )}
              </LineFields>
            </div>
          </div>

          <FormFooter
            error={save.error && Object.keys(refused).length === 0 ? errorMessage(save.error) : null}
            isBlocked={isBlocked}
            isBusy={save.isPending}
            note={isValid ? lossNote(shot, edited, characters) : null}
            onCancel={cancel}
          />
        </form>
      )}
    </FormDialog>
  );
}

type FrameProps = Pick<EditDialogProps, "shot" | "shown" | "picture" | "onPick">;

/** Its size does not depend on the picture, so nothing moves when it loads. */
function Frame({ shot, shown, picture, onPick }: FrameProps) {
  const [isEnlarged, setEnlarged] = useState(false);
  const enlarge = () => setEnlarged(true);

  return (
    <div className="relative aspect-[9/16] h-full shrink-0 border-r bg-background">
      {!shown && (
        <Image aria-hidden className="absolute inset-0 m-auto size-6 stroke-[1.5] text-wire" />
      )}
      {shown && (
        <TakePicture
          className="!cursor-zoom-in"
          isStale={isStale(shown, shot)}
          isWhole
          label={TEXTS.shot.enlarge(shot.n)}
          onClick={enlarge}
          picture={picture}
        />
      )}
      {picture.status === "loaded" && <EnlargeButton n={shot.n} onClick={enlarge} />}
      {/* Without approval: saving the edits would remove it. */}
      <Dialog onOpenChange={setEnlarged} open={isEnlarged && shown !== undefined}>
        {shown && <PictureDialog onPick={onPick} shot={shot} shown={shown} />}
      </Dialog>
    </div>
  );
}
