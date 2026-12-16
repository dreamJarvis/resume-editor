/**
 * The "gist" of a candidate: seniority, years of experience, target roles
 * and top skills. Years and seniority are always computed from the dates in
 * the resume; an LLM, when available, writes the summary and refines roles.
 */
import { z } from "zod";
import { canonicalSkill } from "../ats/keywords.ts";
import { jobsByRecency, rankRoleFamilies, titleSimilarity, titleTokens } from "../ats/roles.ts";
import type { LlmClient } from "../llm/client.ts";
import type { Resume } from "../resume/schema.ts";
import { allResumeSkills, listedSkills, resumeToText, totalExperienceMonths } from "../resume/text.ts";

export type Seniority = "intern" | "entry" | "mid" | "senior" | "lead";
export const SENIORITY_ORDER: Seniority[] = ["intern", "entry", "mid", "senior", "lead"];

export interface TargetRole {
	title: string;
	family: string;
	/** How well the resume fits this role, 0..1. */
	fit: number;
}

export interface CareerProfile {
	headline: string;
	summary: string;
	seniority: Seniority;
	yearsOfExperience: number;
	roles: TargetRole[];
	topSkills: string[];
	source: "ai" | "rules";
}

export function seniorityFrom(months: number, latestTitle: string): Seniority {
	const tokens = titleTokens(latestTitle);
	if (tokens.has("intern") || tokens.has("trainee")) return "intern";
	if (["lead", "principal", "staff", "head", "architect", "manager", "director"].some((t) => tokens.has(t))) return "lead";
	if (tokens.has("senior")) return months >= 96 ? "lead" : "senior";
	if (months < 36) return "entry";
	if (months < 72) return "mid";
	if (months < 120) return "senior";
	return "lead";
}

function seniorityPrefix(seniority: Seniority): string {
	return seniority === "senior" ? "Senior " : seniority === "lead" ? "Lead " : "";
}

function stripLevel(title: string): string {
	return title.replace(/^(senior|sr\.?|junior|jr\.?|lead|principal|staff)\s+/i, "").trim();
}

export function ruleProfile(resume: Resume, now = new Date()): CareerProfile {
	const months = totalExperienceMonths(resume, now);
	const jobs = jobsByRecency(resume);
	const latest = jobs[0];
	const seniority = seniorityFrom(months, latest?.jobTitle ?? "");
	const years = Math.round((months / 12) * 10) / 10;

	const skills = Array.from(listedSkills(resume));
	for (const s of allResumeSkills(resume)) if (!skills.includes(s)) skills.push(s);
	const topSkills = skills.map(canonicalSkill).slice(0, 10);

	const families = rankRoleFamilies(resume);
	const roles: TargetRole[] = [];
	const add = (title: string, family: string, fit: number) => {
		if (!title.trim()) return;
		if (roles.some((r) => titleSimilarity(r.title, title) >= 0.8)) return;
		roles.push({ title, family, fit: Math.round(Math.max(0.05, Math.min(1, fit)) * 100) / 100 });
	};
	if (latest?.jobTitle.trim()) {
		const familyOfLatest =
			families.find((f) => f.family.titleHints.some((h) => titleTokens(latest.jobTitle).has(h))) ?? families[0];
		add(stripLevel(latest.jobTitle), familyOfLatest.family.id, 0.6 + 0.4 * familyOfLatest.coverage);
	}
	for (const ranked of families.slice(0, 3)) {
		if (ranked.score < 0.15 && roles.length) continue;
		const prefix = seniorityPrefix(seniority);
		add(`${prefix}${ranked.family.titles[0]}`, ranked.family.id, 0.3 + 0.7 * ranked.score);
		if (roles.length >= 4) break;
	}
	roles.sort((a, b) => b.fit - a.fit);

	const companies = Array.from(new Set(jobs.map((j) => j.companyName).filter(Boolean))).slice(0, 3);
	const headline = latest?.jobTitle
		? `${latest.jobTitle}${years >= 1 ? ` · ${Math.floor(years)}+ yrs` : ""}`
		: roles[0]?.title ?? "Early-career candidate";
	const summary = [
		latest
			? `${years >= 1 ? `${Math.floor(years)}+ years` : "Under a year"} of experience${companies.length ? ` at ${companies.join(", ")}` : ""}, most recently as ${latest.jobTitle || "an engineer"}.`
			: resume.education[0]?.course
				? `${resume.education[0].course} graduate with project experience.`
				: "Early-career candidate.",
		topSkills.length ? `Strongest in ${topSkills.slice(0, 5).join(", ")}.` : "",
	]
		.filter(Boolean)
		.join(" ");

	return { headline, summary, seniority, yearsOfExperience: years, roles: roles.slice(0, 4), topSkills, source: "rules" };
}

const aiProfileSchema = z.object({
	headline: z.string().trim().min(3).max(120),
	summary: z.string().trim().min(10).max(800),
	roles: z
		.array(z.object({ title: z.string().trim().min(2).max(80), fit: z.coerce.number().min(0).max(1).catch(0.6) }))
		.min(1)
		.max(6),
	topSkills: z.array(z.string().trim().min(1).max(60)).max(15).catch([]),
});

export async function buildCareerProfile(resume: Resume, llm?: LlmClient, now = new Date()): Promise<CareerProfile> {
	return (await careerProfileWithStatus(resume, llm, now)).profile;
}

/** The profile, plus why the AI was not used when it fell back to rules. */
export async function careerProfileWithStatus(
	resume: Resume,
	llm?: LlmClient,
	now = new Date(),
): Promise<{ profile: CareerProfile; error?: string }> {
	const base = ruleProfile(resume, now);
	if (!llm) return { profile: base };
	const status = await llm.status();
	if (!status.available) return { profile: base, error: status.reason };
	try {
		const ai = await llm.json({
			system: "You are a career coach and technical recruiter. Reply with a single JSON object and nothing else.",
			prompt: `Read this resume and describe the candidate for job matching.
The candidate has ${base.yearsOfExperience} years of experience (seniority: ${base.seniority}); use these figures, do not recompute them.
Suggest 2-4 job titles they could realistically apply for now, as job boards would list them (no company names), each with a fit from 0 to 1.

Reply with:
{ "headline": "role · years, e.g. Frontend Engineer · 4 yrs", "summary": "2-3 sentences on their experience, strengths and domain", "roles": [{ "title": "", "fit": 0.8 }], "topSkills": ["up to 10 skills, most marketable first"] }

RESUME
${resumeToText(resume).slice(0, 10000)}`,
			schema: aiProfileSchema,
			maxTokens: 800,
		});
		const families = rankRoleFamilies(resume);
		const familyFor = (title: string) =>
			(families.find((f) => f.family.titleHints.some((h) => titleTokens(title).has(h))) ?? families[0]).family.id;
		const have = new Set(Array.from(allResumeSkills(resume), (s) => s.toLowerCase()));
		const topSkills = ai.topSkills.map(canonicalSkill).filter((s) => have.has(s.toLowerCase()));
		return {
			profile: {
				...base,
				headline: ai.headline,
				summary: ai.summary,
				roles: ai.roles.slice(0, 4).map((r) => ({ title: r.title, family: familyFor(r.title), fit: Math.round(r.fit * 100) / 100 })),
				topSkills: topSkills.length >= 3 ? topSkills : base.topSkills,
				source: "ai",
			},
		};
	} catch (err) {
		return { profile: base, error: (err as Error).message };
	}
}
