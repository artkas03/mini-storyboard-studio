import type { SceneListItem } from "@storyboard/shared";
import { Archive, ChevronRight, LoaderCircle } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { navigate, newVersionPath, useRoute } from "../lib/route.ts";
import { showToast } from "../lib/toast.tsx";
import { useToday } from "../lib/useToday.ts";
import { type SceneAction, useSceneAction, useSceneList } from "../store/useSceneList.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { DeleteSceneDialog } from "./DeleteSceneDialog.tsx";
import { type RowAction, SceneRow } from "./SceneRow.tsx";
import { groupByDay, type SceneDay } from "./sceneDays.ts";
import { useRowMotion } from "./useRowMotion.ts";

/** Loads the next page a little before its place comes into view. */
const LOAD_AHEAD = "0px 0px 200px";
const NO_SCENES: readonly SceneListItem[] = [];

interface SceneListProps {
  onNavigate: (() => void) | undefined;
}

/** The scenes by day, and the archive in the same place. */
export function SceneList({ onNavigate }: SceneListProps) {
  const [isArchive, setArchive] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const active = useSceneList(false);
  const shown = useSceneList(isArchive);
  // The archive is read when it is opened first; the number stays meanwhile.
  const { archivedCount } = shown.list ?? active.list ?? {};

  return (
    <>
      <Days
        isArchive={isArchive}
        key={String(isArchive)}
        getFallback={() => toggle.current}
        onNavigate={onNavigate}
      />
      <button
        aria-pressed={isArchive}
        className={cn("queue-row shrink-0 max-[560px]:min-h-11", isArchive && "bg-accent")}
        onClick={() => setArchive(!isArchive)}
        ref={toggle}
        type="button"
      >
        <Archive aria-hidden className="size-4 shrink-0" />
        <span className="mr-auto">{TEXTS.scenes.archiveTitle}</span>
        <span className="mono text-xs text-muted-foreground">{archivedCount}</span>
      </button>
    </>
  );
}

interface DaysProps extends SceneListProps {
  isArchive: boolean;
  /** Takes the focus when the last row is gone. */
  getFallback: () => HTMLElement | null;
}

function Days({ isArchive, getFallback, onNavigate }: DaysProps) {
  const route = useRoute();
  const today = useToday();
  const { list, query, nextPage } = useSceneList(isArchive);
  const { rows, entering, leaving } = useRowMotion(list?.scenes ?? NO_SCENES);

  const nextCursor = list?.nextCursor ?? null;
  const hasMore = nextCursor !== null;
  const days = useMemo(() => groupByDay(rows, today, hasMore), [rows, today, hasMore]);
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());

  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [end, setEnd] = useState<HTMLDivElement | null>(null);
  const [isAtEnd, setAtEnd] = useState(true);
  const [isNearEnd, setNearEnd] = useState(false);
  const [menuOf, setMenuOf] = useState<string | null>(null);
  const nextFocus = useRef<(() => HTMLElement | null) | null>(null);
  const [deleting, setDeleting] = useState<SceneListItem | null>(null);

  useEffect(() => {
    if (!box || !end) return;
    return watch(end, { root: box }, setAtEnd);
  }, [box, end]);

  const { mutate: loadNext, isPending: isLoadingPage } = nextPage;
  const cursorToLoad = nextPage.isError ? null : nextCursor;
  // Looks again after every page: it may have been too short, or gone into a collapsed day.
  useEffect(() => {
    if (!box || !end || !cursorToLoad || isLoadingPage) return;
    return watch(end, { root: box, rootMargin: LOAD_AHEAD }, (isNear) => {
      setNearEnd(isNear);
      if (isNear) loadNext();
    });
  }, [box, end, cursorToLoad, isLoadingPage, loadNext]);

  const isOpenScene = ({ id }: SceneListItem) => route.page === "scene" && route.sceneId === id;

  const findNeighbour = (sceneId: string) => {
    const links = [...(box?.querySelectorAll<HTMLElement>("li:not([inert]) [data-scene]") ?? [])];
    const index = links.findIndex((link) => link.dataset.scene === sceneId);
    return links[index + 1] ?? links[index - 1] ?? getFallback();
  };

  const action = useSceneAction();
  const askToDelete = (scene: SceneListItem) => {
    nextFocus.current = null;
    setDeleting(scene);
  };

  const act = (type: RowAction, scene: SceneListItem) => {
    if (type === "delete") askToDelete(scene);
    else if (type === "newVersion") {
      navigate(newVersionPath(scene.id));
      onNavigate?.();
    } else move(type, scene);
  };

  const move = (type: SceneAction["type"], scene: SceneListItem) => {
    findNeighbour(scene.id)?.focus({ preventScroll: true });
    action.mutate({ type, scene });

    if (type === "archive") {
      showToast({
        kind: "success",
        text: <ArchivedText title={scene.title} />,
        about: scene.id,
        action: {
          label: TEXTS.scenes.undo,
          run: () => action.mutate({ type: "restore", scene }),
        },
      });
    }
  };

  // Also between two pages, so that the spinner does not start anew with each.
  const isLoading = query.isPending || isLoadingPage || (cursorToLoad !== null && isNearEnd);
  const retry = query.isLoadingError ? () => void query.refetch() : () => loadNext();

  return (
    <section
      aria-label={isArchive ? TEXTS.scenes.archiveLabel : TEXTS.scenes.listLabel}
      className="relative min-h-0 flex-1"
    >
      <div
        className="h-full overflow-y-auto overscroll-contain [&_:focus-visible]:-outline-offset-2"
        onScroll={() => setMenuOf(null)}
        ref={setBox}
      >
        {days.map((day) => (
          <Day
            day={day}
            isOpen={!closed.has(day.start)}
            key={day.start}
            onToggle={() => setClosed(toggled(closed, day.start))}
          >
            {day.scenes.map((scene) => (
              <SceneRow
                isCurrent={isOpenScene(scene)}
                key={scene.id}
                menu={{
                  isOpen: menuOf === scene.id,
                  onOpenChange: (isOpen) => setMenuOf(isOpen ? scene.id : null),
                  boundary: box,
                }}
                motion={
                  scene.id === leaving ? "leaving" : scene.id === entering ? "entering" : null
                }
                onAction={(type) => act(type, scene)}
                onNavigate={onNavigate}
                scene={scene}
              />
            ))}
          </Day>
        ))}
        {isArchive && list && rows.length === 0 && (
          <div
            aria-label={TEXTS.scenes.archiveEmpty}
            className="fade-in grid h-40 place-items-center text-wire"
            role="img"
          >
            <Archive aria-hidden className="size-7" strokeWidth={1.5} />
          </div>
        )}
        {(query.isLoadingError || nextPage.isError) && (
          <Button className="mt-2 w-full" onClick={retry} size="sm" variant="ghost">
            {TEXTS.tryAgain}
          </Button>
        )}
        {hasMore && <div className="h-10" />}
        <div className="h-px" ref={setEnd} />
      </div>
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-linear-to-b from-transparent to-background transition-opacity",
          isAtEnd && !isLoading && "opacity-0",
        )}
      />
      <div
        className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center"
        role="status"
      >
        {isLoading && (
          <span className="fade-in-late">
            <LoaderCircle
              aria-label={TEXTS.scenes.loading}
              className="size-4.5 animate-spin text-muted-foreground"
              role="img"
            />
          </span>
        )}
      </div>
      <DeleteSceneDialog
        getNextFocus={() => nextFocus.current?.() ?? null}
        onArchive={(scene) => {
          const neighbour = findNeighbour(scene.id);
          nextFocus.current = () => neighbour;
          move("archive", scene);
        }}
        onClose={() => setDeleting(null)}
        onDelete={(scene) => {
          const neighbour = findNeighbour(scene.id);
          // Without its scene the page changes, and the open dialog keeps the focus from the title.
          nextFocus.current = isOpenScene(scene)
            ? () => document.querySelector<HTMLElement>("h1")
            : () => neighbour;
        }}
        scene={deleting}
      />
    </section>
  );
}

/** Only the title gets shorter, so that what has happened to the scene is always seen. */
function ArchivedText({ title }: { title: string }) {
  return (
    <span className="flex whitespace-pre">
      {TEXTS.scenes.archivedBefore}
      <span className="truncate" title={title}>
        {title}
      </span>
      {TEXTS.scenes.archivedAfter}
    </span>
  );
}

interface DayProps {
  day: SceneDay;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}

function Day({ day, isOpen, onToggle, children }: DayProps) {
  return (
    <div className="mt-2 first:mt-0">
      <h2>
        <button
          aria-expanded={isOpen}
          className="queue-row !min-h-8 text-xs font-medium text-muted-foreground max-[560px]:!min-h-11"
          onClick={onToggle}
          type="button"
        >
          <ChevronRight
            aria-hidden
            className={cn("size-3.5 shrink-0 transition-transform", isOpen && "rotate-90")}
          />
          <span className="mr-auto truncate">{day.label}</span>
          {day.isComplete && <span className="mono">{day.scenes.length}</span>}
        </button>
      </h2>
      {isOpen && <ul className="flex flex-col gap-0.5">{children}</ul>}
    </div>
  );
}

function toggled(days: ReadonlySet<number>, start: number): ReadonlySet<number> {
  const next = new Set(days);
  if (!next.delete(start)) next.add(start);
  return next;
}

/** Always reports the current state first. */
function watch(
  target: Element,
  options: IntersectionObserverInit,
  onChange: (isInView: boolean) => void,
): () => void {
  const observer = new IntersectionObserver((entries) => {
    onChange(entries.at(-1)?.isIntersecting ?? false);
  }, options);
  observer.observe(target);

  return () => observer.disconnect();
}
