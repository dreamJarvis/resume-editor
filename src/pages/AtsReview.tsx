/** @format */

import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import RuleIcon from "@mui/icons-material/Rule";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import {
	Alert,
	Box,
	Button,
	Checkbox,
	Chip,
	Collapse,
	Container,
	LinearProgress,
	Paper,
	Stack,
	TextField,
	Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch } from "react-redux";
import { api, ApiError } from "../api/client";
import { AtsReport, Patch, ReviewResponse, Suggestion } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { aiCostLabel, AiNotice, outOfAi, providerName, useOwnLlm } from "../components/ai/ai";
import { aiReviewCache } from "../components/ai/reviewCache";
import { ScoreRing, scoreTone } from "../components/common/Meters";
import { useResumeEditor } from "../components/editor/ResumeEditor";
import { SECTIONS, sectionForCategory } from "../components/editor/sections";
import { useResumeSync } from "../resume/ResumeSync";
import { replaceResume } from "../services/resumeReducers";
import { IResumeData } from "../services/types";
import { useResumeData } from "../resume/useResumeData";

/**
 * The text a patch replaces; two selected patches must not replace the same text.
 * null for patches that only add (skills), which can all be applied together.
 */
export function patchTarget(patch: Patch): string | null {
	switch (patch.type) {
		case "setSummary":
			return "summary";
		case "setEmploymentDescription":
			return `employment:${patch.employmentId}`;
		case "setProjectDescription":
			return `project:${patch.projectId}`;
		case "addSkills":
			return null;
		case "setContactLink":
			return `contact:${patch.field}`;
	}
}

/**
 * Patches that are safe to pre-select: they only reuse facts already in the
 * resume. Replacing a summary the user wrote is always their explicit choice.
 */
export function defaultSelection(suggestions: Suggestion[]): Set<string> {
	const chosen = new Set<string>();
	const targets = new Set<string>();
	for (const s of suggestions) {
		if (!s.patch || s.requiresConfirmation) continue;
		if (s.patch.type === "setSummary" && s.before) continue;
		const target = patchTarget(s.patch);
		if (target !== null) {
			if (targets.has(target)) continue;
			targets.add(target);
		}
		chosen.add(s.id);
	}
	return chosen;
}

/**
 * For each fix, the other fixes that rewrite the same text. Each one replaces the whole
 * summary or description, so only one of them can be applied.
 */
export function rivalsOf(fixes: Suggestion[]): Map<string, Suggestion[]> {
	const byTarget = new Map<string, Suggestion[]>();
	for (const s of fixes) {
		const target = s.patch && patchTarget(s.patch);
		if (!target) continue;
		byTarget.set(target, [...(byTarget.get(target) ?? []), s]);
	}
	const rivals = new Map<string, Suggestion[]>();
	for (const group of Array.from(byTarget.values())) {
		if (group.length < 2) continue;
		for (const s of group) rivals.set(s.id, group.filter((other) => other.id !== s.id));
	}
	return rivals;
}

const severityColor = { high: "error", medium: "warning", low: "default" } as const;

const Breakdown = ({ report }: { report: AtsReport }) => (
	<Stack spacing={1.5}>
		{report.categories.map((category) => (
			<details key={category.id} className='group'>
				<summary className='cursor-pointer list-none'>
					<Box sx={{ display: "flex", justifyContent: "space-between" }}>
						<Typography variant='body2'>{category.label}</Typography>
						<Typography variant='body2' fontWeight={700}>
							{category.earned} / {category.max}
						</Typography>
					</Box>
					<LinearProgress
						variant='determinate'
						value={(category.earned / category.max) * 100}
						color={scoreTone((category.earned / category.max) * 100)}
						sx={{ height: 6, borderRadius: 3, mt: 0.5 }}
					/>
				</summary>
				<ul className='mt-2 ml-1 space-y-1'>
					{category.checks.map((check) => (
						<li key={check.id} className='text-sm flex gap-2'>
							<span aria-hidden>{check.passed ? "✅" : "⚠️"}</span>
							<span>
								{check.label}{" "}
								<span className='text-slate-500'>
									({check.earned}/{check.max}
									{check.detail ? ` · ${check.detail}` : ""})
								</span>
							</span>
						</li>
					))}
				</ul>
			</details>
		))}
	</Stack>
);

const PatchPreview = ({ suggestion }: { suggestion: Suggestion }) => {
	const patch = suggestion.patch!;
	if (patch.type === "addSkills") {
		return (
			<Stack direction='row' flexWrap='wrap' gap={1} sx={{ mt: 1 }}>
				{patch.skills.map((skill) => (
					<Chip key={skill} label={`+ ${skill}`} size='small' variant='outlined' color='success' />
				))}
			</Stack>
		);
	}
	if (patch.type === "setContactLink") {
		return (
			<Typography variant='body2' sx={{ mt: 1 }}>
				Adds <code>{patch.value}</code>
			</Typography>
		);
	}
	return (
		<Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: { xs: "1fr", md: suggestion.before ? "1fr 1fr" : "1fr" }, mt: 1.5 }}>
			{suggestion.before && (
				<Box sx={{ p: 1.5, bgcolor: "grey.100", borderRadius: 1 }}>
					<Typography variant='caption' color='text.secondary'>
						Now
					</Typography>
					<Typography variant='body2' className='whitespace-pre-line'>
						{suggestion.before}
					</Typography>
				</Box>
			)}
			<Box sx={{ p: 1.5, bgcolor: "rgba(46, 125, 50, 0.06)", border: 1, borderColor: "success.light", borderRadius: 1 }}>
				<Typography variant='caption' color='success.dark'>
					Suggested
				</Typography>
				<Typography variant='body2' className='whitespace-pre-line'>
					{patch.value}
				</Typography>
			</Box>
		</Box>
	);
};

const SuggestionCard = ({
	suggestion,
	selected,
	onToggle,
	onEdit,
	rivals = [],
}: {
	suggestion: Suggestion;
	selected: boolean;
	onToggle: () => void;
	/** For advice the user acts on: open the editor where it applies. */
	onEdit?: () => void;
	/** Other fixes that rewrite the same text; ticking this one unticks them. */
	rivals?: Suggestion[];
}) => {
	const [open, setOpen] = useState(false);
	const applicable = Boolean(suggestion.patch);
	return (
		<Paper variant='outlined' sx={{ p: 2, borderColor: selected ? "primary.main" : "divider" }}>
			<Stack direction='row' spacing={1.5} alignItems='flex-start'>
				{applicable ? (
					<Checkbox checked={selected} onChange={onToggle} inputProps={{ "aria-label": `Apply: ${suggestion.title}` }} sx={{ mt: -1 }} />
				) : (
					<Box sx={{ width: 42, flexShrink: 0 }} />
				)}
				<Box sx={{ flex: 1, minWidth: 0 }}>
					<Stack direction='row' flexWrap='wrap' gap={1} alignItems='center'>
						<Typography fontWeight={700}>{suggestion.title}</Typography>
						<Chip size='small' label={suggestion.severity} color={severityColor[suggestion.severity]} />
						<Chip
							size='small'
							variant='outlined'
							icon={suggestion.source === "ai" ? <AutoAwesomeIcon /> : <RuleIcon />}
							label={suggestion.source === "ai" ? "AI" : "Rules"}
						/>
						{suggestion.impact > 0 && (
							<Chip size='small' variant='outlined' color='success' label={`${applicable ? "+" : "up to +"}${suggestion.impact} pts`} />
						)}
						{!applicable && <Chip size='small' variant='outlined' label='Do it yourself' />}
					</Stack>
					<Typography variant='body2' color='text.secondary' sx={{ mt: 0.5 }}>
						{suggestion.detail}
					</Typography>
					{suggestion.requiresConfirmation && (
						<Alert severity='warning' sx={{ mt: 1, py: 0 }}>
							Only apply this if it is true for you.
						</Alert>
					)}
					{rivals.length > 0 && (
						<Typography variant='body2' color='text.secondary' sx={{ mt: 1, display: "flex", gap: 0.5, alignItems: "center" }}>
							<SwapHorizIcon fontSize='small' />
							<span>
								Rewrites the same text as {rivals.map((r) => `“${r.title}”`).join(" and ")}, so you can tick only one of
								them.
							</span>
						</Typography>
					)}
					{applicable && (
						<>
							<Button size='small' onClick={() => setOpen(!open)} sx={{ mt: 0.5, px: 0 }}>
								{open ? "Hide change" : "Show change"}
							</Button>
							<Collapse in={open} unmountOnExit>
								<PatchPreview suggestion={suggestion} />
							</Collapse>
						</>
					)}
					{onEdit && (
						<Button size='small' variant='outlined' startIcon={<EditOutlinedIcon />} onClick={onEdit} sx={{ mt: 1.5 }}>
							Edit {SECTIONS.find((sec) => sec.id === sectionForCategory(suggestion.category))?.label.toLowerCase()}
						</Button>
					)}
				</Box>
			</Stack>
		</Paper>
	);
};

export const AtsReview = () => {
	const dispatch = useDispatch();
	const resume = useResumeData();
	const { usage, setAiAllowance } = useAuth();
	const own = useOwnLlm();
	const editor = useResumeEditor();
	const { save, saving } = useResumeSync();
	const cached = aiReviewCache.get(resume);
	const [jobDescription, setJobDescription] = useState(cached?.jobDescription ?? "");
	const [review, setReview] = useState<ReviewResponse | null>(cached?.review ?? null);
	const [loading, setLoading] = useState<"ai" | "rules" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [applying, setApplying] = useState(false);
	const [outcome, setOutcome] = useState<{ severity: "success" | "warning" | "error"; text: string } | null>(null);

	const analyze = useCallback(
		async (target: IResumeData, quick: boolean) => {
			setLoading(quick ? "rules" : "ai");
			setError(null);
			try {
				const res = await api.analyze({ resume: target, jobDescription: jobDescription.trim() || undefined, quick });
				setReview(res);
				setSelected(defaultSelection(res.suggestions));
				if (!quick) setAiAllowance(res.aiAllowance);
				if (res.ai.used) aiReviewCache.set(target, jobDescription, res);
			} catch (err) {
				setError(err instanceof ApiError ? err.message : "The review failed.");
			} finally {
				setLoading(null);
			}
		},
		[jobDescription, setAiAllowance]
	);

	// Opening the page shows the free rule-based review (or the last AI review of this
	// same resume); AI runs only when asked, because it uses the daily allowance.
	useEffect(() => {
		if (cached) setSelected(defaultSelection(cached.review.suggestions));
		else analyze(resume, true);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const suggestions = useMemo(() => review?.suggestions ?? [], [review]);
	const chosen = suggestions.filter((s) => selected.has(s.id) && s.patch);
	const estimated = Math.round(chosen.reduce((sum, s) => sum + s.impact, 0));
	const advice = useMemo(() => suggestions.filter((s) => !s.patch), [suggestions]);
	const fixes = useMemo(() => suggestions.filter((s) => s.patch), [suggestions]);
	const rivals = useMemo(() => rivalsOf(fixes), [fixes]);

	const toggle = (suggestion: Suggestion) => {
		const next = new Set(selected);
		if (next.has(suggestion.id)) {
			next.delete(suggestion.id);
		} else {
			// Fixes that rewrite the same text replace each other: ticking one unticks the others.
			for (const rival of rivals.get(suggestion.id) ?? []) next.delete(rival.id);
			next.add(suggestion.id);
		}
		setSelected(next);
	};

	const apply = async (andSave: boolean) => {
		if (!chosen.length) return;
		setApplying(true);
		setOutcome(null);
		try {
			const applied = await api.apply({
				resume,
				patches: chosen.map((s) => s.patch!),
				jobDescription: jobDescription.trim() || undefined,
			});
			dispatch(replaceResume(applied.resume));
			const scoreText = `ATS score ${applied.previousScore} → ${applied.report.score}.`;
			const changes = `${chosen.length} change${chosen.length === 1 ? "" : "s"}`;
			if (andSave) {
				try {
					await save(applied.resume);
					setOutcome({ severity: "success", text: `Applied ${changes} and saved your resume. ${scoreText}` });
				} catch (err) {
					setOutcome({
						severity: "warning",
						text: `Applied ${changes} to your draft, but it was not saved: ${
							err instanceof ApiError ? err.message : "save failed"
						} ${scoreText}`,
					});
				}
			} else {
				setOutcome({ severity: "success", text: `Applied ${changes} to your draft (not saved yet). ${scoreText}` });
			}
			await analyze(applied.resume, true);
		} catch (err) {
			setOutcome({ severity: "error", text: err instanceof ApiError ? err.message : "Could not apply the changes." });
		} finally {
			setApplying(false);
		}
	};

	return (
		<Container maxWidth='lg' className='py-8 text-left'>
			<Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ sm: "flex-start" }} sx={{ mb: 3 }}>
				<Box sx={{ flex: 1 }}>
					<Typography variant='h4' component='h1' fontWeight={700}>
						ATS review
					</Typography>
					<Typography color='text.secondary'>
						Pick the fixes you want; they are applied to your resume together. For the rest, edit your resume directly.
					</Typography>
				</Box>
				<Button variant='outlined' startIcon={<EditOutlinedIcon />} onClick={() => editor.open()}>
					Edit resume
				</Button>
			</Stack>

			<Paper variant='outlined' sx={{ p: 2, mb: 3 }}>
				<TextField
					label='Job description (optional)'
					placeholder='Paste a job posting to check your resume against its keywords'
					value={jobDescription}
					onChange={(e) => setJobDescription(e.target.value)}
					multiline
					minRows={2}
					maxRows={8}
					fullWidth
				/>
				<Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }} sx={{ mt: 1.5 }}>
					<Button
						variant='contained'
						startIcon={<AutoAwesomeIcon />}
						onClick={() => analyze(resume, false)}
						disabled={loading !== null || outOfAi(usage?.ai, own)}>
						{loading === "ai" ? "Reviewing…" : "Get AI suggestions"}
					</Button>
					<Button variant='outlined' startIcon={<RuleIcon />} onClick={() => analyze(resume, true)} disabled={loading !== null}>
						Check with rules
					</Button>
					<Typography variant='body2' color='text.secondary'>
						{aiCostLabel(usage?.ai, own)}
					</Typography>
				</Stack>
			</Paper>

			{loading && (
				<Box sx={{ mb: 3 }}>
					<LinearProgress />
					{loading === "ai" && (
						<Typography variant='body2' color='text.secondary' sx={{ mt: 1 }}>
							Reviewing your resume with AI… this can take a minute.
						</Typography>
					)}
				</Box>
			)}
			{error && (
				<Alert severity='error' sx={{ mb: 3 }}>
					{error}
				</Alert>
			)}
			{outcome && (
				<Alert severity={outcome.severity} sx={{ mb: 3 }} onClose={() => setOutcome(null)}>
					{outcome.text}
				</Alert>
			)}

			{review && (
				<Box sx={{ display: "grid", gap: 3, gridTemplateColumns: { xs: "1fr", md: "320px 1fr" }, alignItems: "start" }}>
					<Paper elevation={1} sx={{ p: 3, position: { md: "sticky" }, top: { md: 80 } }}>
						<Stack alignItems='center' spacing={1} sx={{ mb: 3 }}>
							<ScoreRing score={review.report.score} size={128} />
							<Typography variant='h6'>{review.report.grade}</Typography>
						</Stack>
						<Breakdown report={review.report} />
						<Typography variant='subtitle2' sx={{ mt: 3 }}>
							Keywords {review.report.keywords.source === "job-description" ? "from the job description" : `for ${review.report.keywords.target}`}
						</Typography>
						<Stack direction='row' flexWrap='wrap' gap={0.75} sx={{ mt: 1 }}>
							{review.report.keywords.matched.map((k) => (
								<Chip key={k} label={k} size='small' color='success' variant='outlined' />
							))}
							{review.report.keywords.missing.map((k) => (
								<Chip key={k} label={k} size='small' variant='outlined' sx={{ textDecoration: "line-through", opacity: 0.7 }} />
							))}
						</Stack>
					</Paper>

					<Box>
						{review.ai.used ? (
							<Alert icon={<AutoAwesomeIcon />} severity='info' sx={{ mb: 2 }}>
								<strong>
									AI review ({review.ai.model}
									{review.ai.via === "own-key" && own ? `, your ${providerName(own)} key` : ""}).
								</strong>{" "}
								{review.ai.overall}
							</Alert>
						) : review.ai.limited || review.ai.error ? (
							<AiNotice ai={review.ai} allowance={review.aiAllowance ?? usage?.ai} fallback='these are rule-based suggestions' />
						) : (
							<Alert severity='info' sx={{ mb: 2 }}>
								Rule-based suggestions. Choose “Get AI suggestions” for rewrites and pointers from the AI model.
							</Alert>
						)}

						<Typography variant='h6' sx={{ mb: 1 }}>
							Fixes we can apply ({fixes.length})
						</Typography>
						<Stack spacing={1.5}>
							{fixes.map((s) => (
								<SuggestionCard
									key={s.id}
									suggestion={s}
									selected={selected.has(s.id)}
									onToggle={() => toggle(s)}
									rivals={rivals.get(s.id)}
								/>
							))}
							{!fixes.length && <Typography color='text.secondary'>Nothing to apply automatically.</Typography>}
						</Stack>

						<Typography variant='h6' sx={{ mt: 4, mb: 1 }}>
							Things only you can add ({advice.length})
						</Typography>
						<Stack spacing={1.5}>
							{advice.map((s) => (
								<SuggestionCard
									key={s.id}
									suggestion={s}
									selected={false}
									onToggle={() => undefined}
									onEdit={() => editor.open(sectionForCategory(s.category))}
								/>
							))}
						</Stack>
					</Box>
				</Box>
			)}

			{review && (
				<Paper
					elevation={6}
					sx={{
						position: "sticky",
						bottom: 16,
						mt: 4,
						p: 2,
						display: "flex",
						flexWrap: "wrap",
						gap: 2,
						alignItems: "center",
						justifyContent: "space-between",
					}}>
					<Typography>
						<strong>{chosen.length}</strong> selected
						{estimated > 0 && <> · about <strong>+{estimated}</strong> points</>}
					</Typography>
					<Stack direction='row' spacing={1.5}>
						<Button variant='outlined' disabled={!chosen.length || applying} onClick={() => apply(false)}>
							Apply to draft
						</Button>
						<Button variant='contained' disabled={!chosen.length || applying || saving} onClick={() => apply(true)}>
							{applying ? "Applying…" : "Apply and save"}
						</Button>
					</Stack>
				</Paper>
			)}
		</Container>
	);
};
