import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import multer from "multer";
import { z } from "zod";
import { aiMeta, createAiGate, type AiAllowance, type AiMeta } from "./ai.ts";
import { applyPatches, patchSchema } from "./ats/patches.ts";
import { reviewResume } from "./ats/review.ts";
import { scoreResume } from "./ats/score.ts";
import { createAuthService, currentUser } from "./auth.ts";
import type { AppConfig } from "./config.ts";
import { createRepository, hashResume, usageFor, type Db, type StoredResume, type User } from "./db.ts";
import { errorHandler, HttpError } from "./http.ts";
import { careerProfileWithStatus, type CareerProfile } from "./jobs/profile.ts";
import { recommendJobs } from "./jobs/recommend.ts";
import type { JobSource } from "./jobs/sources.ts";
import type { LlmClient } from "./llm/client.ts";
import { createOwnLlmFetch, testOwnLlm } from "./llm/ownKey.ts";
import { LOCAL_LLM_HEADERS } from "./llm/relay.ts";
import { extractText, fileKind, parseResumeText, type ParseResult } from "./resume/parse.ts";
import { normaliseResume, type Resume } from "./resume/schema.ts";

export interface AppDeps {
	config: AppConfig;
	db: Db;
	llm: LlmClient;
	jobSources: JobSource[];
	/** bcrypt cost; lower it only in tests. */
	bcryptRounds?: number;
	/** Requests per window; raise in tests. */
	limits?: { auth: number; ai: number };
	/** fetch used for users' own model endpoints; the default only reaches public addresses. */
	ownLlmFetch?: typeof fetch;
	now?: () => Date;
}

const resumeBody = z.object({ resume: z.unknown() });
const analyzeBody = z.object({
	resume: z.unknown().optional(),
	jobDescription: z.string().max(20_000).optional(),
	quick: z.boolean().optional(),
});
const applyBody = z.object({
	resume: z.unknown(),
	patches: z.array(patchSchema).min(1).max(50),
	jobDescription: z.string().max(20_000).optional(),
});
const jobsBody = z.object({
	resume: z.unknown().optional(),
	location: z.string().trim().max(100).optional(),
	remote: z.boolean().optional(),
});

export function createApp(deps: AppDeps) {
	const { config, db, llm, jobSources } = deps;
	const repo = createRepository(db);
	const auth = createAuthService(repo, config.jwtSecret, deps.bcryptRounds);
	const requireAuth = auth.requireAuth.bind(auth);
	const limits = deps.limits ?? { auth: 20, ai: 40 };
	const ownLlmFetch = deps.ownLlmFetch ?? createOwnLlmFetch(config.ownLlm.allowPrivateHosts);
	const ai = createAiGate({ repo, llm, config, ownLlmFetch, now: deps.now });

	const app = express();
	app.disable("x-powered-by");
	app.set("trust proxy", config.trustProxy);
	app.use(helmet());
	app.use(cors({ origin: config.corsOrigins }));
	app.use(express.json({ limit: "1mb" }));

	const authLimiter = rateLimit({
		windowMs: 15 * 60 * 1000,
		limit: limits.auth,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		message: { error: { code: "RATE_LIMITED", message: "Too many attempts. Try again in a few minutes." } },
	});
	// Per user: LLM calls and job-board requests are expensive.
	const aiLimiter = rateLimit({
		windowMs: 60 * 60 * 1000,
		limit: limits.ai,
		standardHeaders: "draft-8",
		legacyHeaders: false,
		keyGenerator: (_req, res) => `user:${(res.locals.user as User).id}`,
		message: { error: { code: "RATE_LIMITED", message: "You have made a lot of AI requests. Try again in an hour." } },
	});

	const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

	const usage = async (user: User, stored?: StoredResume | null) => ({
		...usageFor(user, stored === undefined ? await repo.getResume(user.id) : stored),
		ai: await ai.allowance(user),
	});
	const account = (user: User) => ({ githubUrl: user.githubUrl, linkedinUrl: user.linkedinUrl });

	/** The resume in the body (a draft) or else the saved one. */
	async function resumeFor(user: User, bodyResume: unknown): Promise<Resume> {
		if (bodyResume !== undefined && bodyResume !== null) return normaliseResume(bodyResume);
		const stored = await repo.getResume(user.id);
		if (!stored) throw new HttpError(404, "NO_RESUME", "Create or upload a resume first.");
		return stored.resume;
	}

	app.get("/api/health", async (_req, res) => {
		res.json({
			ok: true,
			llm: await llm.status(),
			ownKey: { enabled: config.ownLlm.enabled },
			// null: the server's own model, unlimited.
			freeDailyAiLimit: config.llm.metered ? config.freeDailyAiLimit : null,
		});
	});

	// ------------------------------------------------------------------ auth
	app.post("/api/auth/register", authLimiter, async (req, res) => {
		const { token, user } = await auth.register(req.body);
		res.status(201).json({ token, user, usage: await usage(user) });
	});

	app.post("/api/auth/login", authLimiter, async (req, res) => {
		const { token, user } = await auth.login(req.body);
		res.json({ token, user, usage: await usage(user) });
	});

	app.get("/api/auth/me", requireAuth, async (_req, res) => {
		const user = currentUser(res);
		res.json({ user, usage: await usage(user) });
	});

	// ---------------------------------------------------------------- resume
	app.get("/api/resume", requireAuth, async (_req, res) => {
		const user = currentUser(res);
		const stored = await repo.getResume(user.id);
		res.json({
			resume: stored?.resume ?? null,
			updatedAt: stored?.updatedAt ?? null,
			usage: await usage(user, stored),
		});
	});

	app.put("/api/resume", requireAuth, async (req, res) => {
		const user = currentUser(res);
		const { resume } = resumeBody.parse(req.body);
		const result = await repo.saveResume(user, normaliseResume(resume));
		res.json({
			resume: result.stored.resume,
			updatedAt: result.stored.updatedAt,
			created: result.created,
			unchanged: result.unchanged,
			usage: await usage(user, result.stored),
		});
	});

	app.post("/api/resume/upload", requireAuth, aiLimiter, upload.single("file"), async (req, res) => {
		const user = currentUser(res);
		const file = req.file;
		if (!file) throw new HttpError(400, "NO_FILE", "Choose a resume file to upload.");
		const kind = fileKind(file.mimetype, file.originalname);
		if (!kind) throw new HttpError(415, "UNSUPPORTED_FILE", "Upload a PDF, DOCX or TXT file.");
		const text = await extractText(file.buffer, kind);
		const session = await ai.open(req, user);
		let parsed: ParseResult | undefined;
		let aiAllowance: AiAllowance;
		try {
			parsed = await parseResumeText(text, session.llm);
		} finally {
			aiAllowance = await session.finish(parsed?.parser === "ai");
		}
		const modelCalls = session.pending();
		if (modelCalls.length) return void res.json({ modelCalls });
		// Keep the account's links when the CV has none.
		const links = parsed.resume.personalDetails.additionalInfo;
		links.github ||= user.githubUrl;
		links.linkedIn ||= user.linkedinUrl;
		parsed.resume.personalDetails.email ||= user.email;
		const resume = normaliseResume(parsed.resume);
		res.json({
			resume,
			parser: parsed.parser,
			aiError: parsed.aiError,
			ai: aiMeta(session, parsed.parser === "ai", parsed.aiError),
			aiAllowance,
			report: scoreResume(resume),
		});
	});

	// ------------------------------------------------------------------- ATS
	app.post("/api/ats/analyze", requireAuth, async (req, res, next) => {
		const body = analyzeBody.parse(req.body);
		// Quick (rules-only) analysis is cheap and not rate limited; neither is a review run by
		// a model on the user's computer, which costs the server no more than the rules.
		if (!body.quick && !req.get(LOCAL_LLM_HEADERS.model)) return aiLimiter(req, res, () => next());
		next();
	}, async (req, res) => {
		const user = currentUser(res);
		const body = analyzeBody.parse(req.body);
		const resume = await resumeFor(user, body.resume);
		const options = { jobDescription: body.jobDescription, account: account(user) };
		// Quick (rules-only) reviews never touch the model or the allowance.
		if (body.quick) return void res.json(await reviewResume(resume, { ...options, quick: true }));

		const session = await ai.open(req, user);
		let result: Awaited<ReturnType<typeof reviewResume>> | undefined;
		let aiAllowance: AiAllowance;
		try {
			result = await reviewResume(resume, { ...options, llm: session.llm });
		} finally {
			aiAllowance = await session.finish(Boolean(result?.ai.used));
		}
		const modelCalls = session.pending();
		if (modelCalls.length) return void res.json({ modelCalls });
		res.json({ ...result, ai: { ...aiMeta(session, result.ai.used, result.ai.error), overall: result.ai.overall }, aiAllowance });
	});

	app.post("/api/ats/apply", requireAuth, (req, res) => {
		const body = applyBody.parse(req.body);
		const resume = normaliseResume(body.resume);
		const updated = applyPatches(resume, body.patches);
		res.json({
			resume: updated,
			report: scoreResume(updated, { jobDescription: body.jobDescription }),
			previousScore: scoreResume(resume, { jobDescription: body.jobDescription }).score,
		});
	});

	// ------------------------------------------------------------------ jobs
	app.post("/api/jobs/recommendations", requireAuth, aiLimiter, async (req, res) => {
		const user = currentUser(res);
		const body = jobsBody.parse(req.body);
		const resume = await resumeFor(user, body.resume);
		if (!resume.employmentInfo.length && !resume.skills.length && !resume.projects.length) {
			throw new HttpError(422, "RESUME_TOO_EMPTY", "Add your experience, projects or skills first so jobs can be matched.");
		}
		// Any AI profile of this exact resume is reused, whichever model wrote it: no AI use is spent.
		const cacheKey = `profile:${hashResume(resume)}`;
		let profile = await repo.getCachedProfile<CareerProfile>(user.id, cacheKey);
		let aiInfo: AiMeta = { used: false };
		let aiAllowance = await ai.allowance(user);
		if (!profile) {
			const session = await ai.open(req, user);
			let built: Awaited<ReturnType<typeof careerProfileWithStatus>> | undefined;
			try {
				built = await careerProfileWithStatus(resume, session.llm);
			} finally {
				aiAllowance = await session.finish(built?.profile.source === "ai");
			}
			const modelCalls = session.pending();
			if (modelCalls.length) return void res.json({ modelCalls });
			profile = built.profile;
			aiInfo = aiMeta(session, profile.source === "ai", built.error);
			// Only cache AI profiles; a rules profile should upgrade once AI is available.
			if (profile.source === "ai") await repo.cacheProfile(user.id, cacheKey, profile);
		}
		const result = await recommendJobs(resume, {
			profile,
			sources: jobSources,
			country: config.jobs.country,
			location: body.location || undefined,
			remote: body.remote,
		});
		res.json({ ...result, ai: aiInfo, aiAllowance });
	});

	// ------------------------------------------------------------ own API key
	/** Check the user's own provider settings (sent in headers) before they are saved in the browser. */
	app.post("/api/ai/own-key/test", requireAuth, aiLimiter, async (req, res) => {
		const settings = ai.ownSettings(req, false);
		if (!settings) throw new HttpError(400, "OWN_KEY_INVALID", "Add your AI provider's API base URL and key.");
		res.json(await testOwnLlm(settings, config.llm.timeoutMs, ownLlmFetch));
	});

	app.use("/api", (_req, _res, next) => next(new HttpError(404, "NOT_FOUND", "No such endpoint.")));
	app.use(errorHandler);
	return app;
}
