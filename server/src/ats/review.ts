/**
 * Full review: deterministic score + rule suggestions, plus LLM suggestions
 * when an open-source model is reachable. The LLM never changes the score;
 * it adds rewrites and pointers, which are checked before they reach the user.
 */
import { z } from "zod";
import type { LlmClient } from "../llm/client.ts";
import type { Resume } from "../resume/schema.ts";
import { allResumeSkills, resumeToText } from "../resume/text.ts";
import { canonicalSkill, detectSkills } from "./keywords.ts";
import { patchSchema, type Patch } from "./patches.ts";
import { scoreResume, type AtsReport, type CategoryId } from "./score.ts";
import { finalise, mergeSuggestions, ruleSuggestions, type AccountLinks, type Suggestion } from "./suggestions.ts";

const CATEGORIES = ["contact", "summary", "experience", "skills", "education", "projects", "keywords", "readability"] as const;

/** Keep the array entries that validate; drop the rest instead of failing the whole answer. */
function lenientArray<T extends z.ZodType>(item: T, max: number) {
	return z.preprocess(
		(value) => (Array.isArray(value) ? value.filter((v) => item.safeParse(v).success).slice(0, max) : []),
		z.array(item),
	);
}

const aiSuggestionSchema = z.object({
	category: z.enum(CATEGORIES).catch("experience"),
	severity: z.enum(["high", "medium", "low"]).catch("medium"),
	title: z.string().trim().min(3).max(200),
	detail: z.string().max(2000).catch(""),
	patch: z.preprocess((v) => (patchSchema.safeParse(v).success ? v : null), patchSchema.nullable()).optional(),
});

export const aiReviewSchema = z.object({
	overall: z.string().max(3000).catch(""),
	suggestions: lenientArray(aiSuggestionSchema, 12),
});

const SYSTEM_PROMPT = `You are a senior technical recruiter and ATS (applicant tracking system) expert.
You review resumes and reply with a single JSON object and nothing else.`;

function failingChecks(report: AtsReport): string {
	return report.categories
		.flatMap((c) =>
			c.checks
				.filter((ch) => !ch.passed)
				.map((ch) => `- ${c.label}: ${ch.label} (${ch.earned}/${ch.max})${ch.detail ? ` – ${ch.detail}` : ""}`),
		)
		.join("\n");
}

export function buildReviewPrompt(resume: Resume, report: AtsReport, jobDescription?: string): string {
	return `Review this resume to raise its ATS score and its chance of being shortlisted.

RULES
1. Never invent facts: no new employers, titles, dates, degrees, tools, numbers or metrics.
2. Rewrites must keep the meaning of the original text. Use bullet points that start with "• " and a strong past-tense action verb (current job: present tense is fine). One line per bullet.
3. If a bullet lacks numbers, do NOT add made-up figures or placeholders like [X%]. Instead give a suggestion without a patch telling the candidate which numbers to add.
4. Only use "addSkills" for skills the text already shows the candidate using.
5. Give at most 10 suggestions, most important first. Be specific to this resume; no generic advice.
6. Use the exact employmentId / projectId values shown in square brackets.

ATS SCORE: ${report.score}/100 (${report.grade})
FAILING CHECKS:
${failingChecks(report) || "- none"}
KEYWORDS (${report.keywords.source === "job-description" ? "from the job description" : `for ${report.keywords.target}`}): matched ${report.keywords.matched.join(", ") || "none"}; missing ${report.keywords.missing.join(", ") || "none"}
${jobDescription ? `\nJOB DESCRIPTION\n${jobDescription.slice(0, 4000)}\n` : ""}
RESUME
${resumeToText(resume).slice(0, 12000)}

REPLY WITH JSON OF THIS SHAPE
{
  "overall": "2-3 sentence verdict on the resume",
  "suggestions": [
    {
      "category": one of ${CATEGORIES.map((c) => `"${c}"`).join(", ")},
      "severity": "high" | "medium" | "low",
      "title": "short imperative title",
      "detail": "why it matters and exactly what to change",
      "patch": null
        | { "type": "setSummary", "value": "new summary, 30-80 words" }
        | { "type": "setEmploymentDescription", "employmentId": 123, "value": "• bullet\\n• bullet" }
        | { "type": "setProjectDescription", "projectId": "abc", "value": "• bullet\\n• bullet" }
        | { "type": "addSkills", "skills": ["Skill"] }
    }
  ]
}`;
}

function numbersIn(text: string): Set<string> {
	return new Set(text.match(/\d+(?:[.,]\d+)?/g) ?? []);
}

/** Check AI patches against the resume: unknown targets are dropped, possible inventions need confirmation. */
export function vetAiSuggestion(
	resume: Resume,
	raw: z.infer<typeof aiSuggestionSchema>,
	index: number,
): Omit<Suggestion, "impact" | "severity"> & { severity: Suggestion["severity"] } {
	const base = {
		id: `ai:${index}`,
		category: raw.category as CategoryId,
		severity: raw.severity,
		title: raw.title,
		detail: raw.detail,
		source: "ai" as const,
	};
	const patch = raw.patch as Patch | null | undefined;
	if (!patch) return base;

	const warn = (note: string) => ({ requiresConfirmation: true, detail: `${base.detail} ${note}`.trim() });
	switch (patch.type) {
		case "setSummary": {
			const invented = [...numbersIn(patch.value)].filter((n) => !numbersIn(resumeToText(resume)).has(n));
			return {
				...base,
				patch,
				before: resume.personalDetails.about || undefined,
				...(invented.length ? warn(`Check the figures (${invented.join(", ")}): they are not in your resume.`) : {}),
			};
		}
		case "setEmploymentDescription": {
			const job = resume.employmentInfo.find((j) => j.id === patch.employmentId);
			if (!job) return base;
			const invented = [...numbersIn(patch.value)].filter((n) => !numbersIn(`${job.jobProfile} ${job.joiningDate} ${job.leavingDate}`).has(n));
			return {
				...base,
				patch,
				before: job.jobProfile,
				...(invented.length ? warn(`Check the figures (${invented.join(", ")}): they are not in your original text.`) : {}),
			};
		}
		case "setProjectDescription": {
			const project = resume.projects.find((p) => p.id === patch.projectId);
			if (!project) return base;
			const invented = [...numbersIn(patch.value)].filter((n) => !numbersIn(project.projectDetails).has(n));
			return {
				...base,
				patch,
				before: project.projectDetails,
				...(invented.length ? warn(`Check the figures (${invented.join(", ")}): they are not in your original text.`) : {}),
			};
		}
		case "addSkills": {
			const known = new Set(Array.from(allResumeSkills(resume), (s) => s.toLowerCase()));
			const text = resumeToText(resume).toLowerCase();
			const skills = Array.from(new Set(patch.skills.map(canonicalSkill)));
			const unproven = skills.filter((s) => !known.has(s.toLowerCase()) && !text.includes(s.toLowerCase()) && !detectSkills(text).has(s));
			return {
				...base,
				patch: { type: "addSkills", skills },
				...(unproven.length ? warn(`Not found elsewhere in your resume: ${unproven.join(", ")}. Only add them if you have used them.`) : {}),
			};
		}
		default:
			// Contact links come from the account, never from the model.
			return base;
	}
}

export interface ReviewResult {
	report: AtsReport;
	suggestions: Suggestion[];
	ai: { used: boolean; model?: string; overall?: string; error?: string };
}

export interface ReviewOptions {
	jobDescription?: string;
	account?: AccountLinks;
	llm?: LlmClient;
	/** Skip the LLM (dashboard score, re-score after applying). */
	quick?: boolean;
	now?: Date;
}

export async function reviewResume(resume: Resume, options: ReviewOptions = {}): Promise<ReviewResult> {
	const { jobDescription, account, llm, quick, now = new Date() } = options;
	const report = scoreResume(resume, { jobDescription, now });
	const rules = ruleSuggestions(resume, report, { account, jobDescription, now });
	if (quick || !llm) return { report, suggestions: rules, ai: { used: false } };

	const status = await llm.status();
	if (!status.available) return { report, suggestions: rules, ai: { used: false, model: llm.model, error: status.reason } };

	try {
		const answer = await llm.json({
			system: SYSTEM_PROMPT,
			prompt: buildReviewPrompt(resume, report, jobDescription),
			schema: aiReviewSchema,
			maxTokens: 3000,
		});
		const vetted = answer.suggestions.map((s, i) => vetAiSuggestion(resume, s, i));
		const ai = finalise(resume, report, vetted, now, jobDescription);
		return {
			report,
			suggestions: mergeSuggestions(ai, rules),
			ai: { used: true, model: llm.model, overall: answer.overall || undefined },
		};
	} catch (err) {
		return { report, suggestions: rules, ai: { used: false, model: llm.model, error: (err as Error).message } };
	}
}
