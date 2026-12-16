/** @format */

import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import EditNoteIcon from "@mui/icons-material/EditNote";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { Box, Button, Chip, Container, LinearProgress, Paper, Stack, Typography } from "@mui/material";
import { ReactNode, useEffect, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { api } from "../api/client";
import { Health, ReviewResponse } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { AI_SETTINGS_PATH, aiUsesLabel, providerName, resetTime, useOwnLlm } from "../components/ai/ai";
import { ScoreRing } from "../components/common/Meters";
import { useResumeEditor } from "../components/editor/ResumeEditor";
import { EditorSection, missingDetails, SECTIONS } from "../components/editor/sections";
import { UploadCard } from "../components/upload/UploadCard";
import { useResumeSync } from "../resume/ResumeSync";
import { useResumeData } from "../resume/useResumeData";

const Card = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => (
	<Paper variant='outlined' sx={{ p: 2.5, height: "100%", display: "flex", flexDirection: "column" }}>
		<Typography variant='overline' color='text.secondary'>
			{title}
		</Typography>
		<Box sx={{ flex: 1 }}>{children}</Box>
		{action && <Box sx={{ mt: 1.5 }}>{action}</Box>}
	</Paper>
);

const LinkButton = ({ to, children }: { to: string; children: ReactNode }) => (
	<Button component={RouterLink} to={to} size='small' endIcon={<ArrowForwardIcon />} sx={{ px: 0 }}>
		{children}
	</Button>
);

export const Dashboard = () => {
	const { user, usage } = useAuth();
	const { hasSavedResume, dirty, lastSavedAt } = useResumeSync();
	const editor = useResumeEditor();
	const resume = useResumeData();
	const own = useOwnLlm();
	const [review, setReview] = useState<ReviewResponse | null>(null);
	const [health, setHealth] = useState<Health | null>(null);

	useEffect(() => {
		api.health().then(setHealth).catch(() => setHealth(null));
	}, []);

	// Rule-based score of the current draft; cheap, so it follows every edit.
	useEffect(() => {
		const timer = setTimeout(() => {
			api.analyze({ resume, quick: true }).then(setReview).catch(() => setReview(null));
		}, 400);
		return () => clearTimeout(timer);
	}, [resume]);

	const counts: Record<EditorSection, number> = {
		personal: 0,
		experience: resume.employmentInfo.length,
		education: resume.education.length,
		projects: resume.projects.length,
		skills: resume.skills.length,
		publications: resume.publications.length,
	};
	const hasContent = Object.values(counts).some((n) => n > 0) || Boolean(resume.personalDetails.about.trim());
	const missing = missingDetails(resume);
	const gaps = SECTIONS.reduce((sum, s) => sum + missing[s.id].length, 0);
	const firstGap = SECTIONS.find((s) => missing[s.id].length)?.id ?? "personal";

	return (
		<Container maxWidth='lg' className='py-8 text-left'>
			<Typography variant='h4' component='h1' fontWeight={700}>
				{hasContent ? `Hi ${user?.firstName}` : `Welcome, ${user?.firstName}`}
			</Typography>
			<Typography color='text.secondary' sx={{ mb: 3 }}>
				{hasContent
					? "Keep your resume up to date, raise its ATS score, then find jobs that fit."
					: "How would you like to start? Upload the resume you have, or build one step by step."}
			</Typography>

			<Box sx={{ display: "grid", gap: 3, gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" } }}>
				<UploadCard />

				<Paper
					variant='outlined'
					sx={{
						p: { xs: 3, md: 4 },
						height: "100%",
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						textAlign: "center",
						justifyContent: "center",
					}}>
					<EditNoteIcon color='primary' sx={{ fontSize: 44 }} />
					<Typography variant='h6' fontWeight={700} sx={{ mt: 1 }}>
						{hasContent ? "Edit your resume" : "Build your resume"}
					</Typography>
					<Typography color='text.secondary' sx={{ mt: 0.5, maxWidth: 400 }}>
						Fill in each section in a side panel: personal details, experience, education, projects, skills and publications. Your draft is kept
						as you type.
					</Typography>
					{hasContent && (
						<Stack direction='row' flexWrap='wrap' justifyContent='center' gap={1} sx={{ mt: 2 }}>
							{SECTIONS.map((s) => {
								const gap = missing[s.id].length > 0;
								const done = !gap && (s.id === "personal" || counts[s.id] > 0);
								return (
									<Chip
										key={s.id}
										label={s.id === "personal" ? s.label : `${s.label} · ${counts[s.id]}`}
										icon={gap ? <WarningAmberIcon /> : done ? <CheckCircleIcon /> : undefined}
										color={gap ? "warning" : done ? "success" : "default"}
										variant='outlined'
										onClick={() => editor.open(s.id)}
									/>
								);
							})}
						</Stack>
					)}
					<Button
						variant='contained'
						size='large'
						startIcon={<EditNoteIcon />}
						onClick={() => editor.open(hasContent ? firstGap : "personal")}
						sx={{ mt: 3 }}>
						{hasContent ? "Continue editing" : "Start building"}
					</Button>
					{hasContent && gaps > 0 && (
						<Typography variant='caption' color='warning.dark' sx={{ mt: 1 }}>
							{gaps} required {gaps === 1 ? "detail is" : "details are"} still missing.
						</Typography>
					)}
				</Paper>
			</Box>

			{hasContent && (
				<>
					<Typography variant='h6' fontWeight={700} sx={{ mt: 5, mb: 2 }}>
						Your resume at a glance
					</Typography>
					<Box sx={{ display: "grid", gap: 2.5, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", lg: "repeat(4, 1fr)" } }}>
						<Card title='ATS score (draft)' action={<LinkButton to='/resume-editor/review'>Improve score</LinkButton>}>
							{review ? (
								<Stack direction='row' spacing={2} alignItems='center' sx={{ mt: 1 }}>
									<ScoreRing score={review.report.score} size={72} />
									<Box>
										<Typography fontWeight={700}>{review.report.grade}</Typography>
										<Typography variant='body2' color='text.secondary'>
											{review.suggestions.filter((s) => s.severity === "high").length} high-priority fixes
										</Typography>
									</Box>
								</Stack>
							) : (
								<LinearProgress sx={{ mt: 3 }} />
							)}
						</Card>

						<Card title='Jobs' action={<LinkButton to='/resume-editor/jobs'>Find jobs</LinkButton>}>
							<Typography variant='body2' sx={{ mt: 1 }}>
								Openings matched to your resume, with your chance of being shortlisted, from Naukri, LinkedIn, Indeed, foundit and
								more.
							</Typography>
						</Card>

						<Card title='Saved resume' action={<LinkButton to='/resume-editor/convert_pdf'>Preview & download PDF</LinkButton>}>
							<Typography fontWeight={700} sx={{ mt: 1 }}>
								{!hasSavedResume ? "Not saved yet" : dirty ? "Unsaved changes" : "Saved"}
							</Typography>
							{lastSavedAt && (
								<Typography variant='body2' color='text.secondary'>
									Last saved {new Date(lastSavedAt).toLocaleString()}
								</Typography>
							)}
							<Typography variant='body2' sx={{ mt: 1 }}>
								Save as often as you like: each save replaces the last one.
							</Typography>
						</Card>

						<Card title='AI' action={<LinkButton to={AI_SETTINGS_PATH}>{own ? "AI settings" : "Use your own model"}</LinkButton>}>
							<Typography fontWeight={700} sx={{ mt: 1 }}>
								{own ? (own.local ? providerName(own) : `Your ${providerName(own)} key`) : health?.llm.available ? "On" : "Rule-based only"}
							</Typography>
							<Typography variant='body2' color='text.secondary'>
								{own
									? own.local
										? `${own.model} · no daily limit`
										: own.model
									: health?.llm.available
									? `${health.llm.provider} · ${health.llm.model}`
									: health?.llm.provider === "none"
									? "This server has no AI model. Add your own to use AI."
									: health?.llm.reason ?? "Checking the model…"}
							</Typography>
							{usage?.ai && !own && health?.llm.provider !== "none" && (
								<Typography variant='body2' sx={{ mt: 1 }}>
									{aiUsesLabel(usage.ai, own)}
									{usage.ai.limit !== null && ` · resets ${resetTime(usage.ai)}`}
								</Typography>
							)}
						</Card>
					</Box>
				</>
			)}
		</Container>
	);
};
