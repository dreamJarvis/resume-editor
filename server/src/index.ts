import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { isRemoteDatabase, openDatabase } from "./db.ts";
import { configuredSources } from "./jobs/sources.ts";
import { createLlmClient } from "./llm/client.ts";

const config = loadConfig();
const { location, authToken } = config.database;
const remote = isRemoteDatabase(location);
const where = remote ? `Turso (${new URL(location).host})` : location;
let db: Awaited<ReturnType<typeof openDatabase>>;
try {
	db = await openDatabase(location, authToken);
} catch (err) {
	console.error(`Could not open the database at ${where}: ${(err as Error).message}`);
	if (remote) console.error("Check TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.");
	process.exit(1);
}
const llm = createLlmClient(config.llm);
const jobSources = configuredSources(config.jobs);

const app = createApp({ config, db, llm, jobSources });

app.listen(config.port, async () => {
	console.log(`API listening on http://localhost:${config.port}`);
	console.log(`Database: ${where}`);
	if (!remote && process.env.NODE_ENV === "production") {
		console.warn(
			"  This database is a file on this machine. On a host without a persistent disk (such as Render's free plan) it is wiped on every restart: set TURSO_DATABASE_URL.",
		);
	}
	const status = await llm.status();
	console.log(
		status.available
			? `LLM: ${status.provider} · ${status.model}`
			: `LLM unavailable (${status.reason}); reviews will use rules only.`,
	);
	console.log(
		`Free plan: unlimited saves, ${
			config.llm.provider === "none"
				? "AI only with users' own keys or models (LLM_PROVIDER=none)"
				: config.llm.metered
				? `${config.freeDailyAiLimit} AI uses a day (LLM_METERED=true)`
				: "unlimited AI (the server runs its own model)"
		} · own API keys ${
			config.ownLlm.enabled ? (config.ownLlm.allowPrivateHosts ? "on (private hosts allowed: local testing only)" : "on") : "off"
		}`,
	);
	console.log(`Job sources: ${jobSources.map((s) => s.name).join(", ") || "none"} · country=${config.jobs.country}`);
	if (!config.jobs.jsearchApiKey && !config.jobs.joobleApiKey) {
		console.log("  For LinkedIn, Indeed and Naukri listings, set JSEARCH_API_KEY or JOOBLE_API_KEY (see .env.example).");
	}
});
