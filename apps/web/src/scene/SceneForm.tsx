import { createSceneSchema } from "@storyboard/shared";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { errorMessage } from "../api.ts";
import { CharactersCard } from "../characters/CharactersCard.tsx";
import { useCreateScene } from "../store/useSceneData.ts";
import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { LeaveGuard } from "../ui/LeaveGuard.tsx";
import { Wires } from "../ui/Wires.tsx";
import { SAMPLE_SCENE } from "./sample.ts";

interface SceneFormProps {
  text: string;
  onChange: (text: string) => void;
  /** Any other text would be lost with the page, so leaving asks first. */
  savedText: string;
  /** The text of a scene that could not be split: that scene is retried instead. */
  isAlreadySent?: boolean;
  /** The text belongs to another scene, which stays as it is. */
  isNewVersion?: boolean;
  /** Puts the cursor into the text. */
  isFocused?: boolean;
  /** The text is still on its way. */
  isLoading?: boolean;
}

export function SceneForm(props: SceneFormProps) {
  return (
    // The same gap as on the board: the wires are drawn for it.
    <div className="flex flex-wrap items-start gap-6">
      <CharactersCard />
      <TextForm {...props} />
    </div>
  );
}

function TextForm(props: SceneFormProps) {
  const { text, onChange, savedText, isAlreadySent, isNewVersion, isFocused, isLoading } = props;
  const id = useId();
  const errorId = useId();
  const noteId = useId();
  const create = useCreateScene();
  const [invalid, setInvalid] = useState<string | null>(null);

  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!isFocused) return;
    // At the start: the end of a long text would scroll its beginning away.
    field.current?.setSelectionRange(0, 0);
    field.current?.focus({ preventScroll: true });
  }, [isFocused]);

  const isEmpty = text.trim() === "";
  const isUnsaved = !isEmpty && text.trim() !== savedText.trim() && text !== SAMPLE_SCENE;
  const error = invalid ?? (create.isError ? errorMessage(create.error) : null);

  const change = (next: string) => {
    onChange(next);
    setInvalid(null);
    create.reset();
  };

  const insertSample = () => {
    change(SAMPLE_SCENE);
    // The pressed button disappears.
    field.current?.focus({ preventScroll: true });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();

    const parsed = createSceneSchema.safeParse({ sourceText: text });
    if (parsed.success) create.mutate(parsed.data.sourceText);
    else setInvalid(parsed.error.issues[0]?.message ?? null);
  };

  return (
    <form className="node flex-[999_1_520px] max-[600px]:basis-full" onSubmit={submit}>
      {isUnsaved && !create.isPending && <LeaveGuard />}
      <span className="hidden tablet:block">
        <Wires to={false} />
      </span>
      <div className="node-title pr-2">
        <label className="mr-auto font-semibold" htmlFor={id}>
          {TEXTS.newScene.scene}
        </label>
        {isEmpty && !isNewVersion && (
          <Button onClick={insertSample} size="sm" variant="outline">
            {TEXTS.newScene.sample}
          </Button>
        )}
      </div>
      <div className="p-3">
        {isNewVersion && (
          <p className="px-1 pb-3 text-[13px] leading-4 text-muted-foreground" id={noteId}>
            {TEXTS.newScene.versionNote}
          </p>
        )}
        <textarea
          aria-busy={isLoading}
          aria-describedby={error ? errorId : isNewVersion ? noteId : undefined}
          aria-invalid={error !== null}
          className="field mono h-105 px-4 py-3 text-base"
          id={id}
          onChange={(event) => change(event.target.value)}
          placeholder={TEXTS.newScene.placeholder}
          readOnly={isLoading}
          ref={field}
          value={text}
        />
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3">
          <Button disabled={isEmpty || isAlreadySent || create.isPending} type="submit">
            {TEXTS.newScene.split}
          </Button>
          <p
            className={cn("text-destructive-text", !error && "sr-only")}
            id={errorId}
            role="alert"
          >
            {error}
          </p>
        </div>
      </div>
    </form>
  );
}
