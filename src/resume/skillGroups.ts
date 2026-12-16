/** @format */

import { ISkill } from "../services/types";

export interface SkillGroup {
	/** "" for skills without a group. */
	name: string;
	skills: ISkill[];
}

export const groupName = (skill: ISkill) => (skill.group ?? "").trim();

/** Skills under their group names, groups in the order they first appear. */
export function groupSkills(skills: ISkill[]): SkillGroup[] {
	const groups = new Map<string, ISkill[]>();
	for (const skill of skills) {
		if (!skill.skill.trim()) continue;
		const name = groupName(skill);
		groups.set(name, [...(groups.get(name) ?? []), skill]);
	}
	return Array.from(groups, ([name, list]) => ({ name, skills: list }));
}
