import type { ZodError } from "zod";

/** The first message about each of the fields. */
export function firstIssues<Name extends string>(
  error: ZodError,
  names: readonly Name[],
): Partial<Record<Name, string>> {
  const messages: Partial<Record<Name, string>> = {};

  for (const { path, message } of error.issues) {
    const name = names.find((known) => known === path[0]);
    if (name) messages[name] ??= message;
  }

  return messages;
}
