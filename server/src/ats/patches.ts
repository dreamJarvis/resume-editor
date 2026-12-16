/**
 * A patch is one concrete edit a suggestion can make to a resume. The user
 * picks suggestions in the UI; the selected patches are applied here.
 */
import { z } from "zod";
import { HttpError } from "../http.ts";
import { newNumericId, normaliseResume, type Resume } from "../resume/schema.ts";
import { parseLooseDate, toIsoDate } from "../resume/text.ts";
import { canonicalSkill } from "./keywords.ts";

const longText = z.string().trim().min(1).max(5000);

export const patchSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("setSummary"), value: longText }),
	z.object({ type: z.literal("setEmploymentDescription"), employmentId: z.coerce.number(), value: longText }),
	z.object({ type: z.literal("setProjectDescription"), projectId: z.coerce.string(), value: longText }),
	z.object({ type: z.literal("addSkills"), skills: z.array(z.string().trim().min(1).max(80)).min(1).max(30) }),
	z.object({
		type: z.literal("setContactLink"),
		field: z.enum(["linkedIn", "github", "portfolio"]),
		value: z.url({ protocol: /^https?$/ }).max(300),
	}),
]);

export type Patch = z.infer<typeof patchSchema>;

/** Where a patch writes, so two patches to the same place can be detected. */
export function patchTarget(patch: Patch): string {
	switch (patch.type) {
		case "setSummary":
			return "summary";
		case "setEmploymentDescription":
			return `employment:${patch.employmentId}`;
		case "setProjectDescription":
			return `project:${patch.projectId}`;
		case "addSkills":
			return "skills";
		case "setContactLink":
			return `contact:${patch.field}`;
	}
}

function skillDates(resume: Resume, skill: string, now: Date) {
	const lower = skill.toLowerCase();
	let start: Date | null = null;
	let end: Date | null = null;
	for (const job of resume.employmentInfo) {
		const uses =
			job.skills.some((s) => canonicalSkill(s).toLowerCase() === lower) || job.jobProfile.toLowerCase().includes(lower);
		if (!uses) continue;
		const from = parseLooseDate(job.joiningDate);
		const to = job.currentEmployer ? now : parseLooseDate(job.leavingDate) ?? now;
		if (from && (!start || from < start)) start = from;
		if (!end || to > end) end = to;
	}
	const today = toIsoDate(now);
	return {
		usedFrom: start ? toIsoDate(start) : today,
		usedTill: end ? toIsoDate(end) : today,
		lastUsed: end ? toIsoDate(end) : today,
	};
}

export function applyPatches(resume: Resume, patches: Patch[], now = new Date()): Resume {
	const next: Resume = structuredClone(resume);
	for (const patch of patches) {
		switch (patch.type) {
			case "setSummary":
				next.personalDetails.about = patch.value;
				break;
			case "setEmploymentDescription": {
				const job = next.employmentInfo.find((j) => j.id === patch.employmentId);
				if (!job) throw new HttpError(400, "PATCH_TARGET_NOT_FOUND", "That job is no longer in the resume.");
				job.jobProfile = patch.value;
				break;
			}
			case "setProjectDescription": {
				const project = next.projects.find((pr) => pr.id === patch.projectId);
				if (!project) throw new HttpError(400, "PATCH_TARGET_NOT_FOUND", "That project is no longer in the resume.");
				project.projectDetails = patch.value;
				break;
			}
			case "addSkills": {
				const have = new Set(next.skills.map((s) => canonicalSkill(s.skill).toLowerCase()));
				for (const raw of patch.skills) {
					const skill = canonicalSkill(raw);
					if (have.has(skill.toLowerCase())) continue;
					have.add(skill.toLowerCase());
					next.skills.push({ id: newNumericId(), skill, group: "", softwareVersion: "", ...skillDates(next, skill, now) });
				}
				break;
			}
			case "setContactLink":
				next.personalDetails.additionalInfo[patch.field] = patch.value;
				break;
		}
	}
	return normaliseResume(next);
}
