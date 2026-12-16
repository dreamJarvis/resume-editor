/**
 * "A model on this computer": Ollama, LM Studio or a llama.cpp server running
 * on the user's own machine. The server cannot reach it (it is on the user's
 * localhost), but the user's browser can, so the browser runs the model and
 * the server only writes the prompts and checks the answers:
 *
 * 1. The browser sends an AI request with the `X-LLM-Local` header.
 * 2. The request runs as usual with a relay client. A model call that has no
 *    answer yet is recorded, and the route replies with the calls to run.
 * 3. The browser runs them on its model and sends the same request again,
 *    with the answers keyed by call id. Prompts are deterministic, so the same
 *    calls come up and are answered from what the browser sent.
 *
 * Usually one round; one more when an answer had the wrong shape and the
 * model is asked to correct it. Answers are untrusted text and go through the
 * same JSON parsing, schema checks and guardrails as any model's answer. The
 * server's model and the daily allowance are not involved, so these requests
 * are not counted.
 */
import { createHash } from "node:crypto";
import type { Request } from "express";
import { z } from "zod";
import { HttpError } from "../http.ts";
import { jsonFromChat, LlmError, type LlmClient, type Message } from "./client.ts";

export const LOCAL_LLM_HEADERS = {
	/** The model's name, shown with the results; its presence asks for the relay. */
	model: "x-llm-local",
	/** Set when the browser could not run its model: results then come from rules, saying why. */
	error: "x-llm-local-error",
} as const;

/** A model call for the browser to run. */
export interface ModelCall {
	id: string;
	messages: Message[];
	maxTokens: number;
}

export interface RelaySession {
	llm: LlmClient;
	/** Calls the browser still has to run; empty when the request is complete. */
	pending(): ModelCall[];
}

const MAX_ANSWERS = 20;
const MAX_ANSWER_CHARS = 100_000;

const answersSchema = z
	.record(z.string().regex(/^[a-f0-9]{32}$/), z.string().max(MAX_ANSWER_CHARS))
	.refine((answers) => Object.keys(answers).length <= MAX_ANSWERS, `At most ${MAX_ANSWERS} model answers`);

export function callId(messages: Message[], maxTokens: number): string {
	return createHash("sha256").update(JSON.stringify({ messages, maxTokens })).digest("hex").slice(0, 32);
}

/** The answers the browser sent: a JSON body field, or a form field (uploads). */
export function readModelAnswers(req: Request): Map<string, string> {
	let raw: unknown = (req.body as { modelAnswers?: unknown } | undefined)?.modelAnswers;
	if (raw === undefined || raw === "") return new Map();
	if (typeof raw === "string") {
		try {
			raw = JSON.parse(raw);
		} catch {
			throw new HttpError(400, "BAD_MODEL_ANSWERS", "The model answers could not be read.");
		}
	}
	const parsed = answersSchema.safeParse(raw);
	if (!parsed.success) throw new HttpError(400, "BAD_MODEL_ANSWERS", "The model answers could not be read.");
	return new Map(Object.entries(parsed.data));
}

/** The local-model settings of a request, or null when it does not ask for one. */
export function readLocalModel(req: Request): { model: string; error?: string } | null {
	const model = req.get(LOCAL_LLM_HEADERS.model)?.trim();
	if (!model) return null;
	const error = req.get(LOCAL_LLM_HEADERS.error)?.trim();
	return { model: model.slice(0, 100), ...(error ? { error: error.slice(0, 300) } : {}) };
}

export function createRelaySession(model: string, answers: Map<string, string>, browserError?: string): RelaySession {
	const pending = new Map<string, ModelCall>();
	const llm: LlmClient = {
		provider: "openai-compatible",
		model,
		async status() {
			return browserError
				? { provider: "openai-compatible", model, available: false, reason: browserError }
				: { provider: "openai-compatible", model, available: true };
		},
		json(request) {
			return jsonFromChat(async (messages, maxTokens) => {
				const id = callId(messages, maxTokens);
				const answer = answers.get(id);
				if (answer !== undefined) return answer;
				pending.set(id, { id, messages, maxTokens });
				throw new LlmError("Waiting for the model on your computer");
			}, request);
		},
	};
	return { llm, pending: () => [...pending.values()] };
}
