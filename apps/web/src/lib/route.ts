import { useSyncExternalStore } from "react";

export type Route =
  | { page: "home" }
  | { page: "new"; from: string | null }
  | { page: "settings" }
  | { page: "scene"; sceneId: string };

const NAVIGATED = "app:navigated";

export const newScenePath = "/new";
/** The form with the text of a scene, to make another scene of it. */
export const newVersionPath = (sceneId: string) =>
  `${newScenePath}?from=${encodeURIComponent(sceneId)}`;
export const settingsPath = "/settings";
export const scenePath = (sceneId: string) => `/scenes/${encodeURIComponent(sceneId)}`;

/** Where the page is, as `navigate` takes it. */
const currentPath = () => window.location.pathname + window.location.search;

function parseRoute(address: string): Route {
  const [pathname = "", search] = address.split("?", 2);
  const path = pathname.replace(/\/$/, "");
  if (path === newScenePath) return { page: "new", from: new URLSearchParams(search).get("from") };
  if (path === settingsPath) return { page: "settings" };

  const match = /^\/scenes\/([^/]+)$/.exec(path);
  return match?.[1] ? { page: "scene", sceneId: decodeSegment(match[1]) } : { page: "home" };
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

type AskToLeave = (go: () => void) => void;
let askToLeave: AskToLeave | null = null;

/** Until it is undone, `ask` decides about leaving the page and calls `go` to leave. */
export function blockLeaving(ask: AskToLeave): () => void {
  askToLeave = ask;
  return () => {
    askToLeave = null;
  };
}

interface NavigateOptions {
  replace?: boolean;
  /** Nothing can be lost any more. */
  isSaved?: boolean;
}

export function navigate(path: string, options: NavigateOptions = {}): void {
  const isLeaving = path !== currentPath();
  if (isLeaving && askToLeave && !options.isSaved) askToLeave(() => go(path, options));
  else go(path, options);
}

function go(path: string, { replace = false }: NavigateOptions): void {
  if (path !== currentPath()) {
    if (replace) window.history.replaceState(null, "", path);
    else window.history.pushState(null, "", path);
    window.scrollTo(0, 0);
  }

  window.dispatchEvent(new Event(NAVIGATED));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener(NAVIGATED, onChange);

  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(NAVIGATED, onChange);
  };
}

export const currentRoute = () => parseRoute(currentPath());

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, currentPath));
}
