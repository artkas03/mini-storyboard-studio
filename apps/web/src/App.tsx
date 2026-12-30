import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LiveProvider } from "./store/LiveProvider.tsx";
import { Announcer } from "./lib/announce.tsx";
import { useRoute } from "./lib/route.ts";
import { Home } from "./scene/Home.tsx";
import { NewScene } from "./scene/NewScene.tsx";
import { ScenePage } from "./scene/ScenePage.tsx";
import { SettingsPage } from "./settings/SettingsPage.tsx";
import { Shell } from "./shell/Shell.tsx";

export function App({ client }: { client: QueryClient }) {
  return (
    <QueryClientProvider client={client}>
      <LiveProvider>
        <Shell>
          <Page />
        </Shell>
        <Announcer />
      </LiveProvider>
    </QueryClientProvider>
  );
}

function Page() {
  const route = useRoute();
  if (route.page === "home") return <Home />;
  if (route.page === "new") {
    return <NewScene from={route.from} key={route.from} />;
  }
  if (route.page === "settings") return <SettingsPage />;

  return <ScenePage key={route.sceneId} sceneId={route.sceneId} />;
}
