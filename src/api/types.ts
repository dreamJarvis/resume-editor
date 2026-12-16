/** @format */

import { IResumeData } from "../services/types";

export type Plan = "free" | "pro";

export interface User {
	id: number;
	email: string;
	firstName: string;
	lastName: string;
	githubUrl: string;
	linkedinUrl: string;
	plan: Plan;
	createdAt: string;
}

export interface AiAllowance {
	/** AI uses per day on the server's model; null on plans without a limit */
	limit: number | null;
	used: number;
	remaining: number | null;
	/** When the count starts again (midnight UTC), ISO time */
	resetsAt: string;
	/** false when the server has no AI model of its own, so AI needs the user's own model */
	serverModel?: boolean;
}

/** What happened with AI on one request. */
export interface AiMeta {
	used: boolean;
	via?: "server" | "own-key" | "local";
	model?: string;
	error?: string;
	/** Skipped because today's free AI uses are used up */
	limited?: boolean;
}

export interface Usage {
	plan: Plan;
	hasResume: boolean;
	/** Saving is unlimited; only AI is limited, by a daily allowance. */
	ai: AiAllowance;
}

/** The user's own model, kept in this browser only: a provider with an API key, or a model on this computer. */
export interface OwnLlmSettings {
	providerId: string;
	baseUrl: string;
	apiKey: string;
	model: string;
	/** Set for a model on this computer, which this browser runs: which API it speaks. */
	local?: "ollama" | "openai";
}

/** A model call the server asks this browser to run on the user's local model. */
export interface ModelCall {
	id: string;
	messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
	maxTokens: number;
}

/** The server's reply while it waits for the local model's answers. */
export interface ModelCallsResponse {
	modelCalls: ModelCall[];
}

export interface OwnKeyTestResult {
	ok: boolean;
	models: string[];
	modelListed: boolean | null;
	latencyMs?: number;
	error?: string;
}

export interface AuthResponse {
	token: string;
	user: User;
	usage: Usage;
}

export interface RegisterInput {
	firstName: string;
	lastName: string;
	email: string;
	password: string;
	githubUrl: string;
	linkedinUrl: string;
}

export interface ResumeResponse {
	resume: IResumeData | null;
	updatedAt: string | null;
	usage: Usage;
}

export interface SaveResumeResponse {
	resume: IResumeData;
	updatedAt: string;
	created: boolean;
	unchanged: boolean;
	usage: Usage;
}

export type CategoryId =
	| "contact"
	| "summary"
	| "experience"
	| "skills"
	| "education"
	| "projects"
	| "keywords"
	| "readability";

export interface AtsCheck {
	id: string;
	label: string;
	earned: number;
	max: number;
	passed: boolean;
	detail?: string;
}

export interface AtsCategory {
	id: CategoryId;
	label: string;
	earned: number;
	max: number;
	checks: AtsCheck[];
}

export interface AtsReport {
	score: number;
	grade: "Excellent" | "Good" | "Fair" | "Needs work";
	categories: AtsCategory[];
	keywords: {
		source: "job-description" | "role";
		target: string;
		matched: string[];
		missing: string[];
	};
}

export type Patch =
	| { type: "setSummary"; value: string }
	| { type: "setEmploymentDescription"; employmentId: number; value: string }
	| { type: "setProjectDescription"; projectId: string; value: string }
	| { type: "addSkills"; skills: string[] }
	| {
			type: "setContactLink";
			field: "linkedIn" | "github" | "portfolio";
			value: string;
	  };

export interface Suggestion {
	id: string;
	category: CategoryId;
	severity: "high" | "medium" | "low";
	title: string;
	detail: string;
	source: "rules" | "ai";
	patch?: Patch;
	before?: string;
	requiresConfirmation?: boolean;
	impact: number;
}

export interface ReviewResponse {
	report: AtsReport;
	suggestions: Suggestion[];
	ai: AiMeta & { overall?: string };
	/** Present on AI reviews (not quick checks) */
	aiAllowance?: AiAllowance;
}

export interface ApplyResponse {
	resume: IResumeData;
	report: AtsReport;
	previousScore: number;
}

export interface UploadResponse {
	resume: IResumeData;
	parser: "ai" | "rules";
	aiError?: string;
	ai?: AiMeta;
	aiAllowance?: AiAllowance;
	report: AtsReport;
}

export type Seniority = "intern" | "entry" | "mid" | "senior" | "lead";

export interface CareerProfile {
	headline: string;
	summary: string;
	seniority: Seniority;
	yearsOfExperience: number;
	roles: Array<{ title: string; family: string; fit: number }>;
	topSkills: string[];
	source: "ai" | "rules";
}

export interface MatchResult {
	probability: number;
	label: "High" | "Medium" | "Low";
	relevant: boolean;
	matchedSkills: string[];
	missingSkills: string[];
	reasons: string[];
}

export interface JobListing {
	id: string;
	title: string;
	company: string;
	location: string;
	remote: boolean;
	url: string;
	source: string;
	publisher?: string;
	postedAt?: string;
	salary?: string;
	description: string;
	tags: string[];
	match: MatchResult;
}

export interface RoleSearch {
	role: string;
	family: string;
	fit: number;
	probability: number;
	label: MatchResult["label"];
	sites: Array<{ siteId: string; site: string; url: string }>;
}

export interface Recommendations {
	profile: CareerProfile;
	atsScore: number;
	listings: JobListing[];
	searches: RoleSearch[];
	sources: Array<{ name: string; ok: boolean; count: number; error?: string }>;
	ai?: AiMeta;
	aiAllowance?: AiAllowance;
}

export interface Health {
	ok: boolean;
	llm: {
		provider: string;
		model: string;
		available: boolean;
		reason?: string;
	};
	ownKey?: { enabled: boolean };
	/** null when the server runs its own model, which is unlimited. */
	freeDailyAiLimit?: number | null;
}
