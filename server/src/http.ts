import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";

export class HttpError extends Error {
	constructor(
		public status: number,
		public code: string,
		message: string,
		public details?: unknown,
	) {
		super(message);
	}
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
	if (err instanceof HttpError) {
		res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
		return;
	}
	if (err instanceof ZodError) {
		res.status(400).json({
			error: {
				code: "VALIDATION_ERROR",
				message: err.issues[0]?.message ?? "Invalid request",
				details: err.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
			},
		});
		return;
	}
	const anyErr = err as { type?: string; status?: number; code?: string; message?: string };
	if (anyErr?.type === "entity.too.large") {
		res.status(413).json({ error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" } });
		return;
	}
	if (anyErr?.code === "LIMIT_FILE_SIZE") {
		res.status(413).json({ error: { code: "FILE_TOO_LARGE", message: "File is larger than 5 MB" } });
		return;
	}
	if (anyErr?.type === "entity.parse.failed") {
		res.status(400).json({ error: { code: "INVALID_JSON", message: "Request body is not valid JSON" } });
		return;
	}
	console.error(err);
	res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
}
