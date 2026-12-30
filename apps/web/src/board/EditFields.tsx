import type { Character } from "@storyboard/shared";
import { type ReactNode, useId } from "react";
import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { Field, FieldNote, invalidProps, TEXT_AREA } from "../ui/Field.tsx";
import { NumberInput } from "../ui/NumberInput.tsx";
import { type EditDraft, twinsOf, type WordCount } from "./editDraft.ts";

interface EditFieldProps {
  error: string | undefined;
  /** What another tab wrote here meanwhile. */
  news: string | undefined;
}

function Notes({ error, news, errorId }: EditFieldProps & { errorId: string }) {
  return (
    <>
      {error && <FieldNote id={errorId}>{error}</FieldNote>}
      {news && <FieldNote>{news}</FieldNote>}
    </>
  );
}

interface TextProps extends EditFieldProps {
  value: string;
  onChange: (value: string) => void;
}

export function DurationField({ value, error, news, onChange }: TextProps) {
  const id = useId();
  const errorId = useId();

  return (
    <Field
      below={<Notes error={error} errorId={errorId} news={news} />}
      htmlFor={id}
      label={TEXTS.edit.duration}
    >
      <NumberInput
        {...invalidProps(error, errorId)}
        className="field mono h-9 w-24"
        id={id}
        onChange={onChange}
        step={0.5}
        value={value}
      />
    </Field>
  );
}

interface ReplaceButtonsProps {
  twins: readonly Character[];
  onReplace: (twin: Character) => void;
}

function ReplaceButtons({ twins, onReplace }: ReplaceButtonsProps) {
  const reasonId = useId();
  if (twins.length === 0) return null;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {twins.map((twin) => (
        <Button
          aria-describedby={reasonId}
          key={twin.id}
          name="replace"
          onClick={() => onReplace(twin)}
          size="sm"
          variant="outline"
        >
          {TEXTS.edit.replaceWith(twin.name)}
        </Button>
      ))}
      <span className="text-[13px] leading-4 text-destructive-text" id={reasonId}>
        {TEXTS.edit.replaceFirst}
      </span>
    </div>
  );
}

interface CharactersFieldProps extends EditFieldProps {
  characters: readonly Character[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  onReplace: (twin: Character) => void;
}

export function CharactersField(props: CharactersFieldProps) {
  const { characters, value, error, news, onChange, onReplace } = props;
  const errorId = useId();
  const twins = twinsOf(value, characters);
  const unknown = value.filter(
    (id) => !characters.some((c) => c.id === id) && twinsOf([id], characters).length === 0,
  );
  const options = [...characters, ...unknown.map((id) => ({ id, name: id }))];

  const toggle = (id: string) => {
    const twin = twins.find((character) => character.id === id);
    if (twin) onReplace(twin);
    else onChange(value.includes(id) ? value.filter((other) => other !== id) : [...value, id]);
  };

  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-[13px] leading-4 text-muted-foreground">
        {TEXTS.edit.characters}
      </legend>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {options.map(({ id, name }) => (
          <label
            className={cn(
              "flex h-8 cursor-pointer items-center gap-2",
              unknown.includes(id) && "text-destructive",
            )}
            key={id}
          >
            <input
              {...invalidProps(unknown.includes(id) ? error : undefined, errorId)}
              checked={value.includes(id)}
              className="size-4 accent-primary"
              onChange={() => toggle(id)}
              type="checkbox"
            />
            {name}
          </label>
        ))}
      </div>
      <Notes error={error} errorId={errorId} news={news} />
      <ReplaceButtons onReplace={onReplace} twins={twins} />
    </fieldset>
  );
}

export function ActionField({ value, error, news, onChange }: TextProps) {
  const id = useId();
  const errorId = useId();

  return (
    <Field
      below={<Notes error={error} errorId={errorId} news={news} />}
      htmlFor={id}
      label={TEXTS.edit.action}
    >
      <textarea
        {...invalidProps(error, errorId)}
        className={TEXT_AREA}
        id={id}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      />
    </Field>
  );
}

interface LineFieldsProps extends EditFieldProps {
  draft: EditDraft;
  words: WordCount;
  characters: readonly Character[];
  onChange: (change: Partial<EditDraft>) => void;
  onReplace: (twin: Character) => void;
  /** A remark about the line and the ways to solve what is wrong with it. */
  children: ReactNode;
}

/** The text of a silent shot is hidden, not cleared: it is back with the speaker. */
export function LineFields(props: LineFieldsProps) {
  const { draft, words, characters, error, news, onChange, onReplace, children } = props;
  const speakerId = useId();
  const textId = useId();
  const errorId = useId();
  const { speaker, text } = draft;
  // Someone who is also in the frame is replaced there.
  const twins = draft.characters.includes(speaker) ? [] : twinsOf([speaker], characters);
  const isUnknown = speaker !== "" && !characters.some((c) => c.id === speaker);

  const notes = (
    <>
      <Notes error={error} errorId={errorId} news={news} />
      {children}
    </>
  );

  return (
    <>
      <Field
        below={speaker ? <ReplaceButtons onReplace={onReplace} twins={twins} /> : notes}
        htmlFor={speakerId}
        label={TEXTS.edit.speaker}
      >
        <select
          className="field h-9 max-w-60 py-0"
          id={speakerId}
          onChange={(event) => onChange({ speaker: event.target.value })}
          value={speaker}
        >
          <option value="">{TEXTS.edit.silent}</option>
          {characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          {isUnknown && <option value={speaker}>{speaker}</option>}
        </select>
      </Field>
      {speaker && (
        <Field
          below={
            <>
              <WordMeter words={words} />
              {notes}
            </>
          }
          htmlFor={textId}
          label={TEXTS.edit.line}
        >
          <textarea
            {...invalidProps(error, errorId)}
            className={cn(TEXT_AREA, "mono")}
            id={textId}
            name="line"
            onChange={(event) => onChange({ text: event.target.value })}
            value={text}
          />
        </Field>
      )}
    </>
  );
}

function WordMeter({ words: { count, limit } }: { words: WordCount }) {
  const share = limit > 0 ? Math.min(1, count / limit) : Number(count > 0);
  const isOver = count > limit;
  const label = TEXTS.edit.wordCount(count, limit);

  return (
    <div className="mt-2 flex items-center gap-3">
      <div aria-hidden className="h-1 flex-1 overflow-hidden rounded-xs bg-secondary">
        <div
          className={cn(
            "h-1 origin-left transition-transform",
            isOver ? "bg-destructive" : "bg-approved",
          )}
          style={{ transform: `scaleX(${share})` }}
        />
      </div>
      <span
        aria-label={label}
        className={cn("mono text-xs font-semibold", isOver && "text-destructive")}
        role="img"
        title={label}
      >
        {count}/{limit}
      </span>
    </div>
  );
}
