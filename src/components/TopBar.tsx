/** @format */

import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import LogoutIcon from "@mui/icons-material/Logout";
import { Avatar, Box, Button, Chip, Divider, IconButton, ListItemIcon, Menu, MenuItem, Typography } from "@mui/material";
import { useState } from "react";
import { Link as RouterLink, NavLink } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { useResumeSync } from "../resume/ResumeSync";
import { AI_SETTINGS_PATH, aiUsesLabel, outOfAi, useOwnLlm } from "./ai/ai";
import { useResumeEditor } from "./editor/ResumeEditor";
import { SaveResumeButton } from "./SaveResumeButton";

const NAV = [
	{ to: "/resume-editor/", label: "Home", end: true },
	{ to: "/resume-editor/review", label: "ATS review" },
	{ to: "/resume-editor/jobs", label: "Jobs" },
	{ to: "/resume-editor/convert_pdf", label: "Preview & PDF" },
];

export const TopBar = () => {
	const { user, usage, logout } = useAuth();
	const { dirty, hasSavedResume, discardDraft, clearLocalDraft } = useResumeSync();
	const editor = useResumeEditor();
	const own = useOwnLlm();
	const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
	const initials = `${user?.firstName?.[0] ?? ""}${user?.lastName?.[0] ?? ""}`.toUpperCase() || "?";

	const onLogout = () => {
		setMenuAnchor(null);
		if (dirty && !window.confirm("You have unsaved changes. Log out and discard them?")) return;
		clearLocalDraft();
		logout();
	};

	return (
		<header className='sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200'>
			<div className='mx-auto max-w-7xl px-4 sm:px-6 min-h-[4rem] flex flex-wrap items-center gap-x-4 gap-y-2 py-2'>
				<RouterLink to='/resume-editor/' className='flex items-center gap-2 font-bold text-slate-800 no-underline'>
					<DescriptionOutlinedIcon color='primary' />
					<span>ATS Resume</span>
				</RouterLink>

				<nav aria-label='Main' className='flex items-center gap-1 overflow-x-auto'>
					{NAV.map((item) => (
						<NavLink
							key={item.to}
							to={item.to}
							end={item.end}
							className={({ isActive }) =>
								`whitespace-nowrap rounded-md px-3 py-1.5 text-sm no-underline transition-colors ${
									isActive ? "bg-indigo-50 text-indigo-700 font-semibold" : "text-slate-600 hover:bg-slate-100"
								}`
							}>
							{item.label}
						</NavLink>
					))}
				</nav>

				<Box sx={{ ml: "auto", display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
					{dirty ? (
						<Chip
							label='Unsaved changes'
							color='warning'
							variant='outlined'
							size='small'
							onDelete={hasSavedResume ? discardDraft : undefined}
							title={hasSavedResume ? "Discard changes" : undefined}
						/>
					) : (
						<Chip label={hasSavedResume ? "Saved" : "Not saved yet"} size='small' variant='outlined' />
					)}
					{usage?.ai && (
						<Chip
							size='small'
							icon={<AutoAwesomeIcon />}
							color={outOfAi(usage.ai, own) ? "warning" : own ? "success" : "default"}
							variant='outlined'
							label={aiUsesLabel(usage.ai, own)}
							component={RouterLink}
							to={AI_SETTINGS_PATH}
							clickable
							sx={{ display: { xs: "none", md: "inline-flex" } }}
						/>
					)}
					<Button size='small' variant='outlined' startIcon={<EditOutlinedIcon />} onClick={() => editor.open()}>
						Edit resume
					</Button>
					<SaveResumeButton />
					<IconButton aria-label='Account menu' onClick={(e) => setMenuAnchor(e.currentTarget)} size='small'>
						<Avatar sx={{ width: 32, height: 32, fontSize: 14, bgcolor: "primary.main" }}>{initials}</Avatar>
					</IconButton>
				</Box>
			</div>

			<Menu
				anchorEl={menuAnchor}
				open={Boolean(menuAnchor)}
				onClose={() => setMenuAnchor(null)}
				anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
				transformOrigin={{ vertical: "top", horizontal: "right" }}>
				<Box sx={{ px: 2, py: 1 }}>
					<Typography fontWeight={600}>
						{user?.firstName} {user?.lastName}
					</Typography>
					<Typography variant='body2' color='text.secondary'>
						{user?.email}
					</Typography>
					{usage?.ai && (
						<Typography variant='caption' color='text.secondary' display='block' sx={{ mt: 0.5 }}>
							{aiUsesLabel(usage.ai, own)}
						</Typography>
					)}
				</Box>
				<Divider />
				<MenuItem component={RouterLink} to={AI_SETTINGS_PATH} onClick={() => setMenuAnchor(null)}>
					<ListItemIcon>
						<AutoAwesomeIcon fontSize='small' />
					</ListItemIcon>
					AI settings
				</MenuItem>
				<MenuItem onClick={onLogout}>
					<ListItemIcon>
						<LogoutIcon fontSize='small' />
					</ListItemIcon>
					Log out
				</MenuItem>
			</Menu>
		</header>
	);
};
