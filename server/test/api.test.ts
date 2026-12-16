import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createRepository, openDatabase } from "../src/db.ts";
import type { JobSource } from "../src/jobs/sources.ts";
import { createLlmClient } from "../src/llm/client.ts";
import { makePdf, sampleResume, SAMPLE_CV_TEXT, testConfig } from "./fixtures.ts";

const config = testConfig();
const db = await openDatabase(":memory:");
const repo = createRepository(db);
const fakeJobs: JobSource = {
	name: "FakeBoard",
	async search({ keywords }) {
		return [
			{
				id: `fake:${keywords}`,
				title: "Frontend Developer",
				company: "Shop Inc",
				location: "Bengaluru",
				remote: false,
				url: "https://jobs.example.com/frontend",
				source: "FakeBoard",
				publisher: "naukri.com",
				description: "React, TypeScript and Redux. 3+ years.",
				tags: [],
			},
		];
	},
};
const app = createApp({
	config,
	db,
	llm: createLlmClient(config.llm),
	jobSources: [fakeJobs],
	bcryptRounds: 4,
	limits: { auth: 1000, ai: 1000 },
});

let base = "";
let server: ReturnType<typeof app.listen>;
before(async () => {
	server = app.listen(0);
	await new Promise((resolve) => server.once("listening", resolve));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
	server.close();
});

async function call(method: string, path: string, body?: unknown, token?: string) {
	const res = await fetch(`${base}${path}`, {
		method,
		headers: {
			...(body !== undefined ? { "Content-Type": "application/json" } : {}),
			...(token ? { Authorization: `Bearer ${token}` } : {}),
		},
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
	return { status: res.status, body: (await res.json()) as any };
}

let counter = 0;
async function newUser() {
	counter++;
	const res = await call("POST", "/api/auth/register", {
		firstName: "Asha",
		lastName: "Verma",
		email: `asha${counter}@example.com`,
		password: "s3cure-password",
		githubUrl: `github.com/asha${counter}`,
		linkedinUrl: `https://in.linkedin.com/in/asha-verma-${counter}/`,
	});
	assert.equal(res.status, 201, JSON.stringify(res.body));
	return res.body as { token: string; user: { id: number; githubUrl: string; linkedinUrl: string } };
}

describe("auth", () => {
	it("requires valid GitHub and LinkedIn profile URLs", async () => {
		const res = await call("POST", "/api/auth/register", {
			firstName: "A",
			lastName: "B",
			email: "x@example.com",
			password: "s3cure-password",
			githubUrl: "https://gitlab.com/someone",
			linkedinUrl: "https://www.linkedin.com/company/acme",
		});
		assert.equal(res.status, 400);
		assert.equal(res.body.error.code, "VALIDATION_ERROR");
		const paths = res.body.error.details.map((d: { path: string }) => d.path).sort();
		assert.deepEqual(paths, ["githubUrl", "linkedinUrl"]);
	});

	it("stores normalised profile URLs and never returns the password", async () => {
		const { user, token } = await newUser();
		assert.equal(user.githubUrl, `https://github.com/asha${counter}`);
		assert.equal(user.linkedinUrl, `https://www.linkedin.com/in/asha-verma-${counter}`);
		assert.ok(token.split(".").length === 3);
		assert.ok(!JSON.stringify(user).includes("password"));
	});

	it("rejects duplicate emails regardless of case", async () => {
		await newUser();
		const res = await call("POST", "/api/auth/register", {
			firstName: "A",
			lastName: "B",
			email: `ASHA${counter}@EXAMPLE.COM`,
			password: "s3cure-password",
			githubUrl: "github.com/someone",
			linkedinUrl: "linkedin.com/in/someone",
		});
		assert.equal(res.status, 409);
		assert.equal(res.body.error.code, "EMAIL_TAKEN");
	});

	it("logs in with the right password only", async () => {
		await newUser();
		const wrong = await call("POST", "/api/auth/login", { email: `asha${counter}@example.com`, password: "nope-nope-1" });
		assert.equal(wrong.status, 401);
		const unknown = await call("POST", "/api/auth/login", { email: "nobody@example.com", password: "nope-nope-1" });
		assert.equal(unknown.status, 401);
		assert.equal(unknown.body.error.message, wrong.body.error.message, "same answer for unknown emails");
		const ok = await call("POST", "/api/auth/login", { email: ` Asha${counter}@Example.com `, password: "s3cure-password" });
		assert.equal(ok.status, 200);
		const me = await call("GET", "/api/auth/me", undefined, ok.body.token);
		assert.equal(me.status, 200);
		assert.deepEqual(Object.keys(me.body.usage).sort(), ["ai", "hasResume", "plan"]);
		// This server has no AI model (LLM_PROVIDER=none), so AI needs the user's own model.
		assert.equal(me.body.usage.ai.serverModel, false);
	});

	it("protects endpoints", async () => {
		assert.equal((await call("GET", "/api/resume")).status, 401);
		assert.equal((await call("GET", "/api/resume", undefined, "not-a-token")).status, 401);
	});
});

describe("saving the resume", () => {
	it("replaces the stored resume on every save, with no limit", async () => {
		const { token, user } = await newUser();
		const empty = await call("GET", "/api/resume", undefined, token);
		assert.equal(empty.body.resume, null);
		assert.equal(empty.body.usage.hasResume, false);

		const resume = sampleResume();
		const created = await call("PUT", "/api/resume", { resume }, token);
		assert.equal(created.status, 200);
		assert.equal(created.body.created, true);
		assert.equal(created.body.usage.hasResume, true);

		const same = await call("PUT", "/api/resume", { resume }, token);
		assert.equal(same.body.unchanged, true);

		for (let i = 1; i <= 12; i++) {
			resume.personalDetails.about = `Version ${i}`;
			const res = await call("PUT", "/api/resume", { resume }, token);
			assert.equal(res.status, 200);
			assert.equal(res.body.resume.personalDetails.about, `Version ${i}`);
		}
		const stored = await call("GET", "/api/resume", undefined, token);
		assert.equal(stored.body.resume.personalDetails.about, "Version 12");
		// One row per user: older versions are not kept.
		const rows = await db.execute({ sql: "SELECT COUNT(*) AS n FROM resumes WHERE user_id = ?", args: [user.id] });
		assert.equal(rows.rows[0].n, 1);
	});

	it("keeps the last of several parallel saves whole", async () => {
		const { token } = await newUser();
		const resume = sampleResume();
		const results = await Promise.all(
			Array.from({ length: 8 }, (_, i) => call("PUT", "/api/resume", { resume: { ...resume, personalDetails: { ...resume.personalDetails, about: `Parallel ${i}` } } }, token)),
		);
		assert.ok(results.every((r) => r.status === 200));
		const stored = await call("GET", "/api/resume", undefined, token);
		assert.match(stored.body.resume.personalDetails.about, /^Parallel \d$/);
	});
});

describe("ATS review", () => {
	it("needs a resume", async () => {
		const { token } = await newUser();
		const res = await call("POST", "/api/ats/analyze", {}, token);
		assert.equal(res.status, 404);
		assert.equal(res.body.error.code, "NO_RESUME");
	});

	it("reviews a draft, applies chosen suggestions and re-scores without saving", async () => {
		const { token } = await newUser();
		const draft = sampleResume();
		const review = await call("POST", "/api/ats/analyze", { resume: draft }, token);
		assert.equal(review.status, 200);
		assert.equal(review.body.ai.used, false);
		const patches = review.body.suggestions.filter((s: any) => s.patch && !s.requiresConfirmation).map((s: any) => s.patch);
		assert.ok(patches.length >= 3);
		// Account links are offered for the resume.
		assert.ok(patches.some((p: any) => p.type === "setContactLink" && p.value === `https://github.com/asha${counter}`));

		const applied = await call("POST", "/api/ats/apply", { resume: draft, patches }, token);
		assert.equal(applied.status, 200);
		assert.ok(applied.body.report.score > review.body.report.score);
		assert.equal(applied.body.previousScore, review.body.report.score);

		const saved = await call("GET", "/api/resume", undefined, token);
		assert.equal(saved.body.resume, null, "apply does not save");
	});

	it("rejects malformed patches", async () => {
		const { token } = await newUser();
		const res = await call("POST", "/api/ats/apply", { resume: sampleResume(), patches: [{ type: "deleteEverything" }] }, token);
		assert.equal(res.status, 400);
	});
});

describe("upload", () => {
	async function upload(token: string, content: Buffer, filename: string, type: string) {
		const form = new FormData();
		form.append("file", new Blob([new Uint8Array(content)], { type }), filename);
		const res = await fetch(`${base}/api/resume/upload`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
		return { status: res.status, body: (await res.json()) as any };
	}

	it("parses an uploaded CV into a draft without saving it", async () => {
		const { token } = await newUser();
		const res = await upload(token, Buffer.from(SAMPLE_CV_TEXT), "cv.txt", "text/plain");
		assert.equal(res.status, 200);
		assert.equal(res.body.parser, "rules");
		assert.equal(res.body.resume.personalDetails.firstName, "Rahul");
		assert.equal(res.body.resume.employmentInfo.length, 2);
		assert.equal(typeof res.body.report.score, "number");
		assert.equal((await call("GET", "/api/resume", undefined, token)).body.resume, null);
	});

	it("parses a PDF", async () => {
		const { token } = await newUser();
		const pdf = makePdf(["Priya Nair", "priya@example.com", "Skills", "SQL, Python, Tableau, Excel"]);
		const res = await upload(token, pdf, "priya.pdf", "application/pdf");
		assert.equal(res.status, 200, JSON.stringify(res.body));
		assert.equal(res.body.resume.personalDetails.email, "priya@example.com");
		assert.deepEqual(res.body.resume.skills.map((s: any) => s.skill), ["SQL", "Python", "Tableau", "Excel"]);
	});

	it("refuses unsupported files", async () => {
		const { token } = await newUser();
		const res = await upload(token, Buffer.from("GIF89a...."), "photo.gif", "image/gif");
		assert.equal(res.status, 415);
	});
});

describe("job recommendations", () => {
	it("returns scored listings and job-board searches for the draft resume", async () => {
		const { token } = await newUser();
		const res = await call("POST", "/api/jobs/recommendations", { resume: sampleResume(), location: "Bengaluru" }, token);
		assert.equal(res.status, 200, JSON.stringify(res.body));
		assert.equal(res.body.profile.roles[0].title, "Frontend Developer");
		assert.equal(res.body.listings[0].publisher, "naukri.com");
		assert.ok(res.body.listings[0].match.probability >= 65);
		const sites = res.body.searches[0].sites.map((s: any) => s.siteId);
		assert.deepEqual(sites, ["naukri", "foundit", "hirist", "indeed", "linkedin", "wellfound"]);
		assert.ok(res.body.searches.every((s: any) => s.probability >= 3 && s.probability <= 92));
	});

	it("asks for content before matching an empty resume", async () => {
		const { token } = await newUser();
		const res = await call("POST", "/api/jobs/recommendations", { resume: {} }, token);
		assert.equal(res.status, 422);
	});
});

describe("behind a proxy (TRUST_PROXY)", () => {
	it("limits sign-in attempts per visitor, not per proxy", async () => {
		const proxied = createApp({
			config: testConfig({ trustProxy: 1 }),
			db: await openDatabase(":memory:"),
			llm: createLlmClient(config.llm),
			jobSources: [],
			bcryptRounds: 4,
			limits: { auth: 1, ai: 1000 },
		});
		const proxiedServer = proxied.listen(0);
		await new Promise((resolve) => proxiedServer.once("listening", resolve));
		const url = `http://127.0.0.1:${(proxiedServer.address() as AddressInfo).port}/api/auth/login`;
		const login = async (visitor: string) => {
			const res = await fetch(url, {
				method: "POST",
				headers: { "Content-Type": "application/json", "X-Forwarded-For": visitor },
				body: JSON.stringify({ email: "nobody@example.com", password: "wrong-password" }),
			});
			await res.body?.cancel();
			return res.status;
		};
		try {
			assert.notEqual(await login("203.0.113.1"), 429);
			assert.equal(await login("203.0.113.1"), 429);
			assert.notEqual(await login("203.0.113.2"), 429, "another visitor behind the same proxy has their own limit");
		} finally {
			proxiedServer.close();
		}
	});

	it("reads TRUST_PROXY as a number of proxies, true, or a list of addresses", () => {
		const keys = ["TRUST_PROXY", "JWT_SECRET"] as const;
		const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
		const trustFor = (value?: string) => {
			process.env.JWT_SECRET = "test-secret";
			if (value === undefined) delete process.env.TRUST_PROXY;
			else process.env.TRUST_PROXY = value;
			return loadConfig().trustProxy;
		};
		try {
			assert.equal(trustFor(), false);
			assert.equal(trustFor("false"), false);
			assert.equal(trustFor(" 1 "), 1);
			assert.equal(trustFor("TRUE"), true);
			assert.equal(trustFor("loopback, 10.0.0.0/8"), "loopback, 10.0.0.0/8");
		} finally {
			for (const k of keys) {
				if (saved[k] === undefined) delete process.env[k];
				else process.env[k] = saved[k];
			}
		}
	});
});
