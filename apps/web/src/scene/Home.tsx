import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { navigate, newScenePath, scenePath } from "../lib/route.ts";
import { sceneListQuery } from "../store/sceneList.ts";
import { LoadingScene } from "./ScenePage.tsx";

/** The first page of the app: the newest scene, or a new one when there are none. */
export function Home() {
  const { data, isPending } = useQuery(sceneListQuery(false));
  const newest = data?.scenes[0];

  useEffect(() => {
    if (!isPending) navigate(newest ? scenePath(newest.id) : newScenePath, { replace: true });
  }, [isPending, newest]);

  return <LoadingScene />;
}
