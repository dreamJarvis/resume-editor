/** @format */

import AddIcon from "@mui/icons-material/Add";
import { Box, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { addNewProjectData, removeProject, updateProjectData } from "../../services/resumeReducers";
import { IProjectInfo } from "../../services/types";
import { RootState } from "../../store";
import { getInitializedProjectInfo } from "../utils/common";
import { EntryCard, formGrid, fullRow } from "./EntryCard";
import { ChipsInput, dateRange, MonthField } from "./fields";
import { useEditorTools } from "./tools";

export const ProjectsSection = ({ showErrors }: { showErrors: boolean }) => {
	const dispatch = useDispatch();
	const { removeWithUndo } = useEditorTools();
	const projects = useSelector((state: RootState) => state.projects);
	const jobs = useSelector((state: RootState) => state.employmentInfo);
	const education = useSelector((state: RootState) => state.education);
	const [expanded, setExpanded] = useState<string | null>(projects.length === 1 ? projects[0].id : null);

	const associations = [
		"self-project",
		...jobs.map((j) => `${j.jobTitle} - ${j.companyName}`),
		...education.map((e) => `${e.course} - ${e.university}`),
	].filter((v, i, all) => v.replace(/[\s-]/g, "") && all.indexOf(v) === i);

	const update = (project: IProjectInfo, patch: Partial<IProjectInfo>) => dispatch(updateProjectData({ ...project, ...patch }));
	const add = () => {
		const project: IProjectInfo = {
			...getInitializedProjectInfo(null),
			projectAssociation: "self-project",
			projectStatus: "completed",
			started: "",
			completed: "",
		};
		dispatch(addNewProjectData(project));
		setExpanded(project.id);
	};

	return (
		<Box>
			<Typography variant='body2' color='text.secondary' sx={{ mb: 2 }}>
				Projects matter most early in your career. Say what you built, with which technologies, and link to the code or a demo.
			</Typography>
			<Stack spacing={1.5}>
				{projects.map((project) => {
					const title = project.projectTitle.trim() || "New project";
					const inProgress = project.projectStatus === "in-progress";
					return (
						<EntryCard
							key={project.id}
							title={title}
							subtitle={dateRange(project.started, project.completed, inProgress)}
							expanded={expanded === project.id}
							onToggle={() => setExpanded(expanded === project.id ? null : project.id)}
							onDelete={() => removeWithUndo(`Deleted ${title}`, removeProject(project.id))}
							missing={project.projectTitle.trim() ? undefined : "title"}>
							<Box sx={formGrid}>
								<TextField
									sx={fullRow}
									label='Project title'
									required
									value={project.projectTitle}
									error={showErrors && !project.projectTitle.trim()}
									onChange={(e) => update(project, { projectTitle: e.target.value })}
								/>
								<TextField
									sx={fullRow}
									label='What it does and what you built'
									value={project.projectDetails}
									onChange={(e) => update(project, { projectDetails: e.target.value })}
									multiline
									minRows={3}
									helperText='One point per line, e.g. “Built a REST API in Node.js serving **2k users**” (asterisks make words bold).'
								/>
								<Box sx={fullRow}>
									<ChipsInput
										label='Technologies'
										value={project.skillsUsed.filter(Boolean)}
										onChange={(skillsUsed) => update(project, { skillsUsed })}
										placeholder='React, Node.js…'
									/>
								</Box>
								<TextField select label='Status' value={inProgress ? "in-progress" : "completed"} onChange={(e) => update(project, { projectStatus: e.target.value })}>
									<MenuItem value='completed'>Completed</MenuItem>
									<MenuItem value='in-progress'>In progress</MenuItem>
								</TextField>
								<TextField
									select
									label='Done as part of'
									value={associations.includes(project.projectAssociation) ? project.projectAssociation : ""}
									onChange={(e) => update(project, { projectAssociation: e.target.value })}>
									{associations.map((a) => (
										<MenuItem key={a} value={a}>
											{a === "self-project" ? "Personal project" : a}
										</MenuItem>
									))}
								</TextField>
								<MonthField label='Start' value={project.started} onChange={(started) => update(project, { started })} />
								<MonthField
									label='End'
									disabled={inProgress}
									value={inProgress ? "" : project.completed}
									onChange={(completed) => update(project, { completed })}
								/>
								<TextField
									label='Code repository'
									placeholder='https://github.com/you/project'
									value={project.repositoryLink}
									onChange={(e) => update(project, { repositoryLink: e.target.value })}
								/>
								<TextField
									label='Live demo'
									placeholder='https://…'
									value={project.liveLink ?? ""}
									onChange={(e) => update(project, { liveLink: e.target.value })}
								/>
							</Box>
						</EntryCard>
					);
				})}
			</Stack>
			<Button startIcon={<AddIcon />} onClick={add} sx={{ mt: 2 }}>
				Add project
			</Button>
		</Box>
	);
};
