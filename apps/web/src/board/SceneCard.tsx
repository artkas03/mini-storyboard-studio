import type { Character, SceneDetail } from "@storyboard/shared";
import { useQuery } from "@tanstack/react-query";
import { Clock, FilePen } from "lucide-react";
import { SceneCharacters } from "../characters/SceneCharacters.tsx";
import { formatSeconds } from "../lib/clock.tsx";
import { navigate, newVersionPath } from "../lib/route.ts";
import { modelsQuery } from "../store/queries.ts";
import { TEXTS } from "../texts.ts";
import { IconButton } from "../ui/button.tsx";
import { IconText } from "../ui/IconText.tsx";
import { Wires } from "../ui/Wires.tsx";

interface SceneCardProps {
  detail: SceneDetail;
  characters: readonly Character[];
}

export function SceneCard({ detail: { scene, shots }, characters }: SceneCardProps) {
  const time = formatSeconds(shots.reduce((sum, shot) => sum + shot.duration, 0));
  const idsInScene = [
    ...new Set(shots.flatMap((s) => [...s.characters, ...(s.line ? [s.line.speaker] : [])])),
  ];

  return (
    <section aria-label={TEXTS.newScene.scene} className="node">
      <Wires from={false} />
      <header className="node-title">
        <h2 className="mr-auto text-sm font-semibold">{TEXTS.newScene.scene}</h2>
        <IconText
          className="text-muted-foreground"
          icon={Clock}
          label={TEXTS.board.duration(time)}
          text={time}
        />
        <IconButton
          label={TEXTS.board.newVersion}
          onClick={() => navigate(newVersionPath(scene.id))}
        >
          <FilePen aria-hidden />
        </IconButton>
      </header>
      <div className="node-body">
        {scene.breakdownModel?.isReserve && <ReserveNote name={scene.breakdownModel.name} />}
        <pre
          aria-label={TEXTS.board.sceneText}
          className="mono min-h-0 flex-1 overflow-auto px-4 py-3 text-sm leading-[1.35] whitespace-pre-wrap -outline-offset-2"
          tabIndex={0}
        >
          {scene.sourceText}
        </pre>
        <SceneCharacters characters={characters} idsInScene={idsInScene} />
      </div>
    </section>
  );
}

/** The list of models may come later, or not know this one any more. */
function ReserveNote({ name }: { name: string }) {
  const { data: models } = useQuery(modelsQuery);
  const title = models?.find((model) => model.name === name)?.title ?? name;

  return (
    <p className="shrink-0 truncate px-4 pt-2 text-[13px] leading-5 text-muted-foreground" title={name}>
      {TEXTS.board.splitByReserve(title)}
    </p>
  );
}
