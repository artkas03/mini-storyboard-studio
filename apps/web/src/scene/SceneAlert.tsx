import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { TEXTS } from "../texts.ts";

interface SceneAlertProps {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}

export function SceneAlert({ title, children, action }: SceneAlertProps) {
  return (
    <div
      className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[10px] border border-destructive bg-destructive-soft p-4"
      role="alert"
    >
      <TriangleAlert aria-hidden className="size-5.5 shrink-0 text-destructive" />
      <div className="min-w-0 flex-[1_1_320px] max-[560px]:basis-52">
        <strong className="font-semibold">{title}</strong>
        <div className="mt-0.5">{children}</div>
      </div>
      {action}
    </div>
  );
}

export function KeyHelp({ isWrong = false }: { isWrong?: boolean }) {
  const { add, toFile, check, inFile, restart, getKey } = TEXTS.newScene.keyHelp;

  return (
    <>
      <p>
        {isWrong ? check : add} <code className="mono">GEMINI_API_KEY</code>{" "}
        {isWrong ? inFile : toFile}{" "}
        <code className="mono">.env</code> {restart}
      </p>
      <a
        className="underline underline-offset-4 hover:text-[#d4d4d4]"
        href="https://aistudio.google.com/apikey"
        rel="noreferrer"
        target="_blank"
      >
        {getKey}
      </a>
    </>
  );
}
