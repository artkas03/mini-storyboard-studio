import { Clapperboard, PanelLeft, Plus, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { newScenePath, settingsPath, useRoute } from "../lib/route.ts";
import { TEXTS } from "../texts.ts";
import { IconButton } from "../ui/button.tsx";
import { NavLink } from "./NavLink.tsx";
import { SceneList } from "./SceneList.tsx";

interface SidebarProps {
  isRail: boolean;
  /** Absent in the drawer, which is closed instead of collapsed. */
  onToggleRail?: () => void;
  onNavigate?: () => void;
}

export function Sidebar({ isRail, onToggleRail, onNavigate }: SidebarProps) {
  const route = useRoute();
  const toggle = useRef<HTMLButtonElement>(null);

  return (
    <div className="flex h-full flex-col gap-1 p-2">
      <div className={cn("flex h-10 items-center gap-2 pl-2", isRail && "justify-center pl-0")}>
        {!isRail && (
          <span className="mr-auto font-semibold whitespace-nowrap">{TEXTS.appName}</span>
        )}
        {onToggleRail && (
          <IconButton
            aria-expanded={!isRail}
            label={isRail ? TEXTS.nav.expand : TEXTS.nav.collapse}
            onClick={onToggleRail}
            ref={toggle}
          >
            <PanelLeft aria-hidden />
          </IconButton>
        )}
      </div>
      <PageLink
        className="mb-2 border border-input"
        isCurrent={route.page === "new"}
        isRail={isRail}
        label={TEXTS.nav.newScene}
        onNavigate={onNavigate}
        to={newScenePath}
      >
        <Plus aria-hidden className="size-4 shrink-0" />
      </PageLink>
      {isRail ? (
        <button
          aria-label={TEXTS.scenes.title}
          className={cn(
            "queue-row mb-auto justify-center px-0",
            route.page === "scene" && "bg-accent",
          )}
          onClick={() => {
            // This button is not there in the wide sidebar.
            toggle.current?.focus();
            onToggleRail?.();
          }}
          title={TEXTS.scenes.title}
          type="button"
        >
          <Clapperboard aria-hidden className="size-4 shrink-0" />
        </button>
      ) : (
        <SceneList onNavigate={onNavigate} />
      )}
      <PageLink
        isCurrent={route.page === "settings"}
        isRail={isRail}
        label={TEXTS.settings.title}
        onNavigate={onNavigate}
        to={settingsPath}
      >
        <SlidersHorizontal aria-hidden className="size-4 shrink-0" />
      </PageLink>
    </div>
  );
}

interface PageLinkProps {
  to: string;
  label: string;
  isCurrent: boolean;
  isRail: boolean;
  className?: string;
  onNavigate: (() => void) | undefined;
  children: ReactNode;
}

function PageLink({ label, isRail, isCurrent, className, children, ...props }: PageLinkProps) {
  return (
    <NavLink
      aria-label={isRail ? label : undefined}
      className={cn(
        "shrink-0 max-[560px]:min-h-11",
        isRail && "justify-center px-0",
        isCurrent && "bg-accent",
        className,
      )}
      isCurrent={isCurrent}
      title={label}
      {...props}
    >
      {children}
      {!isRail && <span className="truncate">{label}</span>}
    </NavLink>
  );
}
