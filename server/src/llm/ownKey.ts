/**
 * "Use your own API key": a user's own OpenAI-compatible model endpoint
 * (Groq, OpenRouter, Together, DeepInfra, a self-hosted vLLM…).
 *
 * The browser sends the settings in headers with each AI request. The server
 * uses them for that request only, and never stores or logs them.
 *
 * Because the server connects to a URL the user typed, it only connects to
 * public addresses over HTTPS. The address is checked when the connection is
 * opened, not only when the URL is read, so a hostname cannot be pointed at
 * an internal address between the check and the request. Redirects are refused.
 */
import dns from "node:dns";
import net from "node:net";
import type { Request } from "express";
import { Agent, fetch as undiciFetch } from "undici";
import { z } from "zod";
import { HttpError } from "../http.ts";
import { createLlmClient, type LlmClient } from "./client.ts";

export const OWN_LLM_HEADERS = {
	baseUrl: "x-llm-base-url",
	apiKey: "x-llm-api-key",
	model: "x-llm-model",
} as const;

export interface OwnLlmSettings {
	baseUrl: string;
	apiKey: string;
	model: string;
}

/** Loopback, private, link-local, shared, documentation, multicast and reserved ranges. */
const NON_PUBLIC: Array<[string, number, "ipv4" | "ipv6"]> = [
	["0.0.0.0", 8, "ipv4"],
	["10.0.0.0", 8, "ipv4"],
	["100.64.0.0", 10, "ipv4"],
	["127.0.0.0", 8, "ipv4"],
	["169.254.0.0", 16, "ipv4"],
	["172.16.0.0", 12, "ipv4"],
	["192.0.0.0", 24, "ipv4"],
	["192.0.2.0", 24, "ipv4"],
	["192.88.99.0", 24, "ipv4"],
	["192.168.0.0", 16, "ipv4"],
	["198.18.0.0", 15, "ipv4"],
	["198.51.100.0", 24, "ipv4"],
	["203.0.113.0", 24, "ipv4"],
	["224.0.0.0", 4, "ipv4"],
	["240.0.0.0", 4, "ipv4"],
	["::", 96, "ipv6"], // unspecified, loopback, IPv4-compatible
	["64:ff9b::", 96, "ipv6"], // NAT64
	["64:ff9b:1::", 48, "ipv6"],
	["100::", 64, "ipv6"],
	["2001::", 32, "ipv6"], // Teredo
	["2001:db8::", 32, "ipv6"],
	["2002::", 16, "ipv6"], // 6to4
	["fc00::", 7, "ipv6"],
	["fe80::", 10, "ipv6"],
	["ff00::", 8, "ipv6"],
];

// Separate lists: Node's BlockList matches IPv4 addresses against IPv4-mapped IPv6 rules.
const ipv4Blocked = new net.BlockList();
const ipv6Blocked = new net.BlockList();
for (const [address, prefix, family] of NON_PUBLIC) (family === "ipv4" ? ipv4Blocked : ipv6Blocked).addSubnet(address, prefix, family);
// IPv4-mapped IPv6 (::ffff:a.b.c.d) can reach any IPv4 address; public hosts never need it.
const ipv4Mapped = new net.BlockList();
ipv4Mapped.addSubnet("::ffff:0:0", 96, "ipv6");

export function isPublicAddress(ip: string): boolean {
	const family = net.isIP(ip);
	if (family === 4) return !ipv4Blocked.check(ip, "ipv4");
	if (family === 6) return !ipv6Blocked.check(ip, "ipv6") && !ipv4Mapped.check(ip, "ipv6");
	return false;
}

const LOCAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa)$/i;

/** Resolve like the OS does, but refuse to connect to anything that is not public. */
function publicOnlyLookup(
	hostname: string,
	options: dns.LookupOptions,
	callback: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
) {
	dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
		if (err) return callback(err, "");
		const blocked = addresses.find((a) => !isPublicAddress(a.address));
		if (!addresses.length || blocked) {
			const error: NodeJS.ErrnoException = new Error(`${hostname} is not a public address; only public AI endpoints are allowed`);
			error.code = "ENOTPUBLIC";
			return callback(error, "");
		}
		if (options.all) callback(null, addresses);
		else callback(null, addresses[0].address, addresses[0].family);
	});
}

/** fetch for user-supplied endpoints: public addresses only (unless allowed), no redirects. */
export function createOwnLlmFetch(allowPrivateHosts: boolean): typeof fetch {
	const dispatcher = new Agent({ connect: allowPrivateHosts ? {} : { lookup: publicOnlyLookup } });
	return ((input: string, init: Record<string, unknown> = {}) =>
		undiciFetch(input, { ...init, dispatcher, redirect: "error" })) as unknown as typeof fetch;
}

function invalid(message: string): HttpError {
	return new HttpError(400, "OWN_KEY_INVALID", message);
}

/** Check a base URL and return it without a trailing slash. */
export function checkBaseUrl(raw: string, allowPrivateHosts: boolean): string {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw invalid("The API base URL is not a valid URL.");
	}
	if (url.username || url.password) throw invalid("Remove the user name and password from the URL; put the key in the API key field.");
	if (url.search || url.hash) throw invalid("The API base URL cannot contain ? or #.");
	if (url.protocol !== "https:" && !(allowPrivateHosts && url.protocol === "http:")) {
		throw invalid("The API base URL must start with https://");
	}
	if (!allowPrivateHosts) {
		const host = url.hostname.replace(/^\[|\]$/g, "");
		if ((net.isIP(host) && !isPublicAddress(host)) || LOCAL_NAME.test(host)) {
			throw invalid("That address is on a private network. Use your AI provider's public API URL.");
		}
	}
	return url.toString().replace(/\/+$/, "");
}

const MODEL_ID = /^[\w.:/@+-]{1,200}$/;

/**
 * The user's own model settings from the request headers; null when none were sent.
 * Throws 400 when they were sent but are not usable.
 */
export function readOwnLlmSettings(
	req: Request,
	options: { allowPrivateHosts: boolean; requireModel: boolean },
): OwnLlmSettings | null {
	const rawBase = req.get(OWN_LLM_HEADERS.baseUrl)?.trim() ?? "";
	const apiKey = req.get(OWN_LLM_HEADERS.apiKey)?.trim() ?? "";
	const model = req.get(OWN_LLM_HEADERS.model)?.trim() ?? "";
	if (!rawBase && !apiKey && !model) return null;
	if (!rawBase) throw invalid("Add the API base URL of your AI provider.");
	const baseUrl = checkBaseUrl(rawBase, options.allowPrivateHosts);
	if (apiKey.length > 1000 || /\s/.test(apiKey)) throw invalid("The API key does not look right.");
	if (options.requireModel && !model) throw invalid("Choose the model to use with your API key.");
	if (model && !MODEL_ID.test(model)) throw invalid("The model name contains characters that model ids do not use.");
	return { baseUrl, apiKey, model };
}

export function createOwnLlmClient(settings: OwnLlmSettings, timeoutMs: number, fetchImpl: typeof fetch): LlmClient {
	return createLlmClient(
		{
			provider: "openai-compatible",
			model: settings.model,
			baseUrl: settings.baseUrl,
			apiKey: settings.apiKey,
			timeoutMs,
			numCtx: 8192,
			ollamaBaseUrl: "",
		},
		fetchImpl,
		// Checking first would double the requests; a bad key fails the real call with a clear message.
		{ assumeAvailable: true, maxResponseBytes: 2_000_000 },
	);
}

export interface OwnLlmTestResult {
	ok: boolean;
	/** Models the key can use, when the provider lists them. */
	models: string[];
	/** Whether the chosen model is in that list; null when there is no list or no model was chosen. */
	modelListed: boolean | null;
	latencyMs?: number;
	error?: string;
}

/** List the provider's models and, when a model is chosen, ask it for a tiny JSON answer. */
export async function testOwnLlm(settings: OwnLlmSettings, timeoutMs: number, fetchImpl: typeof fetch): Promise<OwnLlmTestResult> {
	const llm = createOwnLlmClient(settings, Math.min(timeoutMs, 60_000), fetchImpl);
	let models: string[] = [];
	let listError: string | undefined;
	try {
		models = (await llm.listModels?.()) ?? [];
	} catch (err) {
		listError = (err as Error).message;
	}
	if (!settings.model) {
		return listError ? { ok: false, models, modelListed: null, error: listError } : { ok: true, models, modelListed: null };
	}
	const modelListed = models.length ? models.includes(settings.model) : null;
	const started = Date.now();
	try {
		await llm.json({
			system: "This is a connection test. Reply with a single JSON object and nothing else.",
			prompt: 'Reply with {"ok": true}',
			schema: z.object({ ok: z.boolean() }),
			maxTokens: 300,
		});
		return { ok: true, models, modelListed, latencyMs: Date.now() - started };
	} catch (err) {
		return { ok: false, models, modelListed, error: (err as Error).message };
	}
}
