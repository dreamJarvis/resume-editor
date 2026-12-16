/** @format */

import { Paper, Typography } from "@mui/material";
import { ReactNode } from "react";

export const AuthLayout = ({
	title,
	subtitle,
	children,
}: {
	title: string;
	subtitle: string;
	children: ReactNode;
}) => (
	<div className='min-h-screen flex items-center justify-center bg-slate-100 px-4 py-10 text-left'>
		<Paper elevation={3} className='w-full max-w-lg p-8'>
			<Typography variant='overline' color='text.secondary'>
				ATS Resume Builder
			</Typography>
			<Typography variant='h5' component='h1' fontWeight={700} gutterBottom>
				{title}
			</Typography>
			<Typography variant='body2' color='text.secondary' sx={{ mb: 3 }}>
				{subtitle}
			</Typography>
			{children}
		</Paper>
	</div>
);
