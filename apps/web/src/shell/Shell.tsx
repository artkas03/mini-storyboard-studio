import { Menu } from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn } from "../lib/cn.ts";
import { localStore } from "../lib/storage.ts";
import { Toaster } from "../lib/toast.tsx";
import { TEXTS } from "../texts.ts";
import { IconButton } from "../ui/button.tsx";
import { Dialog, DrawerContent } from "../ui/dialog.tsx";
import { Sidebar } from "./Sidebar.tsx";

const RAIL_KEY = "sidebar-rail";
const RAIL_BELOW_PX = 1500;

function startsAsRail(): boolean {
  const chosen = localStore.get(RAIL_KEY);
  return chosen === null ? window.innerWidth < RAIL_BELOW_PX : chosen === "true";
}

export function Shell({ children }: { children: ReactNode }) {
  const [isRail, setRail] = useState(startsAsRail);
  const [isDrawerOpen, setDrawerOpen] = useState(false);

  const toggleRail = () => {
    localStore.set(RAIL_KEY, String(!isRail));
    setRail(!isRail);
  };

  return (
    <div className="flex min-h-screen items-start">
      <nav
        aria-label={TEXTS.nav.label}
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 border-r bg-background tablet:block",
          isRail ? "w-[57px]" : "w-62",
        )}
      >
        <Sidebar isRail={isRail} onToggleRail={toggleRail} />
      </nav>
      <div className="min-w-0 flex-1">
        <div className="flex h-13 items-center gap-2 border-b bg-background px-3 tablet:hidden">
          <Dialog onOpenChange={setDrawerOpen} open={isDrawerOpen}>
            <IconButton
              aria-expanded={isDrawerOpen}
              aria-haspopup="dialog"
              label={TEXTS.nav.open}
              onClick={() => setDrawerOpen(true)}
            >
              <Menu aria-hidden />
            </IconButton>
            <DrawerContent title={TEXTS.nav.label}>
              <Sidebar isRail={false} onNavigate={() => setDrawerOpen(false)} />
              <Toaster />
            </DrawerContent>
          </Dialog>
          <span className="font-semibold">{TEXTS.appName}</span>
        </div>
        {children}
      </div>
      {/* An open drawer keeps the focus inside, so it shows the toasts itself. */}
      {!isDrawerOpen && <Toaster />}
    </div>
  );
}
