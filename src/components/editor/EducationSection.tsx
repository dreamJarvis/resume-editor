/** @format */

import AddIcon from "@mui/icons-material/Add";
import { Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { addNewEducationData, removeEducation, updateEducationData } from "../../services/resumeReducers";
import { IEducationInfo } from "../../services/types";
import { RootState } from "../../store";
import { getInitializedEducationData } from "../utils/common";
import { EDUCATION_LEVEL, GRADING_SYSTEM } from "../utils/constants";
import { EntryCard, formGrid, fullRow } from "./EntryCard";
import { dateRange, MonthField } from "./fields";
import { useEditorTools } from "./tools";

const LEVELS = [...EDUCATION_LEVEL.map((l) => l.value), "Diploma", "Class XII", "Class X"];
const COURSE_TYPES = [
	{ value: "full time", label: "Full-time" },
	{ value: "part-time", label: "Part-time" },
	{ value: "correspondance/Distance Learning", label: "Distance learning" },
];

function missingFor(edu: IEducationInfo): string {
	const missing: string[] = [];
	if (!edu.course.trim()) missing.push("degree or course");
	if (!edu.university.trim()) missing.push("institute");
	if (!edu.graduationYear) missing.push("graduation date");
	return missing.join(", ");
}

export const EducationSection = ({ showErrors }: { showErrors: boolean }) => {
	const dispatch = useDispatch();
	const { removeWithUndo } = useEditorTools();
	const entries = useSelector((state: RootState) => state.education);
	const [expanded, setExpanded] = useState<number | null>(entries.length === 1 ? entries[0].id : null);

	const update = (edu: IEducationInfo, patch: Partial<IEducationInfo>) => dispatch(updateEducationData({ ...edu, ...patch }));
	const add = () => {
		const edu: IEducationInfo = {
			...getInitializedEducationData(null),
			education: "Graduation",
			courseType: "full time",
			startingYear: "",
			graduationYear: "",
			gradingSystem: "",
			marks: "",
			completed: "yes",
		};
		dispatch(addNewEducationData(edu));
		setExpanded(edu.id);
	};

	return (
		<Box>
			<Typography variant='body2' color='text.secondary' sx={{ mb: 2 }}>
				Many ATS filters look for a degree, even for experienced roles. Add your highest qualification first.
			</Typography>
			<Stack spacing={1.5}>
				{entries.map((edu) => {
					const title = [edu.course, edu.university].map((s) => s.trim()).filter(Boolean).join(" · ") || "New education";
					const completed = edu.completed !== "no";
					const error = (empty: boolean) => showErrors && empty;
					return (
						<EntryCard
							key={edu.id}
							title={title}
							subtitle={dateRange(edu.startingYear, edu.graduationYear, false)}
							expanded={expanded === edu.id}
							onToggle={() => setExpanded(expanded === edu.id ? null : edu.id)}
							onDelete={() => removeWithUndo(`Deleted ${title}`, removeEducation(edu.id))}
							missing={missingFor(edu)}>
							<Box sx={formGrid}>
								<TextField
									label='Degree or course'
									required
									placeholder='B.Tech'
									value={edu.course}
									error={error(!edu.course.trim())}
									onChange={(e) => update(edu, { course: e.target.value })}
								/>
								<TextField
									label='Specialisation'
									placeholder='Computer Science'
									value={edu.specialization}
									onChange={(e) => update(edu, { specialization: e.target.value })}
								/>
								<TextField
									sx={fullRow}
									label='Institute'
									required
									value={edu.university}
									error={error(!edu.university.trim())}
									onChange={(e) => update(edu, { university: e.target.value })}
								/>
								<TextField select label='Level' value={LEVELS.includes(edu.education) ? edu.education : ""} onChange={(e) => update(edu, { education: e.target.value })}>
									{LEVELS.map((level) => (
										<MenuItem key={level} value={level}>
											{level}
										</MenuItem>
									))}
								</TextField>
								<TextField select label='Mode' value={edu.courseType} onChange={(e) => update(edu, { courseType: e.target.value })}>
									{COURSE_TYPES.map((t) => (
										<MenuItem key={t.value} value={t.value}>
											{t.label}
										</MenuItem>
									))}
								</TextField>
								<MonthField label='Start' value={edu.startingYear} onChange={(startingYear) => update(edu, { startingYear })} />
								<MonthField
									label={completed ? "Graduated" : "Expected graduation"}
									required
									value={edu.graduationYear}
									error={error(!edu.graduationYear)}
									onChange={(graduationYear) => update(edu, { graduationYear })}
								/>
								<FormControlLabel
									sx={fullRow}
									control={<Checkbox checked={!completed} onChange={(e) => update(edu, { completed: e.target.checked ? "no" : "yes" })} />}
									label='Still studying'
								/>
								<TextField
									select
									label='Grading'
									value={GRADING_SYSTEM.some((g) => g.value === edu.gradingSystem) ? edu.gradingSystem : ""}
									onChange={(e) => update(edu, { gradingSystem: e.target.value })}>
									<MenuItem value=''>Not stated</MenuItem>
									{GRADING_SYSTEM.map((g) => (
										<MenuItem key={g.value} value={g.value}>
											{g.label}
										</MenuItem>
									))}
								</TextField>
								<TextField
									label='Score'
									placeholder='8.6 or 82%'
									value={edu.marks === "no" ? "" : edu.marks}
									onChange={(e) => update(edu, { marks: e.target.value })}
								/>
							</Box>
						</EntryCard>
					);
				})}
			</Stack>
			<Button startIcon={<AddIcon />} onClick={add} sx={{ mt: 2 }}>
				Add education
			</Button>
		</Box>
	);
};
