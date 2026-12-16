/** @format */

import AddIcon from "@mui/icons-material/Add";
import { Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { addNewEmploymentData, removeEmployment, updateEmploymentDate } from "../../services/resumeReducers";
import { IEmploymentInfo } from "../../services/types";
import { RootState } from "../../store";
import { getInitializedEmploymentInfo, getTodaysDateISOFormat, getTotalExperienceInMonths } from "../utils/common";
import { NOTICE_PERIOD } from "../utils/constants";
import { EntryCard, formGrid, fullRow } from "./EntryCard";
import { ChipsInput, dateRange, MonthField } from "./fields";
import { useEditorTools } from "./tools";

const EMPLOYMENT_TYPES = [
	{ value: "full time", label: "Full-time" },
	{ value: "part time", label: "Part-time" },
	{ value: "contract", label: "Contract" },
	{ value: "internship", label: "Internship" },
	{ value: "freelance", label: "Freelance" },
];

function withExperience(job: IEmploymentInfo): IEmploymentInfo {
	if (!job.joiningDate) return { ...job, totalExperience: 0 };
	const end = job.currentEmployer || !job.leavingDate ? new Date() : new Date(job.leavingDate);
	return { ...job, totalExperience: getTotalExperienceInMonths(end, new Date(job.joiningDate)) };
}

function missingFor(job: IEmploymentInfo): string {
	const missing: string[] = [];
	if (!String(job.jobTitle).trim()) missing.push("job title");
	if (!String(job.companyName).trim()) missing.push("company");
	if (!job.joiningDate) missing.push("start date");
	if (!job.currentEmployer && !job.leavingDate) missing.push("end date");
	return missing.join(", ");
}

export const ExperienceSection = ({ showErrors }: { showErrors: boolean }) => {
	const dispatch = useDispatch();
	const { removeWithUndo } = useEditorTools();
	const jobs = useSelector((state: RootState) => state.employmentInfo);
	const [expanded, setExpanded] = useState<number | null>(jobs.length === 1 ? jobs[0].id : null);

	const update = (job: IEmploymentInfo, patch: Partial<IEmploymentInfo>) =>
		dispatch(updateEmploymentDate(withExperience({ ...job, ...patch })));

	const add = () => {
		const job: IEmploymentInfo = {
			...getInitializedEmploymentInfo(null),
			employmenttype: "full time",
			joiningDate: "",
			leavingDate: "",
		};
		dispatch(addNewEmploymentData(job));
		setExpanded(job.id);
	};

	return (
		<Box>
			<Typography variant='body2' color='text.secondary' sx={{ mb: 2 }}>
				Most recent first. Internships, freelance work and open-source contributions all count.
			</Typography>
			<Stack spacing={1.5}>
				{jobs.map((job) => {
					const title = [job.jobTitle, job.companyName].map((s) => String(s).trim()).filter(Boolean).join(" · ") || "New job";
					const missing = missingFor(job);
					const error = (empty: boolean) => showErrors && empty;
					return (
						<EntryCard
							key={job.id}
							title={title}
							subtitle={dateRange(job.joiningDate, job.leavingDate, Boolean(job.currentEmployer))}
							expanded={expanded === job.id}
							onToggle={() => setExpanded(expanded === job.id ? null : job.id)}
							onDelete={() => removeWithUndo(`Deleted ${title}`, removeEmployment(job.id))}
							missing={missing}>
							<Box sx={formGrid}>
								<TextField
									label='Job title'
									required
									value={job.jobTitle}
									error={error(!String(job.jobTitle).trim())}
									onChange={(e) => update(job, { jobTitle: e.target.value })}
								/>
								<TextField
									label='Company'
									required
									value={job.companyName}
									error={error(!String(job.companyName).trim())}
									onChange={(e) => update(job, { companyName: e.target.value })}
								/>
								<MonthField
									label='Start'
									required
									value={job.joiningDate}
									error={error(!job.joiningDate)}
									onChange={(joiningDate) => update(job, { joiningDate })}
								/>
								<MonthField
									label='End'
									required={!job.currentEmployer}
									disabled={Boolean(job.currentEmployer)}
									value={job.currentEmployer ? "" : job.leavingDate}
									error={error(!job.currentEmployer && !job.leavingDate)}
									onChange={(leavingDate) => update(job, { leavingDate })}
								/>
								<FormControlLabel
									sx={fullRow}
									control={
										<Checkbox
											checked={Boolean(job.currentEmployer)}
											onChange={(e) =>
												update(job, { currentEmployer: e.target.checked, leavingDate: e.target.checked ? getTodaysDateISOFormat() : "" })
											}
										/>
									}
									label='I currently work here'
								/>
								<TextField select label='Employment type' value={job.employmenttype} onChange={(e) => update(job, { employmenttype: e.target.value })}>
									{EMPLOYMENT_TYPES.map((t) => (
										<MenuItem key={t.value} value={t.value}>
											{t.label}
										</MenuItem>
									))}
								</TextField>
								{job.currentEmployer ? (
									<TextField select label='Notice period' value={job.noticePeriod} onChange={(e) => update(job, { noticePeriod: e.target.value })}>
										<MenuItem value=''>Not stated</MenuItem>
										{NOTICE_PERIOD.map((option) => (
											<MenuItem key={option.value} value={option.value}>
												{option.label}
											</MenuItem>
										))}
									</TextField>
								) : (
									<Box />
								)}
								<TextField
									sx={fullRow}
									label='What you did'
									value={job.jobProfile}
									onChange={(e) => update(job, { jobProfile: e.target.value })}
									multiline
									minRows={4}
									placeholder={"Built the checkout flow in React and TypeScript\nCut page load time by 40% by code-splitting routes"}
									helperText='One achievement per line. Start with a verb and add numbers; wrap key words in **double asterisks** to make them bold.'
								/>
								<Box sx={fullRow}>
									<ChipsInput
										label='Skills used'
										value={job.skills.filter(Boolean)}
										onChange={(skills) => update(job, { skills })}
										placeholder='React, TypeScript…'
										helperText='Press Enter or comma after each skill.'
									/>
								</Box>
							</Box>
						</EntryCard>
					);
				})}
			</Stack>
			<Button startIcon={<AddIcon />} onClick={add} sx={{ mt: 2 }}>
				Add experience
			</Button>
		</Box>
	);
};
