import { useEffect, useState } from "react";
import { blockLeaving } from "../lib/route.ts";
import { DiscardDialog } from "./DiscardDialog.tsx";

/**
 * Asks before the page is left. Mounted only while there is something to lose.
 * The browser's Back is not covered: it cannot be stopped, only undone afterwards.
 */
export function LeaveGuard() {
  const [leave, setLeave] = useState<(() => void) | null>(null);

  useEffect(() => {
    const unblock = blockLeaving((go) => setLeave(() => go));
    const askInBrowser = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", askInBrowser);

    return () => {
      unblock();
      window.removeEventListener("beforeunload", askInBrowser);
    };
  }, []);

  return (
    <DiscardDialog
      isOpen={leave !== null}
      onDiscard={() => leave?.()}
      onStay={() => setLeave(null)}
    />
  );
}
