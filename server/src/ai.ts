/**
 * Who runs the AI model for a request, and the free plan's daily AI allowance.
 *
 * - With the user's own API key (sent in headers), their provider runs the
 *   model and nothing is counted.
 * - With a model on the user's own computer, their browser runs it (see
 *   llm/relay.ts) and nothing is counted either.
 * - Otherwise the server's model runs it. When that model is the server's own
 *   (Ollama) it costs nothing per use and is unlimited. When it is a hosted,
 *   paid provider, each AI use on the free plan is reserved before the call, so parallel requests cannot go over the limit,
 *   and given back when the model was not used after all (unreachable,
 *   failed, or its answer was unusable).
 * - When the allowance is used up the request still succeeds, with
 *   rule-based results and `limited: true`.
 */
import type { Request } from "express";
import type { AppConfig } from "./config.ts";
import type { Repository, User } from "./db.ts";
import { HttpError } from "./http.ts";
import type { LlmClient } from "./llm/client.ts";
import { createOwnLlmClient, readOwnLlmSettings, type OwnLlmSettings } from "./llm/ownKey.ts";
import { createRelaySession, readLocalModel, readModelAnswers, type ModelCall } from "./llm/relay.ts";

export interface AiAllowance {
	/** AI uses per day on the server's model; null when the plan has no limit. */
	limit: number | null;
	used: number;
	remaining: number | null;
	/** When the count starts again (midnight UTC). */
	resetsAt: string;
	/** Whether the server has an AI model of its own; without one, AI needs the user's own model. */
	serverModel: boolean;
}

export type AiVia = "server" | "own-key" | "local";

/** What happened with AI on one request. */
export interface AiMeta {
	used: boolean;
	via?: AiVia;
	model?: string;
	error?: string;
	/** Skipped because today's free AI uses are used up. */
	limited?: boolean;
}

export interface AiSession {
	/** The model to call; undefined means rules only. */
	llm?: LlmClient;
	via?: AiVia;
	limited: boolean;
	/** Model calls the user's browser still has to run (local model only); reply with these instead of a result. */
	pending(): ModelCall[];
	/** Call once, when the work is done. Returns the allowance after this request. */
	finish(aiUsed: boolean): Promise<AiAllowance>;
}

const none = (): ModelCall[] => [];

export function utcDay(now: Date): string {
	return now.toISOString().slice(0, 10);
}

export function nextUtcMidnight(now: Date): string {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

export function aiMeta(session: AiSession, used: boolean, error?: string): AiMeta {
	if (session.limited) return { used: false, limited: true };
	return { used, via: session.via, model: session.llm?.model, ...(used || !error ? {} : { error }) };
}

export function createAiGate(deps: {
	repo: Repository;
	llm: LlmClient;
	config: AppConfig;
	ownLlmFetch: typeof fetch;
	now?: () => Date;
}) {
	const { repo, llm, config, ownLlmFetch } = deps;
	const now = deps.now ?? (() => new Date());
	const dailyLimit = (user: User) => (user.plan === "free" && config.llm.metered ? config.freeDailyAiLimit : null);

	async function allowance(user: User): Promise<AiAllowance> {
		const at = now();
		const limit = dailyLimit(user);
		const used = await repo.aiUsesOn(user.id, utcDay(at));
		return {
			limit,
			used,
			remaining: limit === null ? null : Math.max(0, limit - used),
			resetsAt: nextUtcMidnight(at),
			serverModel: llm.provider !== "none",
		};
	}

	/** The user's own model settings from the request headers, or null. */
	function ownSettings(req: Request, requireModel = true): OwnLlmSettings | null {
		if (!config.ownLlm.enabled) {
			if (req.get("x-llm-base-url") || req.get("x-llm-api-key")) {
				throw new HttpError(400, "OWN_KEY_DISABLED", "Using your own API key is turned off on this server.");
			}
			return null;
		}
		return readOwnLlmSettings(req, { allowPrivateHosts: config.ownLlm.allowPrivateHosts, requireModel });
	}

	/** A model on the user's computer, run by their browser; or null. */
	function localSession(req: Request, user: User): AiSession | null {
		const local = readLocalModel(req);
		if (!local) return null;
		if (!config.ownLlm.enabled) {
			throw new HttpError(400, "OWN_KEY_DISABLED", "Using your own AI model is turned off on this server.");
		}
		const relay = createRelaySession(local.model, readModelAnswers(req), local.error);
		return { llm: relay.llm, via: "local", limited: false, pending: relay.pending, finish: () => allowance(user) };
	}

	async function open(req: Request, user: User): Promise<AiSession> {
		const local = localSession(req, user);
		if (local) return local;
		const own = ownSettings(req);
		if (own) {
			return {
				llm: createOwnLlmClient(own, config.llm.timeoutMs, ownLlmFetch),
				via: "own-key",
				limited: false,
				pending: none,
				finish: () => allowance(user),
			};
		}
		// Model down: pass it on so the result can say why, and count nothing.
		if (!(await llm.status()).available) {
			return { llm, via: "server", limited: false, pending: none, finish: () => allowance(user) };
		}
		const day = utcDay(now());
		if (!(await repo.reserveAiUse(user.id, day, dailyLimit(user)))) {
			return { llm: undefined, limited: true, pending: none, finish: () => allowance(user) };
		}
		let finished = false;
		return {
			llm,
			via: "server",
			limited: false,
			pending: none,
			async finish(aiUsed) {
				const refund = !finished && !aiUsed;
				finished = true;
				if (refund) await repo.refundAiUse(user.id, day);
				return allowance(user);
			},
		};
	}

	return { allowance, ownSettings, open };
}

export type AiGate = ReturnType<typeof createAiGate>;
