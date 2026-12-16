/** @format */

import AddIcon from "@mui/icons-material/Add";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { Box, Button, Chip, IconButton, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { groupName, groupSkills, SkillGroup } from "../../resume/skillGroups";
import { setSkills } from "../../services/resumeReducers";
import { ISkill } from "../../services/types";
import { RootState } from "../../store";
import { newNumericId } from "../utils/common";
import { ChipsInput } from "./fields";
import { useEditorTools } from "./tools";

const newSkill = (skill: string, group: string): ISkill => ({
	id: newNumericId(),
	skill,
	group,
	softwareVersion: "",
	lastUsed: "",
	usedFrom: "",
	usedTill: "",
});

/** The group's name, saved when the field loses focus or on Enter (so typing doesn't merge groups half-way). */
const GroupNameField = ({ name, onCommit }: { name: string; onCommit: (name: string) => void }) => {
	const [value, setValue] = useState(name);
	useEffect(() => setValue(name), [name]);
	return (
		<TextField
			size='small'
			label='Group name'
			placeholder='e.g. Languages & UI'
			value={value}
			onChange={(e) => setValue(e.target.value)}
			onBlur={() => onCommit(value)}
			onKeyDown={(e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					onCommit(value);
				}
			}}
			sx={{ flex: 1 }}
		/>
	);
};

export const SkillsSection = () => {
	const dispatch = useDispatch();
	const { removeWithUndo } = useEditorTools();
	const skills = useSelector((state: RootState) => state.skills);
	const jobs = useSelector((state: RootState) => state.employmentInfo);
	const projects = useSelector((state: RootState) => state.projects);
	// Groups the user has named but not filled yet: a group exists on the resume only through its skills.
	const [emptyGroups, setEmptyGroups] = useState<string[]>([]);

	const stored = groupSkills(skills);
	const groups: SkillGroup[] = [
		...stored,
		...emptyGroups.filter((name) => !stored.some((g) => g.name.toLowerCase() === name.toLowerCase())).map((name) => ({ name, skills: [] })),
	];
	if (!groups.length) groups.push({ name: "", skills: [] });
	const grouped = groups.length > 1 || groups[0].name !== "";

	const listed = new Set(skills.map((s) => s.skill.toLowerCase()));
	// Skills already named in jobs and projects are the strongest ones to list.
	const fromWork = Array.from(
		new Map(
			[...jobs.flatMap((j) => j.skills), ...projects.flatMap((p) => p.skillsUsed)]
				.map((s) => String(s).trim())
				.filter((s) => s && !listed.has(s.toLowerCase()))
				.map((s) => [s.toLowerCase(), s] as const)
		).values()
	);

	/** Make `names` the skills of one group; a skill typed here that sits in another group moves here. */
	const setGroup = (name: string, names: string[]) => {
		const wanted = names.map((n) => n.trim()).filter(Boolean);
		const moving = new Set(wanted.map((n) => n.toLowerCase()));
		const replacement = wanted.map((skill) => {
			const found = skills.find((s) => s.skill.toLowerCase() === skill.toLowerCase());
			return found ? { ...found, group: name } : newSkill(skill, name);
		});
		const next: ISkill[] = [];
		let placed = false;
		for (const s of skills) {
			if (groupName(s) === name) {
				if (!placed) next.push(...replacement);
				placed = true;
			} else if (!moving.has(s.skill.toLowerCase())) {
				next.push(s);
			}
		}
		if (!placed) next.push(...replacement);
		dispatch(setSkills(next));
	};

	const rename = (from: string, to: string) => {
		const name = to.trim();
		if (name === from) return;
		setEmptyGroups((list) => list.map((n) => (n === from ? name : n)));
		dispatch(setSkills(skills.map((s) => (groupName(s) === from ? { ...s, group: name } : s))));
	};

	const addGroup = () => {
		const taken = new Set(groups.map((g) => g.name.toLowerCase()));
		let n = stored.length + emptyGroups.length + 1;
		while (taken.has(`group ${n}`)) n++;
		setEmptyGroups((list) => [...list, `Group ${n}`]);
	};

	const removeGroup = (group: SkillGroup) => {
		setEmptyGroups((list) => list.filter((n) => n !== group.name));
		if (group.skills.length) {
			removeWithUndo(`Deleted ${group.name || "the skills without a group"}`, setSkills(skills.filter((s) => groupName(s) !== group.name)));
		}
	};

	return (
		<Box>
			<Typography variant='body2' color='text.secondary' sx={{ mb: 2 }}>
				List 8–15 skills, most important first, with the names job postings use, like “React” or “PostgreSQL”. Groups such as
				“Languages” or “Cloud & DevOps” are optional; each shows as a row on your resume.
			</Typography>
			<Stack spacing={2}>
				{groups.map((group) => {
					const input = (
						<ChipsInput
							label={group.name ? `Skills in ${group.name}` : "Skills"}
							value={group.skills.map((s) => s.skill)}
							onChange={(names) => setGroup(group.name, names)}
							placeholder='Type a skill and press Enter'
							helperText={grouped ? undefined : `${group.skills.length} listed. Paste a comma-separated list to add several at once.`}
						/>
					);
					return grouped ? (
						<Paper key={group.name || "(no group)"} variant='outlined' sx={{ p: 2 }}>
							<Stack direction='row' spacing={1} alignItems='center' sx={{ mb: 2 }}>
								<GroupNameField name={group.name} onCommit={(to) => rename(group.name, to)} />
								<Tooltip title='Delete this group'>
									<IconButton aria-label={`Delete group ${group.name || "without a name"}`} onClick={() => removeGroup(group)}>
										<DeleteOutlineIcon />
									</IconButton>
								</Tooltip>
							</Stack>
							{input}
						</Paper>
					) : (
						<Box key='(no group)'>{input}</Box>
					);
				})}
			</Stack>
			<Button startIcon={<AddIcon />} onClick={addGroup} sx={{ mt: 1.5 }}>
				{grouped ? "Add a group" : "Sort into groups"}
			</Button>
			{fromWork.length > 0 && (
				<Box sx={{ mt: 3 }}>
					<Typography variant='subtitle2'>From your experience and projects</Typography>
					<Stack direction='row' flexWrap='wrap' gap={1} sx={{ mt: 1 }}>
						{fromWork.map((skill) => (
							<Chip
								key={skill}
								label={`+ ${skill}`}
								variant='outlined'
								color='primary'
								onClick={() => setGroup(groups[0].name, [...groups[0].skills.map((s) => s.skill), skill])}
							/>
						))}
					</Stack>
				</Box>
			)}
		</Box>
	);
};
