import dotenv from "dotenv";

dotenv.config({ quiet: true });

const env = process.env;
const isProduction = env.NODE_ENV === "production";

function bool(value: string | undefined, fallback: boolean): boolean {
	if (value === undefined || value === "") return fallback;
	return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function int(value: string | undefined, fallback: number): number {
	const parsed = Number.parseInt(value ?? "", 10);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function jwtSecret(): string {
	if (env.JWT_SECRET) return env.JWT_SECRET;
	if (isProduction) throw new Error("JWT_SECRET must be set in production");
	console.warn("[config] JWT_SECRET is not set; using an insecure development secret.");
	return "dev-only-insecure-secret-change-me";
}

/**
 * Express's "trust proxy" setting, from TRUST_PROXY: the number of proxies in front
 * of the server (1 for one load balancer), "true", or a list of trusted addresses
 * ("loopback, 10.0.0.0/8"). Unset means no proxy, so rate limits key on the
 * connecting address.
 */
function trustProxy(value: string | undefined): boolean | number | string {
	const text = value?.trim() ?? "";
	if (text === "" || text.toLowerCase() === "false") return false;
	if (text.toLowerCase() === "true") return true;
	if (/^\d+$/.test(text)) return Number.parseInt(text, 10);
	return text;
}

export type LlmProvider = "ollama" | "openai-compatible" | "none";

export interface AppConfig {
	port: number;
	corsOrigins: string[];
	jwtSecret: string;
	/**
	 * The database: a SQLite file on this machine (DATABASE_PATH), or a Turso database
	 * (TURSO_DATABASE_URL and TURSO_AUTH_TOKEN) for hosts whose files don't last, such as
	 * Render's free plan.
	 */
	database: { location: string; authToken: string };
	/** Proxies in front of the server (see TRUST_PROXY), so rate limits see each visitor's address. */
	trustProxy: boolean | number | string;
	/** AI uses a free account gets per day (UTC) on the server's model. */
	freeDailyAiLimit: number;
	/** Users' own OpenAI-compatible API keys, sent with each AI request and never stored. */
	ownLlm: {
		enabled: boolean;
		/** Let own-key URLs reach localhost, private networks and plain http. Only for local testing. */
		allowPrivateHosts: boolean;
	};
	llm: {
		provider: LlmProvider;
		model: string;
		ollamaBaseUrl: string;
		baseUrl: string;
		apiKey: string;
		timeoutMs: number;
		numCtx: number;
		/**
		 * Whether each use of the server's model costs money, so free accounts get a
		 * daily allowance. Default: yes for a hosted provider (openai-compatible), no
		 * for the server's own Ollama, which costs nothing per use.
		 */
		metered: boolean;
	};
	jobs: {
		country: string;
		enableHimalayas: boolean;
		himalayasApiKey: string;
		enableRemotive: boolean;
		adzunaAppId: string;
		adzunaAppKey: string;
		joobleApiKey: string;
		/** RapidAPI key for JSearch (LinkedIn, Indeed, Glassdoor, Naukri… via Google for Jobs). */
		jsearchApiKey: string;
	};
}

function llmProvider(value: string | undefined): LlmProvider {
	if (value === "none" || value === "openai-compatible") return value;
	return "ollama";
}

export function loadConfig(): AppConfig {
	const provider = llmProvider(env.LLM_PROVIDER);
	return {
		port: int(env.PORT, 4000),
		corsOrigins: (env.CORS_ORIGIN ?? "http://localhost:3000")
			.split(",")
			.map((origin) => origin.trim())
			.filter(Boolean),
		jwtSecret: jwtSecret(),
		database: {
			location: env.TURSO_DATABASE_URL || env.DATABASE_PATH || "./data/app.db",
			authToken: env.TURSO_AUTH_TOKEN ?? "",
		},
		trustProxy: trustProxy(env.TRUST_PROXY),
		freeDailyAiLimit: Math.max(0, int(env.FREE_DAILY_AI_LIMIT, 10)),
		ownLlm: {
			enabled: bool(env.OWN_LLM_ENABLED, true),
			allowPrivateHosts: bool(env.OWN_LLM_ALLOW_PRIVATE_HOSTS, false),
		},
		llm: {
			provider,
			model: env.LLM_MODEL || "llama3.1:8b",
			ollamaBaseUrl: (env.OLLAMA_BASE_URL || "http://localhost:11434").replace(/\/+$/, ""),
			baseUrl: (env.LLM_BASE_URL ?? "").replace(/\/+$/, ""),
			apiKey: env.LLM_API_KEY ?? "",
			timeoutMs: int(env.LLM_TIMEOUT_MS, 120_000),
			numCtx: int(env.LLM_NUM_CTX, 8192),
			metered: bool(env.LLM_METERED, provider === "openai-compatible"),
		},
		jobs: {
			country: (env.JOBS_COUNTRY || "in").toLowerCase(),
			enableHimalayas: bool(env.JOBS_ENABLE_HIMALAYAS, true),
			himalayasApiKey: env.HIMALAYAS_API_KEY ?? "",
			// Remotive's free feed no longer filters by search: it returns the same few postings for every query.
			enableRemotive: bool(env.JOBS_ENABLE_REMOTIVE, false),
			adzunaAppId: env.ADZUNA_APP_ID ?? "",
			adzunaAppKey: env.ADZUNA_APP_KEY ?? "",
			joobleApiKey: env.JOOBLE_API_KEY ?? "",
			jsearchApiKey: env.JSEARCH_API_KEY ?? "",
		},
	};
}
