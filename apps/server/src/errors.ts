import type { ApiError } from "@storyboard/shared";
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ZodType } from "zod";

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly body: ApiError["error"],
  ) {
    super(body.message);
  }
}

export function notFound(message = "Не знайдено"): HttpError {
  return new HttpError(404, { code: "not_found", message });
}

export function conflict(message: string): HttpError {
  return new HttpError(409, { code: "conflict", message });
}

export function invalidFields(fields: Record<string, string>): HttpError {
  return new HttpError(400, {
    code: "validation_error",
    message: "Перевірте введені дані",
    fields,
  });
}

/**
 * Validates request data only. A failure to parse data from the database must stay
 * a 500 instead of looking like the user's mistake, hence no generic Zod handler.
 */
export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join(".") || "_"] ??= issue.message;

  throw invalidFields(fields);
}

export function registerErrorHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler(() => {
    throw notFound();
  });

  app.setErrorHandler<FastifyError | HttpError>(sendError);
}

export function sendError(
  error: FastifyError | HttpError,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  if (error instanceof HttpError) {
    const body: ApiError = { error: error.body };
    return reply.code(error.statusCode).send(body);
  }

  const status = error.statusCode ?? 500;
  if (status < 500) {
    const body: ApiError = { error: { code: "bad_request", message: "Некоректний запит" } };
    return reply.code(status).send(body);
  }

  request.log.error(error);
  const body: ApiError = {
    error: { code: "internal_error", message: "Помилка сервера. Спробуйте ще раз." },
  };
  return reply.code(500).send(body);
}
