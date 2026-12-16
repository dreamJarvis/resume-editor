/**
 * Estimated chance that a resume is shortlisted for a job.
 *
 * This is a transparent heuristic, not a trained model: skill coverage,
 * title fit, seniority fit, location and resume quality are combined and
 * mapped through a logistic curve to a 3–92% range. The reasons shown on the
 * card come from the same numbers.
 */
import { detectSkills } from "../ats/keywords.ts";
import { titleSimilarity, titleTokens } from "../ats/roles.ts";
import type { CareerProfile, Seniority } from "./profile.ts";
import { SENIORITY_ORDER } from "./profile.ts";

export interface MatchResult {
	probability: number;
	label: "High" | "Medium" | "Low";
	/** The job title resembles one of the candidate's target roles. */
	relevant: boolean;
	matchedSkills: string[];
	missingSkills: string[];
	reasons: string[];
}

export interface MatchInput {
	title: string;
	description: string;
	tags?: string[];
	location?: string;
	remote?: boolean;
}

export interface CandidateContext {
	profile: CareerProfile;
	skills: Set<string>;
	atsScore: number;
	preferredLocation?: string;
}

export function jobSeniority(title: string): Seniority | null {
	const t = titleTokens(title);
	if (t.has("intern") || t.has("internship") || t.has("trainee")) return "intern";
	if (t.has("junior") || t.has("graduate") || t.has("fresher") || t.has("associate")) return "entry";
	if (["lead", "principal", "staff", "head", "architect", "manager", "director"].some((x) => t.has(x))) return "lead";
	if (t.has("senior")) return "senior";
	if (t.has("ii") || t.has("2")) return "mid";
	return null;
}

/** "3+ years", "3-5 years", "minimum 4 yrs" → the minimum years asked for. */
export function requiredYears(text: string): number | null {
	const m = text.match(/(\d{1,2})\s*(?:\+|-\s*\d{1,2}|–\s*\d{1,2}|to\s+\d{1,2})?\s*(?:\+\s*)?(?:years?|yrs?)/i);
	if (!m) return null;
	const n = Number(m[1]);
	return n > 0 && n < 30 ? n : null;
}

const logistic = (z: number) => 1 / (1 + Math.exp(-z));

export function labelFor(probability: number): MatchResult["label"] {
	return probability >= 65 ? "High" : probability >= 40 ? "Medium" : "Low";
}

export function toProbability(z: number): number {
	return Math.round(Math.max(3, Math.min(92, logistic(8 * (z - 0.55)) * 100)));
}

export function scoreJobMatch(job: MatchInput, candidate: CandidateContext): MatchResult {
	const { profile, skills, atsScore } = candidate;
	const jobSkills = detectSkills(`${job.title}\n${job.description}\n${(job.tags ?? []).join(", ")}`);
	const matchedSkills = Array.from(jobSkills).filter((s) => skills.has(s));
	const missingSkills = Array.from(jobSkills).filter((s) => !skills.has(s));
	const bestRole = profile.roles.reduce(
		(best, role) => {
			const sim = titleSimilarity(job.title, role.title);
			return sim > best.sim ? { sim, title: role.title } : best;
		},
		{ sim: 0, title: "" },
	);
	const titleFit = Math.min(1, bestRole.sim * 1.25);
	// Laplace-smoothed so "3 of 3" from a short description is not read as a perfect match.
	// A posting that names no skills we know is judged on its title alone.
	const skillCoverage = jobSkills.size ? (matchedSkills.length + 1) / (jobSkills.size + 2) : 0.5 * titleFit;
	const relevant = titleFit >= 0.2;

	const reasons: string[] = [];
	let seniorityFit = 0.7;
	const level = jobSeniority(job.title);
	if (level) {
		const gap = Math.abs(SENIORITY_ORDER.indexOf(level) - SENIORITY_ORDER.indexOf(profile.seniority));
		seniorityFit = gap === 0 ? 1 : gap === 1 ? 0.6 : 0.2;
		if (gap >= 2) reasons.push(`Pitched at ${level} level; your profile reads as ${profile.seniority}`);
	}
	const minYears = requiredYears(job.description);
	if (minYears !== null) {
		const ratio = profile.yearsOfExperience / minYears;
		seniorityFit = Math.min(seniorityFit, ratio >= 1 ? 1 : Math.max(0.1, ratio));
		if (ratio < 1) reasons.push(`Asks for ${minYears}+ years; you have ${Math.floor(profile.yearsOfExperience)}`);
	}

	let locationFit = 0.7;
	if (job.remote) locationFit = 1;
	else if (candidate.preferredLocation && job.location) {
		locationFit = job.location.toLowerCase().includes(candidate.preferredLocation.toLowerCase()) ? 1 : 0.5;
	}

	const quality = Math.max(0, Math.min(1, atsScore / 100));
	const z =
		0.35 * skillCoverage + 0.3 * titleFit + 0.15 * seniorityFit + 0.1 * quality + 0.1 * locationFit - (relevant ? 0 : 0.15);
	const probability = toProbability(z);

	if (jobSkills.size) reasons.unshift(`Matches ${matchedSkills.length} of ${jobSkills.size} skills in the posting`);
	if (titleFit >= 0.6) reasons.push(`Title lines up with ${bestRole.title}`);
	else if (titleFit < 0.25) reasons.push("Title is a stretch from your recent roles");
	if (atsScore < 60) reasons.push(`Resume ATS score is ${atsScore}; improving it raises every match`);

	return {
		probability,
		label: labelFor(probability),
		relevant,
		matchedSkills,
		missingSkills: missingSkills.slice(0, 8),
		reasons: reasons.slice(0, 4),
	};
}

/** Chance for a role in general (used on job-board search cards, where there is no single posting). */
export function roleProbability(fit: number, atsScore: number): number {
	const quality = Math.max(0, Math.min(1, atsScore / 100));
	return toProbability(0.6 * fit + 0.25 * quality + 0.15);
}
