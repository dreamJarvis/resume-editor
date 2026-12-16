/**
 * Client for open-source LLMs.
 *
 * - "ollama": a local Ollama server (native /api/chat, so the context window
 *   can be raised and JSON output forced).
 * - "openai-compatible": any host that serves open models behind the OpenAI
 *   chat-completions API (Groq, Together, OpenRouter, vLLM, LM Studio,
 *   llama.cpp server).
 *
 * Every answer is parsed as JSON and validated with a Zod schema; one retry
 * is made with the validation error when the model gets the shape wrong.
 */
import type { z } from "zod";
import type { AppConfig, LlmProvider } from "../config.ts";

export class LlmError extends Error {}

export interface LlmStatus {
	provider: LlmProvider;
	model: string;
	available: boolean;
	reason?: string;
}

export interface JsonRequest<T> {
	system: string;
	prompt: string;
	schema: z.ZodType<T>;
	/** Upper bound on generated tokens. */
	maxTokens?: number;
}

export interface LlmClient {
	readonly provider: LlmProvider;
	readonly model: string;
	status(): Promise<LlmStatus>;
	json<T>(request: JsonRequest<T>): Promise<T>;
	/** Model ids the server offers (OpenAI-compatible hosts only). */
	listModels?(): Promise<string[]>;
}

export interface LlmClientOptions {
	/** Report the model as available without checking; failures then come from the real call. */
	assumeAvailable?: boolean;
	/** Largest reply body read, in bytes. */
	maxResponseBytes?: number;
}

export type Message = { role: "system" | "user" | "assistant"; content: string };
export type ChatFn = (messages: Message[], maxTokens: number) => Promise<string>;
type FetchLike = typeof fetch;

/** Why fetch failed: its cause, which for refused connections is an AggregateError with an empty message. */
function networkReason(err: unknown): string {
	const cause = (err as { cause?: { message?: string; code?: string; errors?: Array<{ message?: string }> } }).cause;
	return cause?.message || cause?.errors?.[0]?.message || cause?.code || (err as Error).message;
}

function isTimeout(err: unknown) {
	const name = (err as Error)?.name;
	return name === "TimeoutError" || name === "AbortError";
}

/** Read a reply body, refusing to buffer more than `max` bytes. */
async function readText(res: Response, max: number, timeoutMs: number): Promise<string> {
	if (!res.body) return "";
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > max) {
				await reader.cancel().catch(() => undefined);
				throw new LlmError(`The model server's reply was larger than ${Math.round(max / 1_000_000)} MB`);
			}
			chunks.push(value);
		}
	} catch (err) {
		if (err instanceof LlmError) throw err;
		if (isTimeout(err)) throw new LlmError(`The model did not answer within ${Math.round(timeoutMs / 1000)}s`);
		throw new LlmError(`The model server's reply was cut off (${(err as Error).message})`);
	}
	return Buffer.concat(chunks).toString("utf8");
}

/** A short, safe description of a failed reply. Key errors never echo the provider's text, which can include part of the key. */
async function failure(res: Response, timeoutMs: number): Promise<LlmError> {
	if (res.status === 401 || res.status === 403) return new LlmError(`The AI provider rejected the API key (${res.status})`);
	const detail = (await readText(res, 64_000, timeoutMs).catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 200);
	if (res.status === 404) return new LlmError(`The AI provider returned 404; check the base URL and model name${detail ? ` (${detail})` : ""}`);
	if (res.status === 429) return new LlmError("The AI provider is rate limiting requests or the account is out of credit (429)");
	return new LlmError(`The model server returned ${res.status}${detail ? `: ${detail}` : ""}`);
}

/** Pull the JSON object out of a model reply (code fences, <think> blocks and chatter are ignored). */
export function extractJson(reply: string): unknown {
	const cleaned = reply
		.replace(/<think>[\s\S]*?<\/think>/gi, "")
		.replace(/```(?:json)?/gi, "")
		.trim();
	const start = cleaned.indexOf("{");
	const end = cleaned.lastIndexOf("}");
	if (start === -1 || end <= start) throw new LlmError("The model did not return JSON");
	try {
		return JSON.parse(cleaned.slice(start, end + 1));
	} catch {
		throw new LlmError("The model returned malformed JSON");
	}
}

/**
 * Ask for a JSON answer and validate it, with one retry that tells the model
 * what was wrong. Shared by every way of running a model.
 */
export async function jsonFromChat<T>(chat: ChatFn, { system, prompt, schema, maxTokens = 2048 }: JsonRequest<T>): Promise<T> {
	const messages: Message[] = [
		{ role: "system", content: system },
		{ role: "user", content: prompt },
	];
	let lastError = "";
	for (let attempt = 0; attempt < 2; attempt++) {
		const reply = await chat([...messages], maxTokens);
		let parsed: unknown;
		try {
			parsed = extractJson(reply);
		} catch (err) {
			lastError = (err as Error).message;
			messages.push({ role: "assistant", content: reply.slice(0, 4000) }, { role: "user", content: "That was not valid JSON. Reply with only the JSON object." });
			continue;
		}
		const result = schema.safeParse(parsed);
		if (result.success) return result.data;
		lastError = result.error.issues
			.slice(0, 5)
			.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
			.join("; ");
		messages.push(
			{ role: "assistant", content: reply.slice(0, 4000) },
			{ role: "user", content: `The JSON does not match the required shape (${lastError}). Reply with only the corrected JSON object.` },
		);
	}
	throw new LlmError(`The model's answer could not be used: ${lastError}`);
}

export function createLlmClient(config: Omit<AppConfig["llm"], "metered">, fetchImpl: FetchLike = fetch, options: LlmClientOptions = {}): LlmClient {
	const { provider, model } = config;
	const maxBytes = options.maxResponseBytes ?? 8_000_000;
	const authHeader: Record<string, string> = config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {};
	let cachedStatus: { at: number; value: LlmStatus } | null = null;
	// Some hosts reject response_format for some models; after one refusal, ask for JSON in the prompt only.
	let jsonMode = true;

	async function request(url: string, init: RequestInit, timeoutMs: number) {
		try {
			return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
		} catch (err) {
			if (isTimeout(err)) throw new LlmError(`The model did not answer within ${Math.round(timeoutMs / 1000)}s`);
			// fetch reports "fetch failed"; the cause says why (refused, DNS, blocked address…).
			throw new LlmError(`Could not reach the model server (${networkReason(err)})`);
		}
	}

	async function readJson<T>(res: Response, timeoutMs: number): Promise<T> {
		const text = await readText(res, maxBytes, timeoutMs);
		try {
			return JSON.parse(text) as T;
		} catch {
			throw new LlmError("The model server did not reply with JSON");
		}
	}

	async function chat(messages: Message[], maxTokens: number): Promise<string> {
		if (provider === "ollama") {
			const res = await request(
				`${config.ollamaBaseUrl}/api/chat`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						model,
						messages,
						stream: false,
						format: "json",
						options: { temperature: 0.2, num_ctx: config.numCtx, num_predict: maxTokens },
					}),
				},
				config.timeoutMs,
			);
			if (!res.ok) throw await failure(res, config.timeoutMs);
			const body = await readJson<{ message?: { content?: string } }>(res, config.timeoutMs);
			return body.message?.content ?? "";
		}
		if (provider === "openai-compatible") {
			if (!config.baseUrl) throw new LlmError("LLM_BASE_URL is not set");
			const res = await request(
				`${config.baseUrl}/chat/completions`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json", ...authHeader },
					body: JSON.stringify({
						model,
						messages,
						temperature: 0.2,
						max_tokens: maxTokens,
						...(jsonMode ? { response_format: { type: "json_object" } } : {}),
					}),
				},
				config.timeoutMs,
			);
			if (!res.ok) {
				const error = await failure(res, config.timeoutMs);
				if (res.status === 400 && jsonMode && /response_format|json_object|json mode/i.test(error.message)) {
					jsonMode = false;
					return chat(messages, maxTokens);
				}
				throw error;
			}
			const body = await readJson<{ choices?: Array<{ message?: { content?: string } }> }>(res, config.timeoutMs);
			return body.choices?.[0]?.message?.content ?? "";
		}
		throw new LlmError("No AI model is set up on this server");
	}

	async function checkStatus(): Promise<LlmStatus> {
		const base = { provider, model };
		if (provider === "none") return { ...base, available: false, reason: "no AI model is set up on this server" };
		try {
			if (provider === "ollama") {
				const res = await request(`${config.ollamaBaseUrl}/api/tags`, {}, 3000);
				if (!res.ok) return { ...base, available: false, reason: `Ollama returned ${res.status}` };
				const body = await readJson<{ models?: Array<{ name: string }> }>(res, 3000);
				const names = (body.models ?? []).map((m) => m.name);
				const pulled = names.some((n) => n === model || n === `${model}:latest`);
				return pulled
					? { ...base, available: true }
					: { ...base, available: false, reason: `Model ${model} is not pulled. Run: ollama pull ${model}` };
			}
			if (!config.baseUrl) return { ...base, available: false, reason: "LLM_BASE_URL is not set" };
			const res = await request(`${config.baseUrl}/models`, { headers: authHeader }, 5000);
			if (res.ok) return { ...base, available: true };
			return { ...base, available: false, reason: (await failure(res, 5000)).message };
		} catch (err) {
			const reason = (err as Error).message;
			if (provider === "ollama" && /ECONNREFUSED/.test(reason)) {
				return { ...base, available: false, reason: `Ollama is not running at ${config.ollamaBaseUrl}` };
			}
			return { ...base, available: false, reason };
		}
	}

	return {
		provider,
		model,
		async status() {
			if (options.assumeAvailable) return { provider, model, available: true };
			if (cachedStatus && Date.now() - cachedStatus.at < 30_000) return cachedStatus.value;
			const value = await checkStatus();
			cachedStatus = { at: Date.now(), value };
			return value;
		},
		json<T>(request: JsonRequest<T>): Promise<T> {
			return jsonFromChat(chat, request);
		},
		async listModels() {
			if (provider !== "openai-compatible" || !config.baseUrl) return [];
			const res = await request(`${config.baseUrl}/models`, { headers: authHeader }, 15_000);
			if (!res.ok) throw await failure(res, 15_000);
			const body = await readJson<unknown>(res, 15_000);
			const list: unknown[] = Array.isArray(body) ? body : Array.isArray((body as { data?: unknown })?.data) ? (body as { data: unknown[] }).data : [];
			const ids = list
				.map((m) => (typeof m === "string" ? m : (m as { id?: unknown })?.id))
				.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 200);
			return [...new Set(ids)].sort().slice(0, 1000);
		},
	};
}
