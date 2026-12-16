/** @format */

import SaveIcon from "@mui/icons-material/Save";
import { Alert, Button, ButtonProps, Snackbar, Tooltip } from "@mui/material";
import { useState } from "react";
import { ApiError } from "../api/client";
import { useResumeSync } from "../resume/ResumeSync";

/** Saves the draft, replacing the saved resume. Saving is unlimited on every plan. */
export const SaveResumeButton = ({ size = "small", ...props }: Omit<ButtonProps, "onClick" | "children" | "disabled">) => {
	const { dirty, saving, save, hasSavedResume } = useResumeSync();
	const [toast, setToast] = useState<{ severity: "success" | "error" | "info"; text: string } | null>(null);

	const onClick = async () => {
		try {
			const res = await save();
			setToast(
				res.unchanged
					? { severity: "info", text: "Nothing changed since your last save." }
					: { severity: "success", text: "Resume saved." }
			);
		} catch (err) {
			setToast({ severity: "error", text: err instanceof ApiError ? err.message : "Could not save." });
		}
	};

	return (
		<>
			<Tooltip title={!dirty ? "No unsaved changes" : ""}>
				<span>
					<Button
						variant='contained'
						color='success'
						size={size}
						startIcon={<SaveIcon />}
						disableElevation
						{...props}
						disabled={!dirty || saving}
						onClick={onClick}>
						{saving ? "Saving…" : hasSavedResume ? "Save resume" : "Create resume"}
					</Button>
				</span>
			</Tooltip>

			<Snackbar open={Boolean(toast)} autoHideDuration={5000} onClose={() => setToast(null)}>
				<Alert severity={toast?.severity ?? "info"} onClose={() => setToast(null)} variant='filled'>
					{toast?.text}
				</Alert>
			</Snackbar>
		</>
	);
};
