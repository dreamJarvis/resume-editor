import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/app.ts";
import { loadConfig, type AppConfig } from "../src/config.ts";
import { createRepository, openDatabase } from "../src/db.ts";
import { checkBaseUrl, createOwnLlmFetch, isPublicAddress } from "../src/llm/ownKey.ts";
import { fakeLlm, sampleResume, SAMPLE_CV_TEXT, testConfig } from "./fixtures.ts";

/** One answer that satisfies the review, CV-parsing, career-profile and connection-test schemas. */
const MODEL_ANSWER = {
	ok: true,
	overall: "A solid frontend resume.",
	suggestions: [],
	headline: "Frontend Engineer · 3 yrs",
	summary: "Frontend engineer who builds React apps.",
	roles: [{ title: "Frontend Developer", fit: 0.8 }],
	topSkills: ["React", "TypeScript", "Redux"],
	firstName: "Rahul",
	lastName: "Sharma",
	email: "",
	experience: [{ jobTitle: "Software Engineer", companyName: "PayFast", startDate: "2023-01", endDate: "present", skills: ["java"], bullets: ["Built a ledger"] }],
	education: [{ degree: "B.E. Computer Engineering", institution: "University of Pune", endYear: 2019 }],
	skills: ["Java", "Spring Boot"],
};

/** A stand-in OpenAI-compatible provider on localhost. */
function fakeProvider() {
	const requests: Array<{ method: string; url: string; auth?: string; body?: any }> = [];
	let mode: "ok" | "bad-key" = "ok";
	const server = http.createServer((req, res) => {
		let raw = "";
		req.on("data", (chunk) => (raw += chunk));
		req.on("end", () => {
			requests.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined });
			res.setHeader("Content-Type", "application/json");
			if (mode === "bad-key") {
				res.statusCode = 401;
				return res.end(JSON.stringify({ error: { message: "Invalid API key sk-te***cret" } }));
			}
			if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "open-model-8b" }, { id: "open-model-70b" }] }));
			if (req.url === "/v1/chat/completions") {
				return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(MODEL_ANSWER) } }] }));
			}
			res.statusCode = 404;
			res.end("{}");
		});
	});
	return {
		requests,
		setMode: (m: typeof mode) => (mode = m),
		async start() {
			server.listen(0);
			await new Promise((resolve) => server.once("listening", resolve));
			return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		},
		stop: () => server.close(),
	};
}

async function startApp(overrides: Partial<AppConfig>, llm = fakeLlm(() => MODEL_ANSWER), limits = { auth: 1000, ai: 1000 }) {
	const config = testConfig(overrides);
	const db = await openDatabase(":memory:");
	const app = createApp({ config, db, llm, jobSources: [], bcryptRounds: 4, limits });
	const server = app.listen(0);
	await new Promise((resolve) => server.once("listening", resolve));
	const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	let counter = 0;

	async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
		const isForm = body instanceof FormData;
		const res = await fetch(`${base}${path}`, {
			method,
			headers: {
				...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
				...(token ? { Authorization: `Bearer ${token}` } : {}),
				...headers,
			},
			body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
		});
		return { status: res.status, body: (await res.json()) as any };
	}

	async function newUser() {
		counter++;
		const res = await call("POST", "/api/auth/register", {
			firstName: "Asha",
			lastName: "Verma",
			email: `ai${counter}@example.com`,
			password: "s3cure-password",
			githubUrl: `github.com/ai${counter}`,
			linkedinUrl: `https://www.linkedin.com/in/ai-${counter}`,
		});
		assert.equal(res.status, 201, JSON.stringify(res.body));
		return res.body as { token: string; user: { id: number }; usage: any };
	}

	return { call, newUser, llm, repo: createRepository(db), close: () => server.close() };
}

describe("public address check", () => {
	it("allows public addresses only", () => {
		for (const ip of ["8.8.8.8", "104.18.2.1", "2606:4700::1111"]) assert.equal(isPublicAddress(ip), true, ip);
		for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "::ffff:7f00:1", "::ffff:10.0.0.1", "fd00::1", "fe80::1", "not-an-ip"]) {
			assert.equal(isPublicAddress(ip), false, ip);
		}
	});

	it("accepts only public https base URLs", () => {
		assert.equal(checkBaseUrl("https://api.groq.com/openai/v1/", false), "https://api.groq.com/openai/v1");
		const rejects: Array<[string, RegExp]> = [
			["http://api.groq.com/openai/v1", /https/],
			["https://127.0.0.1/v1", /private network/],
			["https://[::1]:8000/v1", /private network/],
			["https://[::ffff:127.0.0.1]/v1", /private network/],
			["https://169.254.169.254/latest", /private network/],
			["https://localhost:11434/v1", /private network/],
			["https://ollama.local/v1", /private network/],
			["https://user:pass@api.example.com/v1", /user name and password/],
			["https://api.example.com/v1?x=1", /\? or #/],
			["not a url", /not a valid URL/],
		];
		for (const [url, message] of rejects) assert.throws(() => checkBaseUrl(url, false), message, url);
		assert.equal(checkBaseUrl("http://127.0.0.1:1234/v1", true), "http://127.0.0.1:1234/v1");
	});

	it("refuses to connect when a hostname resolves to a private address", async () => {
		const provider = fakeProvider();
		const base = await provider.start();
		const port = new URL(base).port;
		try {
			const guarded = createOwnLlmFetch(false);
			await assert.rejects(guarded(`http://localhost:${port}/v1/models`), (err: any) => /not a public address/.test(err.cause?.message));
			assert.equal(provider.requests.length, 0);
			// The local-testing switch lets it through.
			const open = createOwnLlmFetch(true);
			assert.equal((await open(`http://localhost:${port}/v1/models`)).status, 200);
		} finally {
			provider.stop();
		}
	});
});

describe("daily AI allowance (free plan)", () => {
	let t: Awaited<ReturnType<typeof startApp>>;
	before(async () => {
		t = await startApp({ freeDailyAiLimit: 2 });
	});
	after(() => t.close());

	it("is reported with the account's usage", async () => {
		const { usage } = await t.newUser();
		assert.equal(usage.ai.limit, 2);
		assert.equal(usage.ai.used, 0);
		assert.equal(usage.ai.remaining, 2);
		assert.match(usage.ai.resetsAt, /T00:00:00\.000Z$/);
	});

	it("counts AI reviews, not quick checks, and falls back to rules when used up", async () => {
		const { token } = await t.newUser();
		const resume = sampleResume();
		const calls = () => t.llm.calls.length;

		const quick = await t.call("POST", "/api/ats/analyze", { resume, quick: true }, token);
		assert.equal(quick.status, 200);
		assert.equal((await t.call("GET", "/api/auth/me", undefined, token)).body.usage.ai.used, 0);

		const first = await t.call("POST", "/api/ats/analyze", { resume }, token);
		assert.equal(first.body.ai.used, true);
		assert.equal(first.body.ai.via, "server");
		assert.equal(first.body.ai.overall, "A solid frontend resume.");
		assert.equal(first.body.aiAllowance.remaining, 1);

		const second = await t.call("POST", "/api/ats/analyze", { resume }, token);
		assert.equal(second.body.aiAllowance.remaining, 0);

		const before = calls();
		const third = await t.call("POST", "/api/ats/analyze", { resume }, token);
		assert.equal(third.status, 200);
		assert.equal(third.body.ai.used, false);
		assert.equal(third.body.ai.limited, true);
		assert.ok(third.body.suggestions.length > 0, "rule-based suggestions are still returned");
		assert.equal(calls(), before, "the model is not called");
		assert.equal(third.body.aiAllowance.used, 2);
	});

	it("cannot be beaten with parallel requests", async () => {
		const { token } = await t.newUser();
		const results = await Promise.all(
			Array.from({ length: 6 }, () => t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token)),
		);
		assert.equal(results.filter((r) => r.body.ai.used).length, 2);
		assert.equal(results.filter((r) => r.body.ai.limited).length, 4);
	});

	it("counts AI CV reading, and job profiles only when the resume changed", async () => {
		const { token } = await t.newUser();
		const form = new FormData();
		form.append("file", new Blob([SAMPLE_CV_TEXT], { type: "text/plain" }), "cv.txt");
		const upload = await t.call("POST", "/api/resume/upload", form, token);
		assert.equal(upload.status, 200, JSON.stringify(upload.body));
		assert.equal(upload.body.parser, "ai");
		assert.equal(upload.body.ai.used, true);
		assert.equal(upload.body.aiAllowance.used, 1);

		const resume = sampleResume();
		const jobs = await t.call("POST", "/api/jobs/recommendations", { resume }, token);
		assert.equal(jobs.status, 200, JSON.stringify(jobs.body));
		assert.equal(jobs.body.profile.source, "ai");
		assert.equal(jobs.body.aiAllowance.used, 2);

		// Same resume: the cached AI profile is reused even with no AI uses left.
		const again = await t.call("POST", "/api/jobs/recommendations", { resume, remote: true }, token);
		assert.equal(again.body.profile.source, "ai");
		assert.equal(again.body.ai.used, false);
		assert.equal(again.body.aiAllowance.used, 2);

		// Used up: uploads are read with rules.
		const form2 = new FormData();
		form2.append("file", new Blob([SAMPLE_CV_TEXT], { type: "text/plain" }), "cv.txt");
		const limited = await t.call("POST", "/api/resume/upload", form2, token);
		assert.equal(limited.body.parser, "rules");
		assert.equal(limited.body.ai.limited, true);
	});

	it("does not limit paid plans", async () => {
		const { token, user } = await t.newUser();
		await t.repo.setPlan(user.id, "pro");
		for (let i = 0; i < 3; i++) {
			const res = await t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token);
			assert.equal(res.body.ai.used, true);
			assert.equal(res.body.aiAllowance.limit, null);
			assert.equal(res.body.aiAllowance.remaining, null);
		}
	});
});

describe("the server's own model (Ollama)", () => {
	it("costs nothing per use, so free accounts have no daily limit", async () => {
		const t = await startApp({ freeDailyAiLimit: 0, llm: { ...testConfig().llm, metered: false } });
		try {
			const { token, usage } = await t.newUser();
			assert.equal(usage.ai.limit, null);
			assert.equal(usage.ai.serverModel, true);
			for (let i = 0; i < 3; i++) {
				const res = await t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token);
				assert.equal(res.body.ai.used, true);
				assert.equal(res.body.ai.via, "server");
				assert.equal(res.body.aiAllowance.limit, null);
				assert.equal(res.body.aiAllowance.remaining, null);
			}
			assert.equal((await t.call("GET", "/api/health")).body.freeDailyAiLimit, null);
		} finally {
			t.close();
		}
	});

	it("is unmetered by default; a hosted provider is metered; LLM_METERED overrides both", () => {
		const keys = ["LLM_PROVIDER", "LLM_METERED", "JWT_SECRET"] as const;
		const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
		const configFor = (provider: string, metered?: string) => {
			process.env.JWT_SECRET = "test-secret";
			process.env.LLM_PROVIDER = provider;
			if (metered === undefined) delete process.env.LLM_METERED;
			else process.env.LLM_METERED = metered;
			return loadConfig().llm.metered;
		};
		try {
			assert.equal(configFor("ollama"), false);
			assert.equal(configFor("openai-compatible"), true);
			assert.equal(configFor("openai-compatible", "false"), false);
			assert.equal(configFor("ollama", "true"), true);
		} finally {
			for (const k of keys) {
				if (saved[k] === undefined) delete process.env[k];
				else process.env[k] = saved[k];
			}
		}
	});
});

describe("AI uses are given back when the model was not used", () => {
	it("refunds a failed call and does not count an unreachable model", async () => {
		const failing = await startApp({ freeDailyAiLimit: 2 }, fakeLlm(() => new Error("model timed out")));
		try {
			const { token } = await failing.newUser();
			const res = await failing.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token);
			assert.equal(res.body.ai.used, false);
			assert.equal(res.body.ai.error, "model timed out");
			assert.equal(res.body.aiAllowance.used, 0);
		} finally {
			failing.close();
		}

		const down = await startApp({ freeDailyAiLimit: 2 }, fakeLlm(() => MODEL_ANSWER, { available: false, reason: "Model is not pulled" }));
		try {
			const { token } = await down.newUser();
			const res = await down.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token);
			assert.equal(res.body.ai.error, "Model is not pulled");
			assert.equal(res.body.aiAllowance.used, 0);
			assert.equal(down.llm.calls.length, 0);
		} finally {
			down.close();
		}
	});
});

describe("own API key", () => {
	const provider = fakeProvider();
	let providerUrl = "";
	let t: Awaited<ReturnType<typeof startApp>>;
	const headers = () => ({ "X-LLM-Base-URL": `${providerUrl}/v1`, "X-LLM-API-Key": "sk-test-secret", "X-LLM-Model": "open-model-8b" });

	before(async () => {
		providerUrl = await provider.start();
		// No free AI uses at all, and private hosts allowed so the provider can run on localhost.
		t = await startApp({ freeDailyAiLimit: 0, ownLlm: { enabled: true, allowPrivateHosts: true } });
	});
	after(() => {
		t.close();
		provider.stop();
	});

	it("uses the user's provider, unmetered, even with no AI uses left", async () => {
		const { token } = await t.newUser();
		const before = t.llm.calls.length;
		const res = await t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token, headers());
		assert.equal(res.status, 200, JSON.stringify(res.body));
		assert.equal(res.body.ai.used, true);
		assert.equal(res.body.ai.via, "own-key");
		assert.equal(res.body.ai.model, "open-model-8b");
		assert.equal(res.body.aiAllowance.used, 0);
		assert.equal(t.llm.calls.length, before, "the server's model is not used");

		const chat = provider.requests.find((r) => r.url === "/v1/chat/completions")!;
		assert.equal(chat.auth, "Bearer sk-test-secret");
		assert.equal(chat.body.model, "open-model-8b");

		// Without the headers the same user is on the (empty) free allowance.
		const plain = await t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token);
		assert.equal(plain.body.ai.limited, true);
	});

	it("never returns the key, and explains a rejected key without echoing the provider", async () => {
		const { token } = await t.newUser();
		provider.setMode("bad-key");
		try {
			const res = await t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token, headers());
			assert.equal(res.status, 200);
			assert.equal(res.body.ai.used, false);
			assert.equal(res.body.ai.via, "own-key");
			assert.match(res.body.ai.error, /rejected the API key \(401\)/);
			assert.doesNotMatch(JSON.stringify(res.body), /sk-te/);
		} finally {
			provider.setMode("ok");
		}
	});

	it("tests a connection: lists models, then checks the chosen one answers", async () => {
		const { token } = await t.newUser();
		const { "X-LLM-Model": _model, ...withoutModel } = headers();
		const list = await t.call("POST", "/api/ai/own-key/test", {}, token, withoutModel);
		assert.equal(list.status, 200);
		assert.equal(list.body.ok, true);
		assert.deepEqual(list.body.models, ["open-model-70b", "open-model-8b"]);
		assert.equal(list.body.modelListed, null);

		const full = await t.call("POST", "/api/ai/own-key/test", {}, token, headers());
		assert.equal(full.body.ok, true);
		assert.equal(full.body.modelListed, true);
		assert.equal(typeof full.body.latencyMs, "number");

		const missing = await t.call("POST", "/api/ai/own-key/test", {}, token);
		assert.equal(missing.status, 400);
	});

	it("rejects unusable settings", async () => {
		const { token } = await t.newUser();
		const cases: Array<Record<string, string>> = [
			{ "X-LLM-API-Key": "sk-1", "X-LLM-Model": "m" },
			{ "X-LLM-Base-URL": "ftp://example.com/v1", "X-LLM-API-Key": "sk-1", "X-LLM-Model": "m" },
			{ "X-LLM-Base-URL": `${providerUrl}/v1`, "X-LLM-API-Key": "sk-1" },
			{ "X-LLM-Base-URL": `${providerUrl}/v1`, "X-LLM-API-Key": "sk-1", "X-LLM-Model": "bad model; drop" },
		];
		for (const h of cases) {
			const res = await t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token, h);
			assert.equal(res.status, 400, JSON.stringify(h));
			assert.equal(res.body.error.code, "OWN_KEY_INVALID");
		}
	});
});

describe("a model on the user's computer, run by their browser", () => {
	let t: Awaited<ReturnType<typeof startApp>>;
	const local = { "X-LLM-Local": "llama3.1:8b" };
	before(async () => {
		// No free AI uses, and one AI request an hour: neither applies to the user's own model.
		t = await startApp({ freeDailyAiLimit: 0 }, undefined, { auth: 1000, ai: 1 });
	});
	after(() => t.close());

	it("hands the prompt to the browser, then checks its answer; reviews are unlimited and uncounted", async () => {
		const { token } = await t.newUser();
		const resume = sampleResume();
		const before = t.llm.calls.length;
		for (let review = 0; review < 3; review++) {
			const ask = await t.call("POST", "/api/ats/analyze", { resume }, token, local);
			assert.equal(ask.status, 200, JSON.stringify(ask.body));
			const [call] = ask.body.modelCalls;
			assert.equal(ask.body.modelCalls.length, 1);
			assert.match(call.id, /^[a-f0-9]{32}$/);
			assert.deepEqual(call.messages.map((m: { role: string }) => m.role), ["system", "user"]);
			assert.match(call.messages[1].content, /Rahul|Software Engineer/);
			assert.equal(call.maxTokens, 3000);

			const res = await t.call("POST", "/api/ats/analyze", { resume, modelAnswers: { [call.id]: JSON.stringify(MODEL_ANSWER) } }, token, local);
			assert.equal(res.status, 200, JSON.stringify(res.body));
			assert.equal(res.body.modelCalls, undefined);
			assert.equal(res.body.ai.used, true);
			assert.equal(res.body.ai.via, "local");
			assert.equal(res.body.ai.model, "llama3.1:8b");
			assert.equal(res.body.ai.overall, "A solid frontend resume.");
			assert.equal(res.body.aiAllowance.used, 0);
		}
		assert.equal(t.llm.calls.length, before, "the server's model is never used");
	});

	it("asks the model to correct an unusable answer once, then falls back to rules", async () => {
		const { token } = await t.newUser();
		const resume = sampleResume();
		const first = await t.call("POST", "/api/ats/analyze", { resume }, token, local);
		const answers: Record<string, string> = { [first.body.modelCalls[0].id]: "Sure! Here are some ideas." };
		const retry = await t.call("POST", "/api/ats/analyze", { resume, modelAnswers: answers }, token, local);
		const [again] = retry.body.modelCalls;
		assert.deepEqual(again.messages.map((m: { role: string }) => m.role), ["system", "user", "assistant", "user"]);
		assert.match(again.messages[3].content, /not valid JSON/);

		answers[again.id] = "Still no JSON";
		const res = await t.call("POST", "/api/ats/analyze", { resume, modelAnswers: answers }, token, local);
		assert.equal(res.body.ai.used, false);
		assert.equal(res.body.ai.via, "local");
		assert.match(res.body.ai.error, /could not be used/);
		assert.ok(res.body.suggestions.length > 0, "rule-based suggestions instead");
	});

	it("reads an uploaded CV the same way (uploads keep the hourly limit)", async () => {
		const u = await startApp({ freeDailyAiLimit: 0 });
		try {
			const { token } = await u.newUser();
			const send = (modelAnswers?: Record<string, string>) => {
				const form = new FormData();
				form.append("file", new Blob([SAMPLE_CV_TEXT], { type: "text/plain" }), "cv.txt");
				if (modelAnswers) form.append("modelAnswers", JSON.stringify(modelAnswers));
				return u.call("POST", "/api/resume/upload", form, token, local);
			};
			const ask = await send();
			const [call] = ask.body.modelCalls;
			const res = await send({ [call.id]: JSON.stringify(MODEL_ANSWER) });
			assert.equal(res.status, 200, JSON.stringify(res.body));
			assert.equal(res.body.parser, "ai");
			assert.equal(res.body.ai.via, "local");
			assert.equal(res.body.resume.personalDetails.firstName, "Rahul");
			assert.equal(res.body.aiAllowance.used, 0);
		} finally {
			u.close();
		}
	});

	it("says why when the browser could not reach its model", async () => {
		const { token } = await t.newUser();
		const res = await t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token, {
			...local,
			"X-LLM-Local-Error": "Could not reach Ollama at http://localhost:11434",
		});
		assert.equal(res.body.modelCalls, undefined);
		assert.equal(res.body.ai.used, false);
		assert.equal(res.body.ai.via, "local");
		assert.equal(res.body.ai.error, "Could not reach Ollama at http://localhost:11434");
	});

	it("rejects malformed answers", async () => {
		const { token } = await t.newUser();
		for (const modelAnswers of [{ "not-an-id": "x" }, "not json", [1, 2]]) {
			const res = await t.call("POST", "/api/ats/analyze", { resume: sampleResume(), modelAnswers }, token, local);
			assert.equal(res.status, 400, JSON.stringify(modelAnswers));
			assert.equal(res.body.error.code, "BAD_MODEL_ANSWERS");
		}
	});
});

describe("own API key on a production-like server", () => {
	it("refuses private addresses and plain http", async () => {
		const t = await startApp({});
		try {
			const { token } = await t.newUser();
			for (const url of ["http://api.example.com/v1", "https://127.0.0.1:8080/v1", "https://localhost/v1", "https://10.0.0.5/v1"]) {
				const res = await t.call("POST", "/api/ai/own-key/test", {}, token, { "X-LLM-Base-URL": url, "X-LLM-API-Key": "sk-1" });
				assert.equal(res.status, 400, url);
				assert.equal(res.body.error.code, "OWN_KEY_INVALID");
			}
		} finally {
			t.close();
		}
	});

	it("can be turned off", async () => {
		const t = await startApp({ ownLlm: { enabled: false, allowPrivateHosts: false } });
		try {
			const { token } = await t.newUser();
			const res = await t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token, {
				"X-LLM-Base-URL": "https://api.example.com/v1",
				"X-LLM-API-Key": "sk-1",
				"X-LLM-Model": "m",
			});
			assert.equal(res.status, 400);
			assert.equal(res.body.error.code, "OWN_KEY_DISABLED");
			const local = await t.call("POST", "/api/ats/analyze", { resume: sampleResume() }, token, { "X-LLM-Local": "llama3.1:8b" });
			assert.equal(local.status, 400);
			assert.equal(local.body.error.code, "OWN_KEY_DISABLED");
			const health = await t.call("GET", "/api/health");
			assert.equal(health.body.ownKey.enabled, false);
		} finally {
			t.close();
		}
	});
});
