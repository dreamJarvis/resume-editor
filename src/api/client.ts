/** @format */

import { IResumeData } from "../services/types";
import { runLocalCall } from "./localModel";
import {
	ApplyResponse,
	AuthResponse,
	Health,
	ModelCallsResponse,
	OwnKeyTestResult,
	OwnLlmSettings,
	Patch,
	Recommendations,
	RegisterInput,
	ResumeResponse,
	ReviewResponse,
	SaveResumeResponse,
	UploadResponse,
	Usage,
	User,
} from "./types";

/** Empty in development: the CRA dev server proxies /api to the backend (see "proxy" in package.json). */
const API_BASE = (process.env.REACT_APP_API_URL ?? "").replace(/\/+$/, "");
const TOKEN_KEY = "resume-editor.token";
const OWN_LLM_KEY = "resume-editor.own-llm";
export const OWN_LLM_EVENT = "resume-editor:own-llm-change";

export class ApiError extends Error {
	constructor(
		public status: number,
		public code: string,
		message: string,
		public details?: Array<{ path: string; message: string }>
	) {
		super(message);
	}
}

export const tokenStore = {
	get: () => localStorage.getItem(TOKEN_KEY),
	set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
	clear: () => localStorage.removeItem(TOKEN_KEY),
};

/**
 * The user's own AI provider settings. They stay in this browser and are sent
 * only with AI requests; the server uses them for that request and never stores them.
 */
export const ownLlmStore = {
	get(): OwnLlmSettings | null {
		try {
			const value = JSON.parse(localStorage.getItem(OWN_LLM_KEY) ?? "null");
			return value && typeof value.baseUrl === "string" && typeof value.model === "string" ? value : null;
		} catch {
			return null;
		}
	},
	set(settings: OwnLlmSettings) {
		localStorage.setItem(OWN_LLM_KEY, JSON.stringify(settings));
		window.dispatchEvent(new Event(OWN_LLM_EVENT));
	},
	clear() {
		localStorage.removeItem(OWN_LLM_KEY);
		window.dispatchEvent(new Event(OWN_LLM_EVENT));
	},
};

/** Headers that hand the user's own provider to the server for one request. */
function ownLlmHeaders(settings: Partial<OwnLlmSettings> | null): Record<string, string> {
	if (!settings?.baseUrl || settings.local) return {};
	return {
		"X-LLM-Base-URL": settings.baseUrl,
		...(settings.apiKey ? { "X-LLM-API-Key": settings.apiKey } : {}),
		...(settings.model ? { "X-LLM-Model": settings.model } : {}),
	};
}

const unauthorizedListeners = new Set<() => void>();
/** Called when the server rejects the session, so the app can log out. */
export function onUnauthorized(listener: () => void) {
	unauthorizedListeners.add(listener);
	return () => {
		unauthorizedListeners.delete(listener);
	};
}

async function request<T>(
	method: string,
	path: string,
	body?: unknown,
	extraHeaders: Record<string, string> = {}
): Promise<T> {
	const token = tokenStore.get();
	const isForm = body instanceof FormData;
	let res: Response;
	try {
		res = await fetch(`${API_BASE}${path}`, {
			method,
			headers: {
				...(body !== undefined && !isForm
					? { "Content-Type": "application/json" }
					: {}),
				...(token ? { Authorization: `Bearer ${token}` } : {}),
				...extraHeaders,
			},
			body:
				body === undefined
					? undefined
					: isForm
					? (body as FormData)
					: JSON.stringify(body),
		});
	} catch {
		throw new ApiError(
			0,
			"NETWORK_ERROR",
			"Could not reach the server. Is the API running?"
		);
	}

	const data = await res.json().catch(() => null);
	if (!res.ok) {
		const error = data?.error ?? {};
		if (res.status === 401 && token) {
			tokenStore.clear();
			unauthorizedListeners.forEach((listener) => listener());
		}
		throw new ApiError(
			res.status,
			error.code ?? "HTTP_ERROR",
			error.message ?? `Request failed (${res.status})`,
			error.details
		);
	}
	return data as T;
}

const isModelCalls = (value: unknown): value is ModelCallsResponse =>
	Boolean(value && typeof value === "object" && Array.isArray((value as ModelCallsResponse).modelCalls));

/** Header values must be plain ASCII. */
const headerText = (text: string) => text.replace(/[^\x20-\x7e]+/g, " ").slice(0, 280);

/**
 * A request that may use AI. With a model on this computer, the server replies
 * with the prompts it needs answered; this browser runs them on the model and
 * sends the request again with the answers (usually once, twice when the model
 * is asked to correct an answer). If the model cannot be reached, the request
 * is sent once more saying why, and the server answers with rules.
 */
async function aiRequest<T>(path: string, makeBody: (modelAnswers?: Record<string, string>) => unknown): Promise<T> {
	const own = ownLlmStore.get();
	if (!own?.local) return request<T>("POST", path, makeBody(), ownLlmHeaders(own));

	const headers = { "X-LLM-Local": headerText(own.model) };
	const answers: Record<string, string> = {};
	for (let round = 0; round < 5; round++) {
		const res = await request<T | ModelCallsResponse>("POST", path, makeBody(round ? answers : undefined), headers);
		if (!isModelCalls(res)) return res;
		try {
			for (const call of res.modelCalls) answers[call.id] = await runLocalCall(own, call);
		} catch (err) {
			const reason = err instanceof Error ? err.message : "The model on this computer did not answer.";
			return request<T>("POST", path, makeBody(), { ...headers, "X-LLM-Local-Error": headerText(reason) });
		}
	}
	throw new ApiError(0, "LOCAL_MODEL", "The model on this computer did not finish; try again.");
}

export const api = {
	health: () => request<Health>("GET", "/api/health"),

	register: (input: RegisterInput) =>
		request<AuthResponse>("POST", "/api/auth/register", input),
	login: (email: string, password: string) =>
		request<AuthResponse>("POST", "/api/auth/login", { email, password }),
	me: () => request<{ user: User; usage: Usage }>("GET", "/api/auth/me"),

	getResume: () => request<ResumeResponse>("GET", "/api/resume"),
	saveResume: (resume: IResumeData) => request<SaveResumeResponse>("PUT", "/api/resume", { resume }),
	uploadResume: (file: File) =>
		aiRequest<UploadResponse>("/api/resume/upload", (modelAnswers) => {
			const form = new FormData();
			form.append("file", file);
			if (modelAnswers) form.append("modelAnswers", JSON.stringify(modelAnswers));
			return form;
		}),

	analyze: (input: {
		resume?: IResumeData;
		jobDescription?: string;
		quick?: boolean;
	}) =>
		// Quick checks never use AI, so no model settings are sent.
		input.quick
			? request<ReviewResponse>("POST", "/api/ats/analyze", input)
			: aiRequest<ReviewResponse>("/api/ats/analyze", (modelAnswers) => ({ ...input, ...(modelAnswers ? { modelAnswers } : {}) })),
	apply: (input: {
		resume: IResumeData;
		patches: Patch[];
		jobDescription?: string;
	}) => request<ApplyResponse>("POST", "/api/ats/apply", input),

	recommendations: (input: {
		resume?: IResumeData;
		location?: string;
		remote?: boolean;
	}) =>
		aiRequest<Recommendations>("/api/jobs/recommendations", (modelAnswers) => ({ ...input, ...(modelAnswers ? { modelAnswers } : {}) })),

	/** Check provider settings before saving them; without a model it only lists the models. */
	testOwnKey: (settings: Partial<OwnLlmSettings>) =>
		request<OwnKeyTestResult>(
			"POST",
			"/api/ai/own-key/test",
			{},
			ownLlmHeaders(settings)
		),
};
