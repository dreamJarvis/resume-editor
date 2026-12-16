import { canonicalSkill, detectSkills } from "../ats/keywords.ts";
import type { Resume } from "./schema.ts";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Parse the date formats found in resumes: 2021-03-04, 2021-03, Mar 2021, March 2021, 03/2021, 2021. */
export function parseLooseDate(value: string | undefined | null): Date | null {
	if (!value) return null;
	const s = value.trim().toLowerCase();
	if (!s) return null;
	let m = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
	if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, m[3] ? +m[3] : 1));
	m = s.match(/^([a-z]{3})[a-z]*\.?\s*'?(\d{2,4})$/);
	if (m && MONTHS.includes(m[1])) {
		const year = m[2].length === 2 ? 2000 + +m[2] : +m[2];
		return new Date(Date.UTC(year, MONTHS.indexOf(m[1]), 1));
	}
	m = s.match(/^(\d{1,2})[/.-](\d{4})$/);
	if (m) return new Date(Date.UTC(+m[2], +m[1] - 1, 1));
	m = s.match(/^(\d{4})$/);
	if (m) return new Date(Date.UTC(+m[1], 0, 1));
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function toIsoDate(date: Date): string {
	return date.toISOString().slice(0, 10);
}

export function monthsBetween(start: Date, end: Date): number {
	return Math.max(
		0,
		(end.getUTCFullYear() - start.getUTCFullYear()) * 12 + (end.getUTCMonth() - start.getUTCMonth()),
	);
}

/** Total months of employment, counting overlapping jobs once. */
export function totalExperienceMonths(resume: Resume, now = new Date()): number {
	const intervals: Array<[number, number]> = [];
	for (const job of resume.employmentInfo) {
		const start = parseLooseDate(job.joiningDate);
		if (!start) continue;
		const end = job.currentEmployer ? now : parseLooseDate(job.leavingDate) ?? now;
		if (end.getTime() < start.getTime()) continue;
		intervals.push([start.getTime(), end.getTime()]);
	}
	intervals.sort((a, b) => a[0] - b[0]);
	let months = 0;
	let current: [number, number] | null = null;
	for (const interval of intervals) {
		if (current && interval[0] <= current[1]) {
			current[1] = Math.max(current[1], interval[1]);
			continue;
		}
		if (current) months += monthsBetween(new Date(current[0]), new Date(current[1]));
		current = [...interval];
	}
	if (current) months += monthsBetween(new Date(current[0]), new Date(current[1]));
	return months;
}

const BULLET_PREFIX = /^\s*(?:[•●▪◦‣∙·*–-]|\d+[.)])\s+/;

/**
 * Split a description into bullet points: by line, or by sentence when it is one paragraph.
 * "**bold**" marks (the editor's way to bold a metric) are dropped, so "**Built**" still starts with a verb.
 */
export function splitBullets(text: string): string[] {
	const lines = text
		.split(/\r?\n/)
		.map((line) => line.replace(BULLET_PREFIX, "").replace(/\*\*(.+?)\*\*/g, "$1").trim())
		.filter(Boolean);
	if (lines.length > 1) return lines;
	const single = lines[0] ?? "";
	return single
		.split(/(?<=[.!?])\s+(?=[A-Z])/)
		.map((sentence) => sentence.trim())
		.filter(Boolean);
}

export function wordCount(text: string): number {
	return text.split(/\s+/).filter(Boolean).length;
}

export function fullName(resume: Resume): string {
	return `${resume.personalDetails.firstName} ${resume.personalDetails.lastName}`.trim();
}

/** Plain-text rendering used for keyword matching and as LLM input. */
export function resumeToText(resume: Resume): string {
	const p = resume.personalDetails;
	const parts: string[] = [];
	parts.push(fullName(resume));
	parts.push(
		[p.email, p.contactNumbers.contactPhoneNumber, p.address.city, p.address.state, p.additionalInfo.linkedIn, p.additionalInfo.github, p.additionalInfo.portfolio]
			.filter(Boolean)
			.join(" | "),
	);
	if (p.about) parts.push(`SUMMARY\n${p.about}`);
	if (resume.employmentInfo.length) {
		parts.push("EXPERIENCE");
		for (const job of resume.employmentInfo) {
			const end = job.currentEmployer ? "Present" : job.leavingDate;
			parts.push(`[employmentId=${job.id}] ${job.jobTitle} at ${job.companyName} (${job.joiningDate} – ${end})`);
			if (job.skills.length) parts.push(`Skills: ${job.skills.join(", ")}`);
			if (job.jobProfile) parts.push(job.jobProfile);
		}
	}
	if (resume.projects.length) {
		parts.push("PROJECTS");
		for (const project of resume.projects) {
			parts.push(`[projectId=${project.id}] ${project.projectTitle}${project.client ? ` (${project.client})` : ""}`);
			if (project.skillsUsed.length) parts.push(`Tech: ${project.skillsUsed.join(", ")}`);
			if (project.projectDetails) parts.push(project.projectDetails);
		}
	}
	if (resume.education.length) {
		parts.push("EDUCATION");
		for (const edu of resume.education) {
			parts.push(
				[edu.course, edu.specialization, edu.university, [edu.startingYear, edu.graduationYear].filter(Boolean).join(" – ")]
					.filter(Boolean)
					.join(", "),
			);
		}
	}
	if (resume.publications.length) {
		parts.push("PUBLICATIONS");
		for (const pub of resume.publications) {
			const kind = pub.type ? `${pub.type}: ` : "";
			parts.push(`${kind}${[pub.title, pub.publisher, pub.date, pub.link].filter(Boolean).join(", ")}`);
		}
	}
	if (resume.skills.length) parts.push(`SKILLS\n${resume.skills.map((s) => s.skill).join(", ")}`);
	return parts.filter(Boolean).join("\n");
}

/** Skills listed in the Skills section, canonicalised. */
export function listedSkills(resume: Resume): Set<string> {
	return new Set(resume.skills.map((s) => canonicalSkill(s.skill)));
}

/** Skills the candidate shows anywhere: skills section, job and project skill lists, and text. */
export function allResumeSkills(resume: Resume): Set<string> {
	const skills = listedSkills(resume);
	for (const job of resume.employmentInfo) job.skills.forEach((s) => skills.add(canonicalSkill(s)));
	for (const project of resume.projects) project.skillsUsed.forEach((s) => skills.add(canonicalSkill(s)));
	detectSkills(resumeToText(resume)).forEach((s) => skills.add(s));
	return skills;
}

export function lowerSet(values: Iterable<string>): Set<string> {
	return new Set(Array.from(values, (v) => v.toLowerCase()));
}
