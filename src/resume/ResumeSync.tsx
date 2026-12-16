/** @format */

/**
 * Keeps the Redux resume (the draft) in step with the saved resume on the server.
 *
 * Edits change the draft, which is kept in localStorage so a reload does not
 * lose work. Saving replaces the resume stored on the server; it is unlimited.
 */
import { Alert } from "@mui/material";
import {
	createContext,
	ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useDispatch } from "react-redux";
import { api } from "../api/client";
import { SaveResumeResponse, User } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { FullPageSpinner } from "../auth/RequireAuth";
import { tempPersoanlDetails } from "../services/constants";
import { replaceResume, resetResume } from "../services/resumeReducers";
import { IResumeData } from "../services/types";
import { useResumeData } from "./useResumeData";

/** JSON with sorted keys, so two resumes compare equal regardless of key order. */
export function stableStringify(value: unknown): string {
	return JSON.stringify(value, (_key, val) =>
		val && typeof val === "object" && !Array.isArray(val)
			? Object.keys(val)
					.sort()
					.reduce<Record<string, unknown>>((acc, k) => {
						acc[k] = val[k];
						return acc;
					}, {})
			: val
	);
}

export function resumeFromAccount(user: User): IResumeData {
	return {
		personalDetails: {
			...tempPersoanlDetails,
			firstName: user.firstName,
			lastName: user.lastName,
			email: user.email,
			additionalInfo: {
				linkedIn: user.linkedinUrl,
				github: user.githubUrl,
				portfolio: "",
			},
		},
		education: [],
		employmentInfo: [],
		projects: [],
		skills: [],
		publications: [],
	};
}

interface ResumeSyncValue {
	dirty: boolean;
	saving: boolean;
	hasSavedResume: boolean;
	lastSavedAt: string | null;
	/** Save the draft (or the given resume), replacing the saved one. Throws ApiError. */
	save(resume?: IResumeData): Promise<SaveResumeResponse>;
	/** Throw away unsaved changes. */
	discardDraft(): void;
	/** Forget the local draft (on logout). */
	clearLocalDraft(): void;
}

const ResumeSyncContext = createContext<ResumeSyncValue | null>(null);

function readDraft(key: string): IResumeData | null {
	try {
		const raw = localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as IResumeData) : null;
	} catch {
		return null;
	}
}

export const ResumeSyncProvider = ({ children }: { children: ReactNode }) => {
	const { user, setUsage } = useAuth();
	const dispatch = useDispatch();
	const resume = useResumeData();
	const [ready, setReady] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [saved, setSaved] = useState<IResumeData | null>(null);
	const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const draftKey = `resume-editor.draft.${user?.id}`;

	useEffect(() => {
		if (!user) return;
		let cancelled = false;
		setReady(false);
		api
			.getResume()
			.then((res) => {
				if (cancelled) return;
				setUsage(res.usage);
				setSaved(res.resume);
				setLastSavedAt(res.updatedAt);
				const draft = readDraft(draftKey);
				dispatch(replaceResume(draft ?? res.resume ?? resumeFromAccount(user)));
				setReady(true);
			})
			.catch((err: Error) => !cancelled && setLoadError(err.message));
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [user?.id]);

	const savedJson = useMemo(() => (saved ? stableStringify(saved) : null), [saved]);
	const draftJson = useMemo(() => stableStringify(resume), [resume]);
	const dirty = ready && draftJson !== savedJson;

	useEffect(() => {
		if (!ready) return;
		if (dirty) localStorage.setItem(draftKey, JSON.stringify(resume));
		else localStorage.removeItem(draftKey);
	}, [ready, dirty, resume, draftKey]);

	// save() reads the draft through a ref, so it (and the context value) stays the same
	// while the user types and the header and pages don't re-render on every key.
	const latest = useRef(resume);
	useEffect(() => {
		latest.current = resume;
	}, [resume]);

	const save = useCallback(
		async (override?: IResumeData) => {
			setSaving(true);
			try {
				const res = await api.saveResume(override ?? latest.current);
				setSaved(res.resume);
				setLastSavedAt(res.updatedAt);
				setUsage(res.usage);
				dispatch(replaceResume(res.resume));
				return res;
			} finally {
				setSaving(false);
			}
		},
		[dispatch, setUsage]
	);

	const value = useMemo<ResumeSyncValue>(
		() => ({
			dirty,
			saving,
			hasSavedResume: saved !== null,
			lastSavedAt,
			save,
			discardDraft() {
				localStorage.removeItem(draftKey);
				dispatch(replaceResume(saved ?? resumeFromAccount(user!)));
			},
			clearLocalDraft() {
				localStorage.removeItem(draftKey);
				dispatch(resetResume());
			},
		}),
		[dirty, saving, saved, lastSavedAt, save, draftKey, dispatch, user]
	);

	if (loadError)
		return (
			<div className='p-10'>
				<Alert severity='error'>Could not load your resume: {loadError}</Alert>
			</div>
		);
	if (!ready) return <FullPageSpinner />;
	return (
		<ResumeSyncContext.Provider value={value}>{children}</ResumeSyncContext.Provider>
	);
};

export function useResumeSync(): ResumeSyncValue {
	const value = useContext(ResumeSyncContext);
	if (!value) throw new Error("useResumeSync must be used inside ResumeSyncProvider");
	return value;
}
