/**
 * Rule-based suggestions. These always run, so the review works without an
 * LLM. Patches here only restructure or reuse what the resume already says;
 * anything that needs new facts (numbers, missing sections) is advice only.
 */
import type { Resume } from "../resume/schema.ts";
import { fullName, listedSkills, lowerSet, splitBullets, totalExperienceMonths, wordCount } from "../resume/text.ts";
import { canonicalSkill, FIRST_PERSON, gerundToPast, WEAK_PHRASES } from "./keywords.ts";
import { applyPatches, patchTarget, type Patch } from "./patches.ts";
import { jobsByRecency, primaryRoleFamily } from "./roles.ts";
import { findCliches, isQuantified, scoreResume, type AtsReport, type CategoryId } from "./score.ts";

export type Severity = "high" | "medium" | "low";

export interface Suggestion {
	id: string;
	category: CategoryId;
	severity: Severity;
	title: string;
	detail: string;
	source: "rules" | "ai";
	/** Present when the suggestion can be applied automatically. */
	patch?: Patch;
	/** Text the patch replaces, for a before/after view. */
	before?: string;
	/** The user must confirm this is true before applying (e.g. adding skills not found in the resume). */
	requiresConfirmation?: boolean;
	/** Estimated ATS points gained. For patches this is measured by re-scoring. */
	impact: number;
}

export interface AccountLinks {
	githubUrl?: string;
	linkedinUrl?: string;
}

function missingPoints(report: AtsReport, categoryId: CategoryId, checkId: string): number {
	const c = report.categories.find((cat) => cat.id === categoryId)?.checks.find((ch) => ch.id === checkId);
	return c ? Math.round((c.max - c.earned) * 10) / 10 : 0;
}

function capitalise(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Rewrite one bullet without adding facts: stronger opening verb, no leading "I". */
export function rewriteBullet(bullet: string): string {
	let text = bullet.trim();
	for (const { pattern, replacement } of WEAK_PHRASES) {
		const match = text.match(pattern);
		if (!match) continue;
		const rest = text.slice(match[0].length);
		const firstWord = rest.match(/^[a-z]+/i)?.[0] ?? "";
		const past = gerundToPast(firstWord);
		text = past ? `${past}${rest.slice(firstWord.length)}` : `${replacement}${rest}`;
		break;
	}
	text = text.replace(/^i\s+(?:have\s+|had\s+)?/i, "");
	return capitalise(text.trim());
}

/** Bullet-point version of a description, or null when nothing would change. */
export function bulletise(description: string): { value: string; changes: string[] } | null {
	const original = description.trim();
	if (!original) return null;
	const lines = original.split(/\r?\n/).filter((l) => l.trim());
	const bullets = splitBullets(original);
	const rewritten = bullets.map(rewriteBullet);
	const changes: string[] = [];
	if (lines.length === 1 && bullets.length > 1) changes.push("split the paragraph into bullet points");
	if (bullets.some((b) => WEAK_PHRASES.some((w) => w.pattern.test(b))))
		changes.push("replaced weak openings such as “responsible for” with action verbs");
	if (bullets.some((b) => /^i\s/i.test(b))) changes.push("removed the leading “I”");
	const value = rewritten.map((b) => `• ${b}`).join("\n");
	if (value === original || !changes.length) return null;
	return { value, changes };
}

function joinList(items: string[]): string {
	if (items.length <= 1) return items.join("");
	return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A factual summary assembled only from what the resume already contains. */
export function draftSummary(resume: Resume, now = new Date()): string | null {
	const jobs = jobsByRecency(resume);
	const years = Math.floor(totalExperienceMonths(resume, now) / 12);
	const skills = Array.from(listedSkills(resume));
	jobs.forEach((j) => j.skills.forEach((s) => skills.includes(canonicalSkill(s)) || skills.push(canonicalSkill(s))));
	const topSkills = skills.slice(0, 5);
	const companies = Array.from(new Set(jobs.map((j) => j.companyName.trim()).filter(Boolean))).slice(0, 2);
	const title = jobs[0]?.jobTitle.trim() || (topSkills.length ? primaryRoleFamily(resume).titles[0] : "");
	if (!title && !topSkills.length) return null;

	const sentences: string[] = [];
	if (jobs.length && years >= 1) {
		sentences.push(
			`${capitalise(title)} with ${years}+ year${years === 1 ? "" : "s"} of experience${companies.length ? ` at ${joinList(companies)}` : ""}.`,
		);
	} else {
		const edu = resume.education[0];
		const background = edu?.course ? `${edu.course} graduate${edu.university ? ` from ${edu.university}` : ""}` : capitalise(title || "Software engineer");
		sentences.push(`${background}${jobs.length ? `, currently working as ${title}${companies[0] ? ` at ${companies[0]}` : ""}` : ""}.`);
	}
	if (topSkills.length) sentences.push(`Skilled in ${joinList(topSkills)}.`);
	const projects = resume.projects.map((p) => p.projectTitle.trim()).filter(Boolean).slice(0, 2);
	if (projects.length) sentences.push(`Built projects including ${joinList(projects)}.`);
	return sentences.join(" ");
}

export interface RuleOptions {
	account?: AccountLinks;
	jobDescription?: string;
	now?: Date;
}

export function ruleSuggestions(resume: Resume, report: AtsReport, options: RuleOptions = {}): Suggestion[] {
	const { account = {}, jobDescription, now = new Date() } = options;
	const out: Array<Omit<Suggestion, "impact" | "severity"> & { impact?: number; severity?: Severity }> = [];
	const p = resume.personalDetails;

	// Contact
	if (!/linkedin\.com\//i.test(p.additionalInfo.linkedIn) && account.linkedinUrl) {
		out.push({
			id: "rules:contact:linkedin",
			category: "contact",
			title: "Add your LinkedIn profile",
			detail: "Recruiters check LinkedIn first. This uses the profile on your account.",
			source: "rules",
			patch: { type: "setContactLink", field: "linkedIn", value: account.linkedinUrl },
			before: p.additionalInfo.linkedIn || undefined,
		});
	}
	if (!p.additionalInfo.github && account.githubUrl) {
		out.push({
			id: "rules:contact:github",
			category: "contact",
			title: "Add your GitHub profile",
			detail: "Shows your code to technical reviewers. This uses the profile on your account.",
			source: "rules",
			patch: { type: "setContactLink", field: "github", value: account.githubUrl },
		});
	}
	const missingContact = [
		!p.email.trim() && "email",
		p.contactNumbers.contactPhoneNumber.replace(/\D/g, "").length < 7 && "phone number",
		!p.address.city.trim() && "city",
		!fullName(resume).includes(" ") && "full name",
	].filter(Boolean) as string[];
	if (missingContact.length) {
		out.push({
			id: "rules:contact:missing",
			category: "contact",
			title: `Add your ${joinList(missingContact)}`,
			detail: "ATS systems parse these into the candidate record; missing fields can get a resume filtered out.",
			source: "rules",
			impact: ["name", "email", "phone", "location"].reduce((sum, id) => sum + missingPoints(report, "contact", id), 0),
		});
	}

	// Summary
	const about = p.about.trim();
	if (!about) {
		const draft = draftSummary(resume, now);
		out.push({
			id: "rules:summary:draft",
			category: "summary",
			title: "Add a professional summary",
			detail: draft
				? "A short summary at the top helps both the ATS and the recruiter. This draft uses only facts already in your resume; edit it after applying."
				: "Add 2–4 sentences at the top: your role, years of experience, core skills and what you are looking for.",
			source: "rules",
			patch: draft ? { type: "setSummary", value: draft } : undefined,
			impact: draft ? undefined : missingPoints(report, "summary", "present") + missingPoints(report, "summary", "length"),
		});
	} else {
		const words = wordCount(about);
		const draft = draftSummary(resume, now);
		const weak = words < 30 || FIRST_PERSON.test(about) || findCliches(about).length > 0;
		if (weak && draft && draft !== about) {
			out.push({
				id: "rules:summary:rewrite",
				category: "summary",
				title: "Replace your summary with a fact-based one",
				detail:
					"This draft is built only from your jobs, skills and projects: no “I”, no buzzwords. It replaces your current summary, so edit it afterwards to add what makes you stand out.",
				source: "rules",
				patch: { type: "setSummary", value: draft },
				before: about,
			});
		}
		if (words < 30 || words > 120) {
			out.push({
				id: "rules:summary:length",
				category: "summary",
				title: words < 30 ? "Expand your summary" : "Shorten your summary",
				detail: `It is ${words} words. Aim for 30–120: role, years of experience, strongest skills and one standout result.`,
				source: "rules",
				impact: missingPoints(report, "summary", "length"),
			});
		}
		if (FIRST_PERSON.test(about)) {
			out.push({
				id: "rules:summary:voice",
				category: "summary",
				title: "Write the summary without “I” and “my”",
				detail: "Resumes read better in implied first person: “Frontend engineer with…” rather than “I am a frontend engineer…”.",
				source: "rules",
				impact: missingPoints(report, "summary", "voice"),
			});
		}
	}

	// Experience
	const jobs = resume.employmentInfo;
	if (!jobs.length) {
		out.push({
			id: "rules:experience:none",
			category: "experience",
			title: "Add work experience",
			detail: "Internships, freelance work, open-source contributions and teaching assistant roles all count.",
			source: "rules",
			impact: missingPoints(report, "experience", "present"),
		});
	}
	for (const job of jobs) {
		const label = [job.jobTitle, job.companyName].filter((x) => x.trim()).join(" at ") || "a job";
		if (!job.jobTitle.trim() || !job.companyName.trim() || !job.joiningDate.trim()) {
			out.push({
				id: `rules:experience:complete:${job.id}`,
				category: "experience",
				title: `Complete the details for ${label}`,
				detail: "Every job needs a title, a company and a start date for the ATS to parse it.",
				source: "rules",
				impact: missingPoints(report, "experience", "complete") / Math.max(1, jobs.length),
			});
		}
		if (!job.jobProfile.trim()) {
			out.push({
				id: `rules:experience:empty:${job.id}`,
				category: "experience",
				title: `Describe your work at ${job.companyName || label}`,
				detail: "Add 3–5 bullet points: what you built or owned, the tools you used, and the result.",
				source: "rules",
				impact: missingPoints(report, "experience", "described") / Math.max(1, jobs.length),
			});
			continue;
		}
		const rewrite = bulletise(job.jobProfile);
		if (rewrite) {
			out.push({
				id: `rules:experience:bullets:${job.id}`,
				category: "experience",
				title: `Tighten the bullet points for ${label}`,
				detail: `This ${joinList(rewrite.changes)}. Wording is otherwise unchanged.`,
				source: "rules",
				patch: { type: "setEmploymentDescription", employmentId: job.id, value: rewrite.value },
				before: job.jobProfile,
			});
		}
		const bullets = splitBullets(job.jobProfile);
		if (bullets.length && bullets.filter(isQuantified).length / bullets.length < 0.3) {
			out.push({
				id: `rules:experience:metrics:${job.id}`,
				category: "experience",
				title: `Quantify your impact at ${job.companyName || label}`,
				detail:
					"Add real numbers where you have them: users or customers served, % faster, time or money saved, team size, release frequency. Recruiters skim for numbers.",
				source: "rules",
				impact: missingPoints(report, "experience", "metrics") / Math.max(1, jobs.length),
			});
		}
	}

	// Projects
	for (const project of resume.projects) {
		const name = project.projectTitle || "a project";
		if (!project.projectDetails.trim()) {
			out.push({
				id: `rules:projects:empty:${project.id}`,
				category: "projects",
				title: `Describe ${name}`,
				detail: "Say what it does, what you built, the stack, and any users, stars or results.",
				source: "rules",
				impact: missingPoints(report, "projects", "described") / Math.max(1, resume.projects.length),
			});
		} else {
			const rewrite = bulletise(project.projectDetails);
			if (rewrite) {
				out.push({
					id: `rules:projects:bullets:${project.id}`,
					category: "projects",
					title: `Tighten the description of ${name}`,
					detail: `This ${joinList(rewrite.changes)}. Wording is otherwise unchanged.`,
					source: "rules",
					patch: { type: "setProjectDescription", projectId: project.id, value: rewrite.value },
					before: project.projectDetails,
				});
			}
		}
		if (!project.liveLink && !project.repositoryLink) {
			out.push({
				id: `rules:projects:links:${project.id}`,
				category: "projects",
				title: `Link to the code or a demo of ${name}`,
				detail: "A repository or live link lets reviewers verify your work.",
				source: "rules",
				impact: missingPoints(report, "projects", "links") / Math.max(1, resume.projects.length),
			});
		}
	}
	if (!resume.projects.length && report.categories.find((c) => c.id === "projects")!.earned < 4) {
		out.push({
			id: "rules:projects:none",
			category: "projects",
			title: "Add one or two projects",
			detail: "Projects show initiative and fill keyword gaps, especially early in your career.",
			source: "rules",
			impact: missingPoints(report, "projects", "present"),
		});
	}

	// Skills used at work but missing from the Skills section: factual, safe to add.
	const listedLower = lowerSet(listedSkills(resume));
	const usedButUnlisted = new Map<string, string>();
	for (const s of [...jobs.flatMap((j) => j.skills), ...resume.projects.flatMap((pr) => pr.skillsUsed)]) {
		const canonical = canonicalSkill(s);
		if (!listedLower.has(canonical.toLowerCase())) usedButUnlisted.set(canonical.toLowerCase(), canonical);
	}
	if (usedButUnlisted.size) {
		out.push({
			id: "rules:skills:from-work",
			category: "skills",
			title: "List the skills you already use at work",
			detail: `These appear on your jobs or projects but not in your Skills section, where most ATS parsers look: ${Array.from(usedButUnlisted.values()).join(", ")}.`,
			source: "rules",
			patch: { type: "addSkills", skills: Array.from(usedButUnlisted.values()).slice(0, 30) },
		});
	}
	if (listedSkills(resume).size < 8) {
		out.push({
			id: "rules:skills:count",
			category: "skills",
			title: "List at least 8 skills",
			detail: "Include languages, frameworks, databases, cloud and tools you have used for real work.",
			source: "rules",
			impact: missingPoints(report, "skills", "count"),
		});
	}

	// Keyword gaps: only the user knows whether they have these skills.
	const alreadyAdding = lowerSet(usedButUnlisted.values());
	const gaps = report.keywords.missing.filter((s) => !alreadyAdding.has(s.toLowerCase())).slice(0, 10);
	if (gaps.length) {
		out.push({
			id: "rules:keywords:gaps",
			category: "keywords",
			title: `Add missing keywords for ${report.keywords.target}`,
			detail: `${report.keywords.source === "job-description" ? "The job description asks for" : "Most postings for this role ask for"}: ${gaps.join(", ")}. Only apply this if you have really used them, and mention them in a job or project too.`,
			source: "rules",
			patch: { type: "addSkills", skills: gaps },
			requiresConfirmation: true,
		});
	}

	// Education
	if (!resume.education.length) {
		out.push({
			id: "rules:education:none",
			category: "education",
			title: "Add your education",
			detail: "Many ATS filters require a degree field even for experienced roles.",
			source: "rules",
			impact: missingPoints(report, "education", "present") + missingPoints(report, "education", "complete"),
		});
	} else if (missingPoints(report, "education", "complete") > 0) {
		out.push({
			id: "rules:education:complete",
			category: "education",
			title: "Complete your education entries",
			detail: "Include the degree, the institution and the graduation year.",
			source: "rules",
			impact: missingPoints(report, "education", "complete"),
		});
	}

	// Readability
	const cliches = findCliches([about, ...jobs.map((j) => j.jobProfile), ...resume.projects.map((pr) => pr.projectDetails)].join("\n"));
	if (cliches.length) {
		out.push({
			id: "rules:readability:cliches",
			category: "readability",
			title: "Replace buzzwords with evidence",
			detail: `“${cliches.join("”, “")}” say little to a recruiter. Show the trait with a concrete result instead.`,
			source: "rules",
			impact: missingPoints(report, "readability", "cliches"),
		});
	}

	return finalise(resume, report, out, now, jobDescription);
}

export function severityFor(impact: number): Severity {
	return impact >= 4 ? "high" : impact >= 1.5 ? "medium" : "low";
}

/** Measure each patch's effect by re-scoring, fill in severity, and sort. */
export function finalise(
	resume: Resume,
	report: AtsReport,
	items: Array<Omit<Suggestion, "impact" | "severity"> & { impact?: number; severity?: Severity }>,
	now = new Date(),
	jobDescription?: string,
): Suggestion[] {
	const suggestions = items.map((item) => {
		let impact = item.impact ?? 0;
		if (item.patch) {
			try {
				const after = scoreResume(applyPatches(resume, [item.patch], now), { jobDescription, now });
				impact = Math.max(0, after.score - report.score);
			} catch {
				impact = 0;
			}
		}
		impact = Math.round(impact * 10) / 10;
		return { ...item, impact, severity: item.severity ?? severityFor(impact) } as Suggestion;
	});
	const rank = { high: 0, medium: 1, low: 2 };
	return suggestions.sort((a, b) => rank[a.severity] - rank[b.severity] || b.impact - a.impact);
}

/**
 * Whether a skills fix adds nothing that another one doesn't already add, and is no safer
 * to apply (a fix that needs confirming never replaces one that doesn't).
 */
function addsNothingNew(fix: Suggestion, other: Suggestion): boolean {
	if (fix.patch?.type !== "addSkills" || other.patch?.type !== "addSkills") return false;
	if (other.requiresConfirmation && !fix.requiresConfirmation) return false;
	const theirs = new Set(other.patch.skills.map((s) => canonicalSkill(s).toLowerCase()));
	return fix.patch.skills.every((s) => theirs.has(canonicalSkill(s).toLowerCase()));
}

/**
 * Drop rule patches that an AI patch already covers (same target), keeping rule advice,
 * and skills fixes that only repeat another one.
 */
export function mergeSuggestions(ai: Suggestion[], rules: Suggestion[]): Suggestion[] {
	const aiTargets = new Set(ai.filter((s) => s.patch && s.patch.type !== "addSkills").map((s) => patchTarget(s.patch!)));
	const kept = rules.filter((s) => !s.patch || s.patch.type === "addSkills" || !aiTargets.has(patchTarget(s.patch)));
	const rank = { high: 0, medium: 1, low: 2 };
	const sorted = [...ai, ...kept].sort((a, b) => rank[a.severity] - rank[b.severity] || b.impact - a.impact);
	return sorted.filter((s, i) => !sorted.slice(0, i).some((earlier) => addsNothingNew(s, earlier)));
}
