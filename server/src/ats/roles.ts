import type { Resume } from "../resume/schema.ts";
import { allResumeSkills, parseLooseDate } from "../resume/text.ts";
import { ROLE_FAMILIES, type RoleFamily } from "./keywords.ts";

/** Lower-case a title and join split words so "Front-End Dev" and "frontend developer" compare equal. */
export function normaliseTitle(title: string): string {
	return title
		.toLowerCase()
		.replace(/front[\s-]?end/g, "frontend")
		.replace(/back[\s-]?end/g, "backend")
		.replace(/full[\s-]?stack/g, "fullstack")
		.replace(/\bsr\.?(?=\s)/g, "senior")
		.replace(/\bjr\.?(?=\s)/g, "junior")
		.replace(/\bdevelopers?\b|\bdev\b|\bprogrammer\b/g, "engineer")
		.replace(/[^a-z0-9+#.]+/g, " ")
		.trim();
}

const TITLE_STOPWORDS = new Set(["a", "an", "the", "and", "or", "of", "for", "in", "at", "with", "i", "ii", "iii", "to"]);

export function titleTokens(title: string): Set<string> {
	return new Set(
		normaliseTitle(title)
			.split(" ")
			.map((t) => t.replace(/\.(js)$/, "").replace(/\.$/, ""))
			.filter((t) => t && !TITLE_STOPWORDS.has(t)),
	);
}

/** Words every title shares; they say nothing about the kind of work. */
const GENERIC_TITLE_WORDS = new Set([
	"engineer", "senior", "junior", "lead", "principal", "staff", "intern", "associate", "trainee", "specialist",
	"consultant", "ii", "iii", "iv", "1", "2", "3",
]);

function specificTokens(title: string): Set<string> {
	const all = titleTokens(title);
	const specific = new Set([...all].filter((t) => !GENERIC_TITLE_WORDS.has(t)));
	return specific.size ? specific : all;
}

/** Overlap between two job titles, 0..1 (Dice coefficient over the specific words of each title). */
export function titleSimilarity(a: string, b: string): number {
	const ta = specificTokens(a);
	const tb = specificTokens(b);
	if (!ta.size || !tb.size) return 0;
	let shared = 0;
	ta.forEach((t) => tb.has(t) && shared++);
	return (2 * shared) / (ta.size + tb.size);
}

/** Jobs, most recent first. */
export function jobsByRecency(resume: Resume) {
	return [...resume.employmentInfo].sort((a, b) => {
		if (a.currentEmployer !== b.currentEmployer) return a.currentEmployer ? -1 : 1;
		const da = parseLooseDate(a.joiningDate)?.getTime() ?? 0;
		const db = parseLooseDate(b.joiningDate)?.getTime() ?? 0;
		return db - da;
	});
}

export interface RankedFamily {
	family: RoleFamily;
	/** 0..1 */
	score: number;
	coverage: number;
	titleMatch: number;
}

export function rankRoleFamilies(resume: Resume): RankedFamily[] {
	const skills = allResumeSkills(resume);
	const jobs = jobsByRecency(resume);
	return ROLE_FAMILIES.map((family) => {
		const coverage = family.coreSkills.filter((s) => skills.has(s)).length / family.coreSkills.length;
		let titleMatch = 0;
		jobs.forEach((job, index) => {
			const tokens = titleTokens(job.jobTitle);
			if (family.titleHints.some((hint) => tokens.has(hint))) titleMatch = Math.max(titleMatch, index === 0 ? 1 : 0.6);
		});
		return { family, coverage, titleMatch, score: 0.6 * coverage + 0.4 * titleMatch };
	}).sort((a, b) => b.score - a.score);
}

export function primaryRoleFamily(resume: Resume): RoleFamily {
	return rankRoleFamilies(resume)[0].family;
}
