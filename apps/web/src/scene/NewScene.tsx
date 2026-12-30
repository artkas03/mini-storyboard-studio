import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage, isNotFound } from "../api.ts";
import { healthQuery, sceneQuery } from "../store/queries.ts";
import { sceneListQuery } from "../store/sceneList.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { PageTitle } from "../ui/PageTitle.tsx";
import { KeyHelp, SceneAlert } from "./SceneAlert.tsx";
import { SceneForm } from "./SceneForm.tsx";

interface NewSceneProps {
  /** The scene whose text the form starts with. */
  from: string | null;
}

export function NewScene({ from }: NewSceneProps) {
  const source = useQuery({ ...sceneQuery(from ?? ""), enabled: from !== null });
  // Kept, so that nothing happens to the text when that scene is deleted meanwhile.
  const [prefill, setPrefill] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  if (prefill === null && source.data) setPrefill(source.data.scene.sourceText);

  const text = typed ?? prefill ?? "";
  const isGone = isNotFound(source.error);
  const isNewVersion = from !== null && !isGone;
  const { data: health } = useQuery(healthQuery);

  // Decided once, so that the form does not move when the first scene appears in the list.
  const [isFirstVisit, setFirstVisit] = useState<boolean | null>(null);
  const { data: list } = useQuery(sceneListQuery(false));
  if (isFirstVisit === null && list) {
    setFirstVisit(list.scenes.length === 0 && list.archivedCount === 0);
  }

  return (
    <main className="mx-auto max-w-[1180px] px-6 pt-8 pb-12 max-[560px]:px-3">
      <PageTitle>{isNewVersion ? TEXTS.newScene.versionTitle : TEXTS.newScene.title}</PageTitle>
      {/* Always there: the list comes later than the form, which must not move. */}
      <p className="mb-3 min-h-5 text-sm leading-5 text-muted-foreground">
        {isFirstVisit && from === null && (
          <span className="fade-in">{TEXTS.newScene.intro}</span>
        )}
      </p>
      {health && !health.llm.configured && (
        <SceneAlert title={TEXTS.failure.title("missing_key")}>
          <KeyHelp />
        </SceneAlert>
      )}
      {source.isLoadingError && !isGone && (
        <SceneAlert
          action={<Button onClick={() => void source.refetch()}>{TEXTS.tryAgain}</Button>}
          title={TEXTS.newScene.sourceUnavailable}
        >
          <p>{errorMessage(source.error)}</p>
        </SceneAlert>
      )}
      <SceneForm
        isFocused={prefill !== null}
        isLoading={source.isLoading}
        isNewVersion={isNewVersion}
        onChange={setTyped}
        savedText={prefill ?? ""}
        text={text}
      />
    </main>
  );
}
