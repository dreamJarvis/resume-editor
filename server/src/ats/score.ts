/**
 * Deterministic ATS score (0-100). Every point comes from a named check, so
 * the score is explainable and the same resume always gets the same score.
 */
import type { Resume } from "../resume/schema.ts";
import {
	allResumeSkills,
	listedSkills,
	lowerSet,
	splitBullets,
	totalExperienceMonths,
	wordCount,
} from "../resume/text.ts";
import { ACTION_VERBS, canonicalSkill, CLICHES, detectSkills, FIRST_PERSON } from "./keywords.ts";
import { primaryRoleFamily } from "./roles.ts";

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

export interface KeywordReport {
	source: "job-description" | "role";
	target: string;
	matched: string[];
	missing: string[];
}

export interface AtsReport {
	score: number;
	grade: "Excellent" | "Good" | "Fair" | "Needs work";
	categories: AtsCategory[];
	keywords: KeywordReport;
}

export interface ScoreOptions {
	jobDescription?: string;
	now?: Date;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
const round1 = (n: number) => Math.round(n * 10) / 10;

function check(id: string, label: string, max: number, fraction: number, detail?: string): AtsCheck {
	const earned = round1(max * clamp01(fraction));
	return { id, label, max, earned, passed: earned >= max - 0.05, detail };
}

function category(id: CategoryId, label: string, checks: AtsCheck[]): AtsCategory {
	return {
		id,
		label,
		checks,
		earned: round1(checks.reduce((sum, c) => sum + c.earned, 0)),
		max: checks.reduce((sum, c) => sum + c.max, 0),
	};
}

export function startsWithActionVerb(bullet: string): boolean {
	const first = bullet.trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, "") ?? "";
	return ACTION_VERBS.has(first);
}

export function isQuantified(bullet: string): boolean {
	return /\d|%|\b(one|two|three|four|five|ten|hundred|thousand|million|billion)\b/i.test(bullet);
}

export function findCliches(text: string): string[] {
	const lower = text.toLowerCase();
	return CLICHES.filter((cliche) => lower.includes(cliche));
}

/** Bullets used to judge writing quality: job descriptions, or project descriptions when there are no jobs. */
export function experienceBullets(resume: Resume): string[] {
	const source = resume.employmentInfo.length
		? resume.employmentInfo.map((job) => job.jobProfile)
		: resume.projects.map((p) => p.projectDetails);
	return source.flatMap((text) => splitBullets(text));
}

export function keywordReport(resume: Resume, jobDescription?: string): KeywordReport {
	const have = allResumeSkills(resume);
	const fromJd = jobDescription ? detectSkills(jobDescription) : new Set<string>();
	let source: KeywordReport["source"] = "role";
	let target = "";
	let wanted: string[];
	if (fromJd.size >= 3) {
		source = "job-description";
		target = "the job description";
		wanted = Array.from(fromJd);
	} else {
		const family = primaryRoleFamily(resume);
		target = family.titles[0];
		wanted = family.coreSkills;
	}
	return {
		source,
		target,
		matched: wanted.filter((s) => have.has(s)),
		missing: wanted.filter((s) => !have.has(s)),
	};
}

export function scoreResume(resume: Resume, options: ScoreOptions = {}): AtsReport {
	const p = resume.personalDetails;
	const about = p.about.trim();
	const jobs = resume.employmentInfo;
	const projects = resume.projects;
	const listed = listedSkills(resume);
	const experienceMonths = totalExperienceMonths(resume, options.now);

	// Contact
	const phoneDigits = p.contactNumbers.contactPhoneNumber.replace(/\D/g, "").length;
	const nameParts = [p.firstName, p.lastName].filter((x) => x.trim()).length;
	const contact = category("contact", "Contact details", [
		check("name", "Full name", 2, nameParts / 2, nameParts < 2 ? "Add your first and last name." : undefined),
		check("email", "Professional email", 2, /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email) ? 1 : 0, p.email ? undefined : "Add an email address."),
		check("phone", "Phone number", 2, phoneDigits >= 7 ? 1 : 0, phoneDigits >= 7 ? undefined : "Add a phone number."),
		check("linkedin", "LinkedIn profile", 2, /linkedin\.com\//i.test(p.additionalInfo.linkedIn) ? 1 : 0),
		check("github", "GitHub or portfolio", 1, p.additionalInfo.github || p.additionalInfo.portfolio ? 1 : 0),
		check("location", "City", 1, p.address.city.trim() ? 1 : 0, "Recruiters filter by location."),
	]);

	// Summary
	const summaryWords = wordCount(about);
	const summarySkills = detectSkills(about);
	const knownSkills = allResumeSkills(resume);
	const summarySkillHits = Array.from(summarySkills).filter((s) => knownSkills.has(s)).length;
	const summary = category("summary", "Professional summary", [
		check("present", "Has a summary", 4, about ? 1 : 0, about ? undefined : "Add a 2–4 sentence summary at the top."),
		check(
			"length",
			"30–120 words",
			3,
			!about ? 0 : summaryWords >= 30 && summaryWords <= 120 ? 1 : summaryWords >= 15 && summaryWords <= 200 ? 0.5 : 0.2,
			about ? `${summaryWords} words` : undefined,
		),
		check("voice", "No first-person pronouns", 1, about && !FIRST_PERSON.test(about) ? 1 : 0),
		check("keywords", "Mentions your core skills", 2, summarySkillHits >= 2 ? 1 : summarySkillHits === 1 ? 0.5 : 0),
	]);

	// Experience
	const bullets = experienceBullets(resume);
	const verbShare = bullets.length ? bullets.filter(startsWithActionVerb).length / bullets.length : 0;
	const numberShare = bullets.length ? bullets.filter(isQuantified).length / bullets.length : 0;
	const completeJobs = jobs.filter((j) => j.jobTitle.trim() && j.companyName.trim() && j.joiningDate.trim()).length;
	const describedJobs = jobs.filter((j) => splitBullets(j.jobProfile).length >= 2).length;
	const experience = category("experience", "Work experience", [
		check(
			"present",
			"Lists work experience",
			5,
			jobs.length ? 1 : projects.length >= 2 ? 0.4 : 0,
			jobs.length ? undefined : "No jobs listed; internships and freelance work count too.",
		),
		check("complete", "Title, company and dates on every job", 5, jobs.length ? completeJobs / jobs.length : 0),
		check("described", "At least two bullet points per job", 5, jobs.length ? describedJobs / jobs.length : 0),
		check(
			"verbs",
			"Bullets start with action verbs",
			5,
			verbShare / 0.7,
			bullets.length ? `${Math.round(verbShare * 100)}% of bullets` : undefined,
		),
		check(
			"metrics",
			"Achievements are quantified",
			5,
			numberShare / 0.3,
			bullets.length ? `${Math.round(numberShare * 100)}% of bullets have numbers` : undefined,
		),
	]);

	// Skills
	const usedInWork = new Set<string>();
	jobs.forEach((j) => j.skills.forEach((s) => usedInWork.add(canonicalSkill(s))));
	projects.forEach((pr) => pr.skillsUsed.forEach((s) => usedInWork.add(canonicalSkill(s))));
	const workText = [...jobs.map((j) => j.jobProfile), ...projects.map((pr) => pr.projectDetails)].join("\n");
	const workTextLower = workText.toLowerCase();
	const detectedInWork = detectSkills(workText);
	const usedLower = lowerSet(usedInWork);
	const evidenced = Array.from(listed).filter(
		(s) => usedLower.has(s.toLowerCase()) || detectedInWork.has(s) || workTextLower.includes(s.toLowerCase()),
	).length;
	const listedLower = lowerSet(listed);
	const covered = Array.from(usedInWork).filter((s) => listedLower.has(s.toLowerCase())).length;
	const skills = category("skills", "Skills", [
		check("count", "At least 8 skills listed", 6, listed.size / 8, `${listed.size} listed`),
		check("evidenced", "Skills backed by jobs or projects", 4, listed.size ? evidenced / listed.size : 0),
		check(
			"covered",
			"Skills used at work appear in the Skills section",
			5,
			!listed.size ? 0 : usedInWork.size ? covered / usedInWork.size : 1,
		),
	]);

	// Education
	const completeEdu = resume.education.filter((e) => e.course.trim() && e.university.trim() && e.graduationYear.trim()).length;
	const education = category("education", "Education", [
		check("present", "Lists education", 6, resume.education.length ? 1 : 0),
		check("complete", "Degree, institution and year", 4, resume.education.length ? completeEdu / resume.education.length : 0),
	]);

	// Projects
	const projectsOptional = !projects.length && experienceMonths >= 36;
	const projectChecks = projectsOptional
		? [
				check("present", "Projects (optional with 3+ years of experience)", 4, 1),
				check("described", "Projects explain what was built", 3, 0.5),
				check("tech", "Projects list technologies", 2, 0.5),
				check("links", "Projects link to code or a demo", 1, 0.5),
			]
		: [
				check("present", "Lists projects", 4, projects.length ? 1 : 0),
				check(
					"described",
					"Projects explain what was built",
					3,
					projects.length ? projects.filter((pr) => wordCount(pr.projectDetails) >= 15).length / projects.length : 0,
				),
				check("tech", "Projects list technologies", 2, projects.length ? projects.filter((pr) => pr.skillsUsed.length).length / projects.length : 0),
				check(
					"links",
					"Projects link to code or a demo",
					1,
					projects.length ? projects.filter((pr) => pr.liveLink || pr.repositoryLink).length / projects.length : 0,
				),
			];
	const projectsCategory = category("projects", "Projects", projectChecks);

	// Keywords
	const kw = keywordReport(resume, options.jobDescription);
	const kwTotal = kw.matched.length + kw.missing.length;
	const keywords = category("keywords", "Keyword match", [
		check(
			"match",
			kw.source === "job-description" ? "Matches the job description's skills" : `Covers core skills for ${kw.target}`,
			15,
			kwTotal ? kw.matched.length / kwTotal : 0,
			`${kw.matched.length} of ${kwTotal} keywords`,
		),
	]);

	// Readability
	const proseBlocks = [about, ...jobs.map((j) => j.jobProfile), ...projects.map((pr) => pr.projectDetails)].filter((t) => t.trim());
	const allBullets = [...jobs, ...projects].flatMap((x) => splitBullets("jobProfile" in x ? x.jobProfile : x.projectDetails));
	const cliches = findCliches(proseBlocks.join("\n"));
	const walls = proseBlocks.flatMap((block) => block.split(/\r?\n/)).filter((line) => wordCount(line) > 60).length;
	const hasProse = proseBlocks.length > 0;
	const readability = category("readability", "Readability", [
		check(
			"voice",
			"Bullets avoid I / my",
			2,
			!hasProse ? 0 : allBullets.length ? allBullets.filter((b) => !FIRST_PERSON.test(b)).length / allBullets.length : 1,
		),
		check(
			"cliches",
			"No filler buzzwords",
			2,
			!hasProse ? 0 : cliches.length === 0 ? 1 : cliches.length === 1 ? 0.5 : 0,
			cliches.length ? `Found: ${cliches.join(", ")}` : undefined,
		),
		check("concise", "No wall-of-text paragraphs", 1, !hasProse ? 0 : walls === 0 ? 1 : 0),
	]);

	const categories = [contact, summary, experience, skills, education, projectsCategory, keywords, readability];
	const score = Math.round(categories.reduce((sum, c) => sum + c.earned, 0));
	const grade: AtsReport["grade"] = score >= 80 ? "Excellent" : score >= 65 ? "Good" : score >= 50 ? "Fair" : "Needs work";
	return { score, grade, categories, keywords: kw };
}
