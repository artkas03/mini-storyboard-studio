import { z } from "zod";

export const characterSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  look: z.string(),
  outfit: z.string(),
});
export type Character = z.infer<typeof characterSchema>;

export const validationIssueSchema = z.object({
  code: z.enum([
    "duration_out_of_range",
    "unknown_character",
    "line_too_long",
    "text_changed",
    "text_out_of_order",
    "text_missing",
    "text_not_checked",
    "wrong_speaker",
  ]),
  message: z.string(),
  actual: z.union([z.string(), z.number()]).optional(),
  limit: z.union([z.string(), z.number()]).optional(),
});
export type ValidationIssue = z.infer<typeof validationIssueSchema>;

export const breakdownStatusSchema = z.enum(["draft", "processing", "ready", "failed"]);
export type BreakdownStatus = z.infer<typeof breakdownStatusSchema>;

export const breakdownErrorCodeSchema = z.enum([
  "missing_key",
  "invalid_key",
  "model_not_found",
  "request_rejected",
  "rate_limited",
  "overloaded",
  "timeout",
  "network",
  "blocked",
  "unusable_answer",
  "interrupted",
  "internal",
]);
export type BreakdownErrorCode = z.infer<typeof breakdownErrorCodeSchema>;

export const breakdownModelSchema = z.object({
  name: z.string().min(1),
  isReserve: z.boolean(),
});
export type BreakdownModel = z.infer<typeof breakdownModelSchema>;

export const sceneSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  sourceText: z.string(),
  breakdownStatus: breakdownStatusSchema,
  breakdownError: z.string().nullable(),
  breakdownErrorCode: breakdownErrorCodeSchema.nullable(),
  breakdownStartedAt: z.iso.datetime().nullable(),
  breakdownIssues: z.array(validationIssueSchema),
  breakdownModel: breakdownModelSchema.nullable(),
  createdAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
});
export type Scene = z.infer<typeof sceneSchema>;

export const shotLineSchema = z.object({
  speaker: z.string().min(1),
  text: z.string().min(1),
});
export type ShotLine = z.infer<typeof shotLineSchema>;

/** Limits are deliberately not checked: an invalid shot is also stored and shown. */
export const shotSchema = z.object({
  id: z.string().min(1),
  sceneId: z.string().min(1),
  n: z.int().positive(),
  duration: z.number(),
  characters: z.array(z.string()),
  action: z.string(),
  line: shotLineSchema.nullable(),
  location: z.string(),
  timeOfDay: z.string(),
  outfits: z.record(z.string(), z.string()),
  version: z.int().positive(),
  breakdownIssues: z.array(validationIssueSchema),
  approvedTakeId: z.string().nullable(),
});
export type Shot = z.infer<typeof shotSchema>;

export const takeStatusSchema = z.enum(["queued", "generating", "done", "error"]);
export type TakeStatus = z.infer<typeof takeStatusSchema>;

export const takeErrorCodeSchema = z.enum(["generation_failed", "internal"]);
export type TakeErrorCode = z.infer<typeof takeErrorCodeSchema>;

export const takeSchema = z.object({
  id: z.string().min(1),
  shotId: z.string().min(1),
  shotVersion: z.int().positive(),
  status: takeStatusSchema,
  prompt: z.string(),
  seed: z.string().min(1),
  imageUrl: z.url({ protocol: /^https$/ }).nullable(),
  error: z.string().nullable(),
  errorCode: takeErrorCodeSchema.nullable(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
});
export type Take = z.infer<typeof takeSchema>;
