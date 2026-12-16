/** @format */

import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { Box, ButtonBase, Collapse, IconButton, Paper, Tooltip, Typography } from "@mui/material";
import { ReactNode } from "react";

/** One job, degree or project: a summary line that opens into its form. */
export const EntryCard = ({
	title,
	subtitle,
	expanded,
	onToggle,
	onDelete,
	missing,
	children,
}: {
	title: string;
	subtitle?: string;
	expanded: boolean;
	onToggle: () => void;
	onDelete: () => void;
	/** Shown as a warning while required details are missing. */
	missing?: string;
	children: ReactNode;
}) => (
	<Paper variant='outlined' sx={{ borderColor: expanded ? "primary.main" : "divider", overflow: "hidden" }}>
		<Box sx={{ display: "flex", alignItems: "center", pr: 1 }}>
			<ButtonBase
				onClick={onToggle}
				aria-expanded={expanded}
				sx={{ flex: 1, minWidth: 0, justifyContent: "flex-start", textAlign: "left", px: 2, py: 1.5, gap: 1.5 }}>
				<Box sx={{ flex: 1, minWidth: 0 }}>
					<Typography fontWeight={600} noWrap>
						{title}
					</Typography>
					{subtitle && (
						<Typography variant='body2' color='text.secondary' noWrap>
							{subtitle}
						</Typography>
					)}
				</Box>
				{missing && (
					<Tooltip title={`Missing: ${missing}`}>
						<WarningAmberIcon color='warning' fontSize='small' />
					</Tooltip>
				)}
				<ExpandMoreIcon sx={{ color: "text.secondary", transform: expanded ? "rotate(180deg)" : "none", transition: "transform 150ms" }} />
			</ButtonBase>
			<IconButton aria-label={`Delete ${title}`} onClick={onDelete} size='small'>
				<DeleteOutlineIcon fontSize='small' />
			</IconButton>
		</Box>
		<Collapse in={expanded} unmountOnExit>
			<Box sx={{ px: 2, pb: 2.5, pt: 1 }}>{children}</Box>
		</Collapse>
	</Paper>
);

export const formGrid = { display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } } as const;
export const fullRow = { gridColumn: { sm: "1 / -1" } } as const;
