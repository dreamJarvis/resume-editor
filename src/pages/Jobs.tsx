/** @format */

import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import {
	Alert,
	Box,
	Button,
	Chip,
	Container,
	FormControlLabel,
	LinearProgress,
	Link,
	Paper,
	Stack,
	Switch,
	TextField,
	Tooltip,
	Typography,
} from "@mui/material";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { JobListing, Recommendations, RoleSearch } from "../api/types";
import { ProbabilityBar } from "../components/common/Meters";
import { useAuth } from "../auth/AuthContext";
import { AiNotice } from "../components/ai/ai";
import { useResumeData } from "../resume/useResumeData";

/** External links always open the job site in a new tab, without giving it access to this page. */
const external = { target: "_blank", rel: "noopener noreferrer" } as const;

function postedLabel(date?: string): string | null {
	if (!date) return null;
	const parsed = new Date(date);
	if (Number.isNaN(parsed.getTime())) return null;
	const days = Math.floor((Date.now() - parsed.getTime()) / 86_400_000);
	return days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
}

/** The job APIs' own sites: listings credit their source with a visible link (Himalayas' terms ask for it). */
const SOURCE_SITES: Record<string, string> = {
	JSearch: "https://www.openwebninja.com/api/jsearch",
	Himalayas: "https://himalayas.app",
	Remotive: "https://remotive.com",
	Jooble: "https://jooble.org",
	Adzuna: "https://www.adzuna.in",
};

const SourceLink = ({ name }: { name: string }) =>
	SOURCE_SITES[name] ? (
		<Link href={SOURCE_SITES[name]} target='_blank' rel='noopener noreferrer'>
			{name}
		</Link>
	) : (
		<>{name}</>
	);

const ListingCard = ({ job }: { job: JobListing }) => {
	const posted = postedLabel(job.postedAt);
	const via = job.publisher ? `${job.publisher} via ${job.source}` : job.source;
	return (
		<Paper variant='outlined' sx={{ p: 2.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
			<Box>
				<Typography fontWeight={700}>{job.title}</Typography>
				<Typography variant='body2' color='text.secondary'>
					{[job.company, job.location].filter(Boolean).join(" · ")}
				</Typography>
				<Stack direction='row' flexWrap='wrap' gap={0.75} sx={{ mt: 1 }}>
					{job.remote && <Chip size='small' label='Remote' />}
					{job.salary && <Chip size='small' variant='outlined' label={job.salary} />}
					{posted && <Chip size='small' variant='outlined' label={posted} />}
					{SOURCE_SITES[job.source] ? (
						<Chip
							size='small'
							variant='outlined'
							label={via}
							component='a'
							href={SOURCE_SITES[job.source]}
							target='_blank'
							rel='noopener noreferrer'
							clickable
						/>
					) : (
						<Chip size='small' variant='outlined' label={via} />
					)}
				</Stack>
			</Box>
			<ProbabilityBar probability={job.match.probability} label={job.match.label} />
			{(job.match.matchedSkills.length > 0 || job.match.missingSkills.length > 0) && (
				<Stack direction='row' flexWrap='wrap' gap={0.5}>
					{job.match.matchedSkills.map((s) => (
						<Chip key={s} size='small' color='success' variant='outlined' label={s} />
					))}
					{job.match.missingSkills.map((s) => (
						<Tooltip key={s} title='Asked for in the posting, not found in your resume'>
							<Chip size='small' variant='outlined' label={s} sx={{ opacity: 0.65 }} />
						</Tooltip>
					))}
				</Stack>
			)}
			{job.match.reasons.length > 0 && (
				<ul className='text-sm text-slate-600 list-disc ml-5'>
					{job.match.reasons.map((r) => (
						<li key={r}>{r}</li>
					))}
				</ul>
			)}
			<Box sx={{ mt: "auto" }}>
				<Button variant='contained' size='small' endIcon={<OpenInNewIcon />} href={job.url} {...external}>
					View and apply
				</Button>
			</Box>
		</Paper>
	);
};

const RoleSearchCard = ({ search }: { search: RoleSearch }) => (
	<Paper variant='outlined' sx={{ p: 2.5 }}>
		<Typography fontWeight={700}>{search.role}</Typography>
		<Box sx={{ my: 1.5 }}>
			<ProbabilityBar probability={search.probability} label={search.label} caption={`Estimated chance for ${search.role} roles`} />
		</Box>
		<Stack direction='row' flexWrap='wrap' gap={1}>
			{search.sites.map((site) => (
				<Button key={site.siteId} size='small' variant='outlined' endIcon={<OpenInNewIcon />} href={site.url} {...external}>
					{site.site}
				</Button>
			))}
		</Stack>
	</Paper>
);

export const Jobs = () => {
	const resume = useResumeData();
	const { setAiAllowance } = useAuth();
	const [location, setLocation] = useState(resume.personalDetails.address.city);
	const [remote, setRemote] = useState(false);
	const [result, setResult] = useState<Recommendations | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const search = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const res = await api.recommendations({ resume, location: location.trim() || undefined, remote });
			setResult(res);
			setAiAllowance(res.aiAllowance);
		} catch (err) {
			setError(err instanceof ApiError ? err.message : "Could not load jobs.");
		} finally {
			setLoading(false);
		}
	}, [resume, location, remote, setAiAllowance]);

	useEffect(() => {
		search();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const submit = (e: FormEvent) => {
		e.preventDefault();
		search();
	};

	const profile = result?.profile;
	const failedSources = result?.sources.filter((s) => !s.ok) ?? [];
	// Only remote-job boards are set up on the server: none that carries LinkedIn, Indeed or Naukri listings.
	const remoteOnly = Boolean(result?.sources.length) && !result?.sources.some((s) => ["JSearch", "Jooble", "Adzuna"].includes(s.name));

	return (
		<Container maxWidth='lg' className='py-8 text-left'>
			<Typography variant='h4' component='h1' fontWeight={700}>
				Jobs for you
			</Typography>
			<Typography color='text.secondary' sx={{ mb: 3 }}>
				Matched to your current resume. Every link opens the job site in a new tab.
			</Typography>

			<Paper variant='outlined' component='form' onSubmit={submit} sx={{ p: 2, mb: 3 }}>
				<Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ sm: "center" }}>
					<TextField label='City' size='small' value={location} onChange={(e) => setLocation(e.target.value)} />
					<FormControlLabel control={<Switch checked={remote} onChange={(e) => setRemote(e.target.checked)} />} label='Remote only' />
					<Button type='submit' variant='contained' disabled={loading}>
						{loading ? "Searching…" : "Find jobs"}
					</Button>
				</Stack>
			</Paper>

			{loading && <LinearProgress sx={{ mb: 3 }} />}
			{error && (
				<Alert severity='error' sx={{ mb: 3 }}>
					{error}
				</Alert>
			)}

			{profile && <AiNotice ai={result?.ai} allowance={result?.aiAllowance} fallback='your profile was summarised with rules' />}
			{profile && (
				<Paper elevation={1} sx={{ p: 3, mb: 4 }}>
					<Stack direction='row' spacing={1} alignItems='center'>
						<Typography variant='overline' color='text.secondary'>
							Your profile
						</Typography>
						{profile.source === "ai" && <Chip size='small' icon={<AutoAwesomeIcon />} label='AI summary' variant='outlined' />}
					</Stack>
					<Typography variant='h6'>{profile.headline}</Typography>
					<Typography variant='body2' sx={{ mt: 0.5 }}>
						{profile.summary}
					</Typography>
					<Stack direction='row' flexWrap='wrap' gap={0.75} sx={{ mt: 1.5 }}>
						<Chip size='small' label={`${profile.yearsOfExperience} yrs`} />
						<Chip size='small' label={`${profile.seniority} level`} />
						{profile.topSkills.map((s) => (
							<Chip key={s} size='small' variant='outlined' label={s} />
						))}
					</Stack>
					<Typography variant='caption' color='text.secondary' display='block' sx={{ mt: 1.5 }}>
						Resume ATS score {result?.atsScore}. A higher score raises every estimate below.
					</Typography>
				</Paper>
			)}

			{result && (
				<>
					<Typography variant='h6' sx={{ mb: 1.5 }}>
						Search the job boards
					</Typography>
					<Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, mb: 5 }}>
						{result.searches.map((s) => (
							<RoleSearchCard key={s.role} search={s} />
						))}
					</Box>

					<Typography variant='h6' sx={{ mb: 1.5 }}>
						Live openings ({result.listings.length})
					</Typography>
					{remoteOnly && (
						<Alert severity='info' sx={{ mb: 2 }}>
							These are remote jobs from {result.sources.map((src) => src.name).join(" and ")}. LinkedIn, Indeed and Naukri
							don't share their listings with other apps, so use the job-board buttons above to see their openings for each
							role.
						</Alert>
					)}
					{failedSources.length > 0 && (
						<Alert severity='warning' sx={{ mb: 2 }}>
							Some job sources did not respond: {failedSources.map((s) => `${s.name} (${s.error})`).join(", ")}.
						</Alert>
					)}
					{result.listings.length ? (
						<Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" } }}>
							{result.listings.map((job) => (
								<ListingCard key={job.id} job={job} />
							))}
						</Box>
					) : (
						<Alert severity='info'>
							No live openings matched.{" "}
							{result.sources.length
								? "Try another city, or turn off “Remote only”."
								: "No job APIs are configured on the server; the job-board searches above still work."}
						</Alert>
					)}

					<Typography variant='caption' color='text.secondary' display='block' sx={{ mt: 4 }}>
						Chances are estimates from how well your skills, job titles, seniority, location and resume quality match each
						posting. They are not a prediction from the employer and not a guarantee.
						{result.sources.length > 0 && (
							<>
								{" "}Live openings from{" "}
								{result.sources.map((s, i) => (
									<span key={s.name}>
										{i > 0 && ", "}
										<SourceLink name={s.name} />
									</span>
								))}
								.
							</>
						)}
					</Typography>
				</>
			)}
		</Container>
	);
};
