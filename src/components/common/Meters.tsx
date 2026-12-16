/** @format */

import { Box, CircularProgress, LinearProgress, Typography } from "@mui/material";

type Tone = "success" | "warning" | "error";

export function scoreTone(score: number): Tone {
	return score >= 65 ? "success" : score >= 50 ? "warning" : "error";
}

export function probabilityTone(label: "High" | "Medium" | "Low"): Tone {
	return label === "High" ? "success" : label === "Medium" ? "warning" : "error";
}

/** ATS score out of 100 as a ring with the number inside. */
export const ScoreRing = ({ score, size = 112 }: { score: number; size?: number }) => (
	<Box sx={{ position: "relative", display: "inline-flex" }} aria-label={`ATS score ${score} out of 100`}>
		<CircularProgress
			variant='determinate'
			value={100}
			size={size}
			thickness={4}
			sx={{ color: "grey.200", position: "absolute" }}
		/>
		<CircularProgress
			variant='determinate'
			value={score}
			size={size}
			thickness={4}
			color={scoreTone(score)}
		/>
		<Box
			sx={{
				inset: 0,
				position: "absolute",
				display: "flex",
				flexDirection: "column",
				alignItems: "center",
				justifyContent: "center",
			}}>
			<Typography variant='h4' component='span' fontWeight={700}>
				{score}
			</Typography>
			<Typography variant='caption' color='text.secondary'>
				/ 100
			</Typography>
		</Box>
	</Box>
);

/** Chance of being shortlisted, with its label. */
export const ProbabilityBar = ({
	probability,
	label,
	caption = "Shortlist chance",
}: {
	probability: number;
	label: "High" | "Medium" | "Low";
	caption?: string;
}) => (
	<Box>
		<Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.5 }}>
			<Typography variant='caption' color='text.secondary'>
				{caption}
			</Typography>
			<Typography variant='caption' fontWeight={700}>
				{probability}% · {label}
			</Typography>
		</Box>
		<LinearProgress
			variant='determinate'
			value={probability}
			color={probabilityTone(label)}
			sx={{ height: 8, borderRadius: 4 }}
		/>
	</Box>
);
