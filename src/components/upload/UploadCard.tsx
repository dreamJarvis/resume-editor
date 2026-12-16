/** @format */

import UploadFileIcon from "@mui/icons-material/UploadFile";
import { Alert, AlertTitle, Box, Button, LinearProgress, Paper, Typography } from "@mui/material";
import { DragEvent, useRef, useState } from "react";
import { useDispatch } from "react-redux";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../../api/client";
import { UploadResponse } from "../../api/types";
import { useAuth } from "../../auth/AuthContext";
import { useResumeData } from "../../resume/useResumeData";
import { replaceResume } from "../../services/resumeReducers";
import { aiCostLabel, AiNotice, useOwnLlm } from "../ai/ai";
import { useResumeEditor } from "../editor/ResumeEditor";

const ACCEPT = ".pdf,.docx,.txt";
const MAX_BYTES = 5 * 1024 * 1024;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What an upload filled in; shown at the top of the editor. */
const UploadSummary = ({ result, fileName }: { result: UploadResponse; fileName: string }) => {
	const navigate = useNavigate();
	const editor = useResumeEditor();
	const r = result.resume;
	const found = [
		plural(r.employmentInfo.length, "job"),
		plural(r.projects.length, "project"),
		plural(r.education.length, "education entry", "education entries"),
		plural(r.skills.length, "skill"),
		...(r.publications?.length ? [plural(r.publications.length, "publication")] : []),
	];
	return (
		<>
			<Alert
				severity={result.parser === "ai" ? "success" : "info"}
				action={
					<Button
						color='inherit'
						size='small'
						onClick={() => {
							editor.close();
							navigate("/resume-editor/review");
						}}>
						ATS suggestions
					</Button>
				}>
				<AlertTitle>Filled in from {fileName}</AlertTitle>
				{result.parser === "ai" ? "Read by AI" : "Read with rules"}: {found.slice(0, -1).join(", ")} and {found[found.length - 1]}. ATS score{" "}
				{result.report.score}. Check each section, then save.
			</Alert>
			{result.parser === "rules" && (
				<Box sx={{ mt: 1.5 }}>
					<AiNotice
						ai={result.ai ?? { used: false, error: result.aiError }}
						allowance={result.aiAllowance}
						fallback='it was read with rules, so some details may be missing'
					/>
				</Box>
			)}
		</>
	);
};

/** Drop or choose a CV: it is read, replaces the draft and opens in the editor. */
export const UploadCard = () => {
	const dispatch = useDispatch();
	const editor = useResumeEditor();
	const { usage, setAiAllowance } = useAuth();
	const own = useOwnLlm();
	const current = useResumeData();
	const input = useRef<HTMLInputElement>(null);
	const [dragging, setDragging] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const draftHasContent =
		current.employmentInfo.length > 0 || current.projects.length > 0 || current.education.length > 0 || current.skills.length > 0;
	const cost = aiCostLabel(usage?.ai, own);

	const read = async (file: File | undefined) => {
		if (!file || busy) return;
		setError(null);
		if (!/\.(pdf|docx|txt)$/i.test(file.name)) return setError("Upload a PDF, DOCX or TXT file.");
		if (file.size > MAX_BYTES) return setError("That file is larger than 5 MB.");
		setBusy(file.name);
		try {
			const res = await api.uploadResume(file);
			setAiAllowance(res.aiAllowance);
			dispatch(replaceResume(res.resume));
			editor.open("personal", { notice: <UploadSummary result={res} fileName={file.name} /> });
		} catch (err) {
			setError(err instanceof ApiError ? err.message : "Upload failed.");
		} finally {
			setBusy(null);
		}
	};

	const onDrop = (e: DragEvent) => {
		e.preventDefault();
		setDragging(false);
		read(e.dataTransfer.files[0]);
	};

	return (
		<Paper
			variant='outlined'
			onDragOver={(e) => {
				e.preventDefault();
				setDragging(true);
			}}
			onDragLeave={() => setDragging(false)}
			onDrop={onDrop}
			sx={{
				p: { xs: 3, md: 4 },
				height: "100%",
				display: "flex",
				flexDirection: "column",
				alignItems: "center",
				justifyContent: "center",
				textAlign: "center",
				borderStyle: "dashed",
				borderWidth: 2,
				borderColor: dragging ? "primary.main" : "divider",
				bgcolor: dragging ? "action.hover" : "background.paper",
				transition: "border-color 150ms, background-color 150ms",
			}}>
			<UploadFileIcon color='primary' sx={{ fontSize: 44 }} />
			<Typography variant='h6' fontWeight={700} sx={{ mt: 1 }}>
				Upload your resume
			</Typography>
			<Typography color='text.secondary' sx={{ mt: 0.5, maxWidth: 380 }}>
				Drop a PDF, DOCX or TXT file (up to 5 MB). We read it and fill in the editor for you to check.
			</Typography>

			{busy ? (
				<Box sx={{ width: "100%", maxWidth: 360, mt: 3 }}>
					<LinearProgress />
					<Typography variant='body2' color='text.secondary' sx={{ mt: 1 }}>
						Reading {busy}… with AI this can take a minute.
					</Typography>
				</Box>
			) : (
				<Button variant='contained' size='large' startIcon={<UploadFileIcon />} onClick={() => input.current?.click()} sx={{ mt: 3 }}>
					Choose a file
				</Button>
			)}
			<input
				ref={input}
				type='file'
				accept={ACCEPT}
				hidden
				aria-label='Resume file'
				onChange={(e) => {
					read(e.target.files?.[0]);
					e.target.value = "";
				}}
			/>

			{cost && (
				<Typography variant='caption' color='text.secondary' sx={{ mt: 1.5 }}>
					Reading with AI: {cost}
				</Typography>
			)}
			{draftHasContent && !busy && (
				<Typography variant='caption' color='text.secondary' sx={{ mt: 0.5 }}>
					This replaces your current draft. Your saved resume changes only when you save.
				</Typography>
			)}
			{error && (
				<Alert severity='error' sx={{ mt: 2, width: "100%", textAlign: "left" }}>
					{error}
				</Alert>
			)}
		</Paper>
	);
};
