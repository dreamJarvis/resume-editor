/** @format */

/**
 * The resume editor: one side panel, opened from any page ("Build", "Edit
 * resume", an ATS suggestion, after an upload…). Every change goes straight
 * into the draft, so the rest of the app updates as you type; "Save resume"
 * stores it on the server.
 */
import CloseIcon from "@mui/icons-material/Close";
import {
	Alert,
	Badge,
	Box,
	Button,
	Chip,
	Drawer,
	IconButton,
	Snackbar,
	Stack,
	Tab,
	Tabs,
	Typography,
} from "@mui/material";
import { AnyAction } from "@reduxjs/toolkit";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useDispatch, useStore } from "react-redux";
import { useSearchParams } from "react-router-dom";
import { useResumeSync } from "../../resume/ResumeSync";
import { useResumeData } from "../../resume/useResumeData";
import { replaceResume } from "../../services/resumeReducers";
import { IResumeData } from "../../services/types";
import { SaveResumeButton } from "../SaveResumeButton";
import { EducationSection } from "./EducationSection";
import { ExperienceSection } from "./ExperienceSection";
import { PersonalSection } from "./PersonalSection";
import { ProjectsSection } from "./ProjectsSection";
import { PublicationsSection } from "./PublicationsSection";
import { EditorSection, isEditorSection, missingDetails, SECTIONS } from "./sections";
import { SkillsSection } from "./SkillsSection";
import { EditorToolsContext } from "./tools";

interface OpenOptions {
	/** Shown at the top of the panel, e.g. what an upload filled in. */
	notice?: ReactNode;
}

interface ResumeEditorValue {
	isOpen: boolean;
	open(section?: EditorSection, options?: OpenOptions): void;
	close(): void;
}

const ResumeEditorContext = createContext<ResumeEditorValue | null>(null);

export function useResumeEditor(): ResumeEditorValue {
	const value = useContext(ResumeEditorContext);
	if (!value) throw new Error("useResumeEditor must be used inside ResumeEditorProvider");
	return value;
}

export const ResumeEditorProvider = ({ children }: { children: ReactNode }) => {
	const [isOpen, setIsOpen] = useState(false);
	const [section, setSection] = useState<EditorSection>("personal");
	const [notice, setNotice] = useState<ReactNode>(null);
	const [searchParams, setSearchParams] = useSearchParams();

	const open = useCallback((next?: EditorSection, options?: OpenOptions) => {
		if (next) setSection(next);
		setNotice(options?.notice ?? null);
		setIsOpen(true);
	}, []);
	const close = useCallback(() => setIsOpen(false), []);

	// Links like ?edit=experience open the panel on that section.
	useEffect(() => {
		const edit = searchParams.get("edit");
		if (!edit) return;
		if (isEditorSection(edit)) open(edit);
		const rest = new URLSearchParams(searchParams);
		rest.delete("edit");
		setSearchParams(rest, { replace: true });
	}, [searchParams, setSearchParams, open]);

	const value = useMemo(() => ({ isOpen, open, close }), [isOpen, open, close]);
	return (
		<ResumeEditorContext.Provider value={value}>
			{children}
			<EditorPanel
				open={isOpen}
				section={section}
				onSection={setSection}
				notice={notice}
				onDismissNotice={() => setNotice(null)}
				onClose={close}
			/>
		</ResumeEditorContext.Provider>
	);
};

const EditorPanel = ({
	open,
	section,
	onSection,
	notice,
	onDismissNotice,
	onClose,
}: {
	open: boolean;
	section: EditorSection;
	onSection(section: EditorSection): void;
	notice: ReactNode;
	onDismissNotice(): void;
	onClose(): void;
}) => {
	const dispatch = useDispatch();
	const store = useStore<IResumeData>();
	const resume = useResumeData();
	const { dirty, hasSavedResume } = useResumeSync();
	const [showErrors, setShowErrors] = useState(false);
	const [undo, setUndo] = useState<{ label: string; snapshot: IResumeData } | null>(null);

	const missing = useMemo(() => missingDetails(resume), [resume]);
	const index = SECTIONS.findIndex((s) => s.id === section);
	const next = SECTIONS[index + 1];
	const previous = SECTIONS[index - 1];

	const tools = useMemo(
		() => ({
			removeWithUndo(label: string, action: AnyAction) {
				const snapshot = store.getState();
				dispatch(action);
				setUndo({ label, snapshot });
			},
		}),
		[dispatch, store]
	);

	const go = (target: EditorSection) => {
		// Moving on from a section with gaps highlights them from then on.
		if (missing[section].length) setShowErrors(true);
		onSection(target);
	};

	const body = {
		personal: <PersonalSection showErrors={showErrors} />,
		experience: <ExperienceSection showErrors={showErrors} />,
		education: <EducationSection showErrors={showErrors} />,
		projects: <ProjectsSection showErrors={showErrors} />,
		skills: <SkillsSection />,
		publications: <PublicationsSection showErrors={showErrors} />,
	}[section];

	return (
		<Drawer
			anchor='right'
			open={open}
			onClose={onClose}
			PaperProps={{ sx: { width: { xs: "100%", sm: 600, md: 720 } }, role: "dialog", "aria-label": "Resume editor" }}>
			<EditorToolsContext.Provider value={tools}>
				<Box sx={{ display: "flex", flexDirection: "column", height: "100%" }} className='text-left'>
					<Box sx={{ px: 3, pt: 2.5, pb: 1, borderBottom: 1, borderColor: "divider" }}>
						<Stack direction='row' alignItems='center' spacing={1.5}>
							<Typography variant='h6' fontWeight={700} sx={{ flex: 1 }}>
								Your resume
							</Typography>
							<Chip size='small' variant='outlined' color={dirty ? "warning" : "default"} label={dirty ? "Unsaved changes" : hasSavedResume ? "Saved" : "Not saved yet"} />
							<IconButton aria-label='Close editor' onClick={onClose} edge='end'>
								<CloseIcon />
							</IconButton>
						</Stack>
						<Typography variant='caption' color='text.secondary'>
							Changes are kept as a draft on this device as you type. Save to update your resume; you can save as often as you
							like.
						</Typography>
						<Tabs value={section} onChange={(_e, value) => go(value)} variant='scrollable' allowScrollButtonsMobile sx={{ mt: 1 }}>
							{SECTIONS.map((s) => (
								<Tab
									key={s.id}
									value={s.id}
									label={
										<Badge color='warning' variant='dot' invisible={!missing[s.id].length} sx={{ pr: 1 }}>
											{s.label}
										</Badge>
									}
								/>
							))}
						</Tabs>
					</Box>

					<Box sx={{ flex: 1, overflowY: "auto", px: 3, py: 2.5 }}>
						{notice && (
							<Box sx={{ mb: 2.5 }}>
								{notice}
								<Button size='small' onClick={onDismissNotice} sx={{ mt: 0.5 }}>
									Dismiss
								</Button>
							</Box>
						)}
						{showErrors && missing[section].length > 0 && (
							<Alert severity='warning' sx={{ mb: 2 }}>
								Still needed: {missing[section].join("; ")}.
							</Alert>
						)}
						{body}
					</Box>

					<Stack direction='row' spacing={1.5} alignItems='center' sx={{ px: 3, py: 1.5, borderTop: 1, borderColor: "divider", bgcolor: "grey.50" }}>
						<Button disabled={!previous} onClick={() => previous && go(previous.id)}>
							Back
						</Button>
						<Box sx={{ flex: 1 }} />
						{next ? (
							<Button variant='outlined' onClick={() => go(next.id)}>
								Next: {next.label}
							</Button>
						) : (
							<Button variant='outlined' onClick={onClose}>
								Done
							</Button>
						)}
						<SaveResumeButton size='medium' />
					</Stack>
				</Box>
			</EditorToolsContext.Provider>

			<Snackbar
				open={Boolean(undo)}
				autoHideDuration={6000}
				onClose={() => setUndo(null)}
				message={undo?.label}
				action={
					<Button
						color='inherit'
						size='small'
						onClick={() => {
							if (undo) dispatch(replaceResume(undo.snapshot));
							setUndo(null);
						}}>
						Undo
					</Button>
				}
			/>
		</Drawer>
	);
};
