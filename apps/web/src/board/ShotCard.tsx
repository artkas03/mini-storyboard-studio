import type { Character, Settings, ShotView, Take } from "@storyboard/shared";
import { Pencil, Undo2 } from "lucide-react";
import { type CSSProperties, memo, useEffect, useRef, useState } from "react";
import { errorMessage } from "../api.ts";
import type { ShotAction } from "../store/shotActions.ts";
import { useShotAction } from "../store/useSceneData.ts";
import { cn } from "../lib/cn.ts";
import { useKeepFocus } from "../lib/useKeepFocus.ts";
import { TEXTS } from "../texts.ts";
import { IconButton } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Wires } from "../ui/Wires.tsx";
import { EditDialog } from "./EditDialog.tsx";
import { PictureDialog } from "./PictureDialog.tsx";
import { ShotButtons } from "./ShotButtons.tsx";
import { ShotPicture } from "./ShotPicture.tsx";
import { ShotText } from "./ShotText.tsx";
import { StatusIcon } from "./StatusIcon.tsx";
import { shotElementId } from "./scrollToShot.ts";
import {
  doneTakes,
  losesPicture,
  type PickedTake,
  pickTake,
  pictureUrl,
  type ShotStatus,
  shotStatus,
  shownTake,
} from "./shotState.ts";
import { TakesDialog } from "./TakesDialog.tsx";
import { TakeThumbs } from "./TakeThumbs.tsx";
import { usePicture } from "./usePicture.ts";

const EDGE: Partial<Record<ShotStatus, string>> = {
  generating: "border-busy",
  ready: "border-turn",
  error: "border-destructive",
  fix: "border-destructive",
};

interface ShotCardProps {
  shot: ShotView;
  place: number | undefined;
  settings: Settings | undefined;
  characters: readonly Character[];
  picked: PickedTake | undefined;
  onPick: (shotId: string, picked: PickedTake) => void;
  className?: string;
  style?: CSSProperties;
}

export const ShotCard = memo(function ShotCard(props: ShotCardProps) {
  const { shot, place, settings, characters, picked, onPick, className, style } = props;
  const status = shotStatus(shot);

  const action = useShotAction(shot.sceneId, shot.id);
  const act = (next: ShotAction) => action.mutate(next);

  useForgetOldError(action, shot);

  const [isEditing, setEditing] = useState(false);
  const edit = () => {
    action.forgetError();
    setEditing(true);
  };
  const editButton = useRef<HTMLButtonElement>(null);
  // Pressing the shown take again changes nothing, so a repeated Enter does no harm there.
  const keepFocus = useKeepFocus<HTMLElement>(
    (card) => card.querySelector<HTMLElement>(".shot-actions [aria-pressed=true]") ?? card,
  );

  return (
    <article
      {...keepFocus}
      aria-label={TEXTS.shot.summary(shot.n, shot.duration, TEXTS.status[status])}
      className={cn("node", EDGE[status], className)}
      data-status={status}
      id={shotElementId(shot.id)}
      style={style}
      tabIndex={-1}
    >
      <Wires />
      <header className="node-title">
        <h2 className="text-sm font-semibold whitespace-nowrap">{TEXTS.shot.title(shot.n)}</h2>
        <Duration shot={shot} />
        {shot.approvedTakeId !== null && (
          <IconButton
            label={
              losesPicture(shot, characters) ? TEXTS.shot.unapproveOutdates : TEXTS.shot.unapprove
            }
            onClick={() => act({ type: "unapprove", shotId: shot.id })}
          >
            <Undo2 aria-hidden />
          </IconButton>
        )}
        <StatusBadge place={place} shot={shot} status={status} />
        <IconButton
          disabled={!settings}
          label={TEXTS.shot.edit(shot.n)}
          onClick={edit}
          ref={editButton}
        >
          <Pencil aria-hidden />
        </IconButton>
      </header>
      <ShotBody
        actionError={action.error && errorMessage(action.error)}
        characters={characters}
        getEditFocus={() => editButton.current}
        isEditing={isEditing}
        onAction={act}
        onCloseEdit={() => setEditing(false)}
        onEdit={edit}
        onPick={onPick}
        picked={picked}
        settings={settings}
        shot={shot}
        status={status}
      />
    </article>
  );
});

/** An error is about what was shown then, not about a take that started later. */
function useForgetOldError(
  { error, forgetError }: ReturnType<typeof useShotAction>,
  shot: ShotView,
) {
  const newestId = shot.takes.findLast((take) => take.startedAt !== null)?.id;
  const known = useRef(newestId);

  useEffect(() => {
    if (known.current !== newestId && error) forgetError();
    known.current = newestId;
  }, [newestId, error, forgetError]);
}

function Duration({ shot }: { shot: ShotView }) {
  const issue = shot.issues.find(({ code }) => code === "duration_out_of_range");

  return (
    <span
      className={cn(
        "mr-auto whitespace-nowrap",
        issue ? "text-destructive" : "text-muted-foreground",
      )}
      title={issue?.message}
    >
      {TEXTS.shot.seconds(shot.duration)}
    </span>
  );
}

const PLAIN_BADGE: Partial<Record<ShotStatus, string>> = {
  idle: "text-muted-foreground",
  queued: "text-muted-foreground",
  generating: "text-busy",
  approved: "text-approved",
};

interface StatusBadgeProps {
  shot: ShotView;
  status: ShotStatus;
  place: number | undefined;
}

function StatusBadge({ shot, status, place }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors",
        PLAIN_BADGE[status] ?? `tone-${status} border px-2 py-0.5`,
      )}
    >
      <StatusIcon status={status} />
      {badgeText(shot, status, place)}
    </span>
  );
}

function badgeText(shot: ShotView, status: ShotStatus, place: number | undefined): string {
  const issue = shot.issues[0];
  if (issue) return TEXTS.issue[issue.code];
  if (status === "queued" && place !== undefined) return TEXTS.shot.queuedAt(place);

  return TEXTS.status[status];
}

interface ShotBodyProps {
  shot: ShotView;
  status: ShotStatus;
  settings: Settings | undefined;
  characters: readonly Character[];
  /** Why the last action on this shot did not work. */
  actionError: string | null;
  onAction: (action: ShotAction) => void;
  isEditing: boolean;
  picked: PickedTake | undefined;
  onPick: (shotId: string, picked: PickedTake) => void;
  onEdit: () => void;
  onCloseEdit: () => void;
  /** Where the focus goes after editing. */
  getEditFocus: () => HTMLElement | null;
}

function ShotBody(props: ShotBodyProps) {
  const { shot, status, settings, characters, actionError, onAction, onEdit } = props;
  const { picked, onPick, isEditing, onCloseEdit, getEditFocus } = props;
  const [isComparing, setComparing] = useState(false);
  const [isEnlarged, setEnlarged] = useState(false);

  const shown = shownTake(shot, picked ?? null);
  // Nothing to compare yet.
  const hasOneTake = doneTakes(shot).length === 1;
  const picture = usePicture(shown ? pictureUrl(shown) : null);
  const nameOf = (id: string) => characters.find((c) => c.id === id)?.name ?? id;

  const pick = (take: Take) => onPick(shot.id, pickTake(shot, take.id));

  const approve = (take: Take) => {
    pick(take);
    onAction({ type: "approve", shotId: shot.id, takeId: take.id });
  };

  return (
    <div className="shot-body">
      <ShotPicture
        actionError={actionError}
        onEnlarge={() => setEnlarged(true)}
        onOpen={() => (hasOneTake ? setEnlarged(true) : setComparing(true))}
        openLabel={hasOneTake ? TEXTS.shot.enlarge(shot.n) : TEXTS.shot.compare(shot.n)}
        picture={picture}
        shot={shot}
        take={shown}
      />
      <ShotText nameOf={nameOf} settings={settings} shot={shot} />
      <div className="shot-actions">
        <TakeThumbs
          onPick={pick}
          onShowAll={() => setComparing(true)}
          shot={shot}
          shownId={shown?.id}
        />
        <ShotButtons
          onAction={onAction}
          onEdit={onEdit}
          pictureStatus={picture.status}
          shot={shot}
          shown={shown}
          status={status}
        />
      </div>

      <Dialog onOpenChange={setComparing} open={isComparing && shot.takes.length > 0}>
        <TakesDialog onApprove={approve} onPick={pick} shot={shot} shown={shown} />
      </Dialog>
      <Dialog onOpenChange={setEnlarged} open={isEnlarged && shown !== undefined}>
        {shown && (
          <PictureDialog onApprove={approve} onPick={pick} shot={shot} shown={shown} />
        )}
      </Dialog>
      {settings && (
        <EditDialog
          characters={characters}
          getNextFocus={getEditFocus}
          isOpen={isEditing}
          onClose={onCloseEdit}
          onPick={pick}
          picture={picture}
          settings={settings}
          shot={shot}
          shown={shown}
        />
      )}
    </div>
  );
}
