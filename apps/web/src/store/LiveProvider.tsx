import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { applyEvent } from "./events.ts";
import { LiveUpdates } from "./liveUpdates.ts";

/** A server restart in development takes a moment and is not worth a warning. */
const WARN_AFTER_MS = 2500;

const ConnectionLost = createContext(false);
export const useConnectionLost = () => useContext(ConnectionLost);

export function LiveProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [lost, setLost] = useState(false);

  useEffect(() => {
    const live = new LiveUpdates({
      onEvent: (event) => applyEvent(client, event),
      onConnected: () => void client.invalidateQueries(),
    });

    let timer: number | undefined;
    const unsubscribe = live.subscribe(() => {
      window.clearTimeout(timer);
      if (live.isConnected()) setLost(false);
      else timer = window.setTimeout(() => setLost(true), WARN_AFTER_MS);
    });
    const stop = live.start();

    return () => {
      window.clearTimeout(timer);
      unsubscribe();
      stop();
    };
  }, [client]);

  return <ConnectionLost value={lost}>{children}</ConnectionLost>;
}
