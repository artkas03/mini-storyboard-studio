import { errorMessage, isNotFound } from "../api.ts";
import { Board } from "../board/Board.tsx";
import { useSceneDetail } from "../store/useSceneData.ts";
import { navigate, newScenePath } from "../lib/route.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { PageTitle } from "../ui/PageTitle.tsx";
import { BoardSkeleton } from "./BoardSkeleton.tsx";
import { FailedScene } from "./FailedScene.tsx";
import { Splitting } from "./Splitting.tsx";

export function ScenePage({ sceneId }: { sceneId: string }) {
  const { data, error, refetch } = useSceneDetail(sceneId);

  if (isNotFound(error)) return <MissingScene />;
  if (!data) {
    return error ? (
      <UnavailableScene onRetry={() => void refetch()} reason={errorMessage(error)} />
    ) : (
      <LoadingScene />
    );
  }

  const { scene } = data;
  if (scene.breakdownStatus === "processing") return <Splitting scene={scene} />;
  if (scene.breakdownStatus === "ready") {
    return (
      <main>
        <Board detail={data} />
      </main>
    );
  }

  return <FailedScene scene={scene} />;
}

export function LoadingScene() {
  return (
    <main aria-busy>
      <p className="sr-only" role="status">
        {TEXTS.loading}
      </p>
      <BoardSkeleton />
    </main>
  );
}

function MissingScene() {
  return (
    <main className="mx-auto flex max-w-xl flex-col items-start gap-4 px-6 py-16">
      <PageTitle>{TEXTS.sceneMissing.title}</PageTitle>
      <p className="text-muted-foreground">{TEXTS.sceneMissing.text}</p>
      <Button onClick={() => navigate(newScenePath)}>{TEXTS.nav.newScene}</Button>
    </main>
  );
}

function UnavailableScene({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  return (
    <main className="mx-auto flex max-w-xl flex-col items-start gap-4 px-6 py-16">
      <PageTitle>{TEXTS.sceneUnavailable}</PageTitle>
      <p role="alert">{reason}</p>
      <Button onClick={onRetry}>{TEXTS.tryAgain}</Button>
    </main>
  );
}
