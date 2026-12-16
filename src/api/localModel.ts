/** @format */

/**
 * A model on the user's own computer (Ollama, LM Studio, a llama.cpp server).
 * Our server cannot reach the user's localhost, so this browser runs the model:
 * the server sends the prompts it needs answered, and checks the answers when
 * the request is sent again with them (see server/src/llm/relay.ts). Nothing
 * here counts against the daily AI allowance.
 */
import { ModelCall } from "./types";

/** Ollama's own API (lets us raise the context window), or the OpenAI-compatible API. */
export type LocalApi = "ollama" | "openai";

export interface LocalModelSettings {
	local?: LocalApi;
	baseUrl: string;
	apiKey: string;
	model: string;
}

export interface LocalTestResult {
	ok: boolean;
	models: string[];
	latencyMs?: number;
	error?: string;
}

/** Room for a long resume plus the answer; the Ollama default is smaller. */
const NUM_CTX = 8192;
/** Local models on a laptop can take minutes for a long answer. */
const TIMEOUT_MS = 10 * 60_000;

export class LocalModelError extends Error {}

const trimBase = (url: string) => url.trim().replace(/\/+$/, "");

/** Why the browser could not reach the model: usually not running, or the site is not allowed. */
function unreachable(baseUrl: string): LocalModelError {
	const origin = window.location.origin;
	return new LocalModelError(
		`Could not reach ${trimBase(baseUrl)} from this page. Check that the model server is running and that it allows ${origin}` +
			` (for Ollama, set OLLAMA_ORIGINS=${origin} and restart it; in LM Studio, turn on CORS).`
	);
}

async function send(baseUrl: string, path: string, init: RequestInit = {}, apiKey = "", timeoutMs = TIMEOUT_MS): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(`${trimBase(baseUrl)}${path}`, {
			...init,
			headers: {
				...(init.body ? { "Content-Type": "application/json" } : {}),
				...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
			},
			signal: controller.signal,
		});
	} catch (err) {
		if (controller.signal.aborted) throw new LocalModelError(`The model did not answer within ${Math.round(timeoutMs / 60_000)} minutes.`);
		throw unreachable(baseUrl);
	} finally {
		clearTimeout(timer);
	}
}

async function failure(res: Response): Promise<LocalModelError> {
	const text = (await res.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 200);
	if (res.status === 404) return new LocalModelError(`The model server returned 404; check the address and the model name${text ? ` (${text})` : ""}.`);
	if (res.status === 403) return new LocalModelError(`The model server refused this site (403). Allow ${window.location.origin} in its settings.`);
	return new LocalModelError(`The model server returned ${res.status}${text ? `: ${text}` : ""}.`);
}

/** Run one model call and return the model's raw reply; the server checks it. */
export async function runLocalCall(settings: LocalModelSettings, call: ModelCall): Promise<string> {
	const { baseUrl, apiKey, model } = settings;
	if (settings.local === "ollama") {
		const res = await send(baseUrl, "/api/chat", {
			method: "POST",
			body: JSON.stringify({
				model,
				messages: call.messages,
				stream: false,
				format: "json",
				options: { temperature: 0.2, num_ctx: NUM_CTX, num_predict: call.maxTokens },
			}),
		});
		if (!res.ok) throw await failure(res);
		const body = (await res.json().catch(() => null)) as { message?: { content?: string } } | null;
		return body?.message?.content ?? "";
	}
	const chat = (jsonMode: boolean) =>
		send(
			baseUrl,
			"/chat/completions",
			{
				method: "POST",
				body: JSON.stringify({
					model,
					messages: call.messages,
					temperature: 0.2,
					max_tokens: call.maxTokens,
					...(jsonMode ? { response_format: { type: "json_object" } } : {}),
				}),
			},
			apiKey
		);
	let res = await chat(true);
	if (res.status === 400) {
		// Some servers (LM Studio) refuse JSON mode; the prompt asks for JSON anyway.
		const error = await failure(res);
		if (!/response_format|json/i.test(error.message)) throw error;
		res = await chat(false);
	}
	if (!res.ok) throw await failure(res);
	const body = (await res.json().catch(() => null)) as { choices?: Array<{ message?: { content?: string } }> } | null;
	return body?.choices?.[0]?.message?.content ?? "";
}

/** The models the server has. */
export async function listLocalModels(settings: Omit<LocalModelSettings, "model">): Promise<string[]> {
	const ollama = settings.local === "ollama";
	const res = await send(settings.baseUrl, ollama ? "/api/tags" : "/models", {}, settings.apiKey, 15_000);
	if (!res.ok) throw await failure(res);
	const body = (await res.json().catch(() => null)) as { models?: Array<{ name?: unknown }>; data?: Array<{ id?: unknown }> } | null;
	const names = ollama ? (body?.models ?? []).map((m) => m.name) : (body?.data ?? []).map((m) => m.id);
	return Array.from(new Set(names.filter((n): n is string => typeof n === "string" && n.length > 0))).sort();
}

/** Check the model answers before the settings are saved. */
export async function testLocalModel(settings: LocalModelSettings): Promise<LocalTestResult> {
	let models: string[] = [];
	try {
		models = await listLocalModels(settings);
		if (settings.local === "ollama" && models.length && !models.some((m) => m === settings.model || m === `${settings.model}:latest`)) {
			return { ok: false, models, error: `${settings.model} is not on this computer yet. Run: ollama pull ${settings.model}` };
		}
		const started = Date.now();
		const reply = await runLocalCall(settings, {
			id: "test",
			messages: [
				{ role: "system", content: "Reply with a single JSON object and nothing else." },
				{ role: "user", content: 'Reply with {"ok": true}.' },
			],
			maxTokens: 20,
		});
		if (!reply.includes("{")) return { ok: false, models, error: "The model answered, but not with JSON. Try another model." };
		return { ok: true, models, latencyMs: Date.now() - started };
	} catch (err) {
		return { ok: false, models, error: err instanceof Error ? err.message : "The model did not answer." };
	}
}
