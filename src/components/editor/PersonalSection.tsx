/** @format */

import { Box, Button, Collapse, MenuItem, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { addPersonalData } from "../../services/resumeReducers";
import { IPersonalInfo } from "../../services/types";
import { RootState } from "../../store";
import { NOTICE_PERIOD } from "../utils/constants";
import { wordCount } from "./sections";

const grid = { display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } } as const;

export const PersonalSection = ({ showErrors }: { showErrors: boolean }) => {
	const dispatch = useDispatch();
	const p = useSelector((state: RootState) => state.personalDetails);
	const [more, setMore] = useState(false);
	const set = (patch: Partial<IPersonalInfo>) => dispatch(addPersonalData(patch));
	const missing = (value: string | undefined) => showErrors && !String(value ?? "").trim();
	const summaryWords = wordCount(p.about);

	return (
		<Box>
			<Typography variant='subtitle2' color='text.secondary' sx={{ mb: 1.5 }}>
				Contact details
			</Typography>
			<Box sx={grid}>
				<TextField label='First name' required value={p.firstName} error={missing(p.firstName)} onChange={(e) => set({ firstName: e.target.value })} />
				<TextField label='Last name' required value={p.lastName} error={missing(p.lastName)} onChange={(e) => set({ lastName: e.target.value })} />
				<TextField label='Email' type='email' required value={p.email} error={missing(p.email)} onChange={(e) => set({ email: e.target.value })} />
				<TextField
					label='Phone'
					type='tel'
					required
					value={p.contactNumbers.contactPhoneNumber}
					error={missing(p.contactNumbers.contactPhoneNumber)}
					onChange={(e) => set({ contactNumbers: { ...p.contactNumbers, contactPhoneNumber: e.target.value } })}
				/>
				<TextField
					label='City'
					required
					value={p.address.city}
					error={missing(p.address.city)}
					helperText='Recruiters filter candidates by location.'
					onChange={(e) => set({ address: { ...p.address, city: e.target.value } })}
				/>
				<TextField label='State' value={p.address.state} onChange={(e) => set({ address: { ...p.address, state: e.target.value } })} />
			</Box>

			<Typography variant='subtitle2' color='text.secondary' sx={{ mt: 3, mb: 1.5 }}>
				Profiles
			</Typography>
			<Box sx={grid}>
				<TextField
					label='LinkedIn'
					placeholder='https://www.linkedin.com/in/your-name'
					value={p.additionalInfo.linkedIn ?? ""}
					onChange={(e) => set({ additionalInfo: { ...p.additionalInfo, linkedIn: e.target.value } })}
				/>
				<TextField
					label='GitHub'
					placeholder='https://github.com/username'
					value={p.additionalInfo.github ?? ""}
					onChange={(e) => set({ additionalInfo: { ...p.additionalInfo, github: e.target.value } })}
				/>
				<TextField
					label='Portfolio or website'
					placeholder='https://…'
					value={p.additionalInfo.portfolio ?? ""}
					onChange={(e) => set({ additionalInfo: { ...p.additionalInfo, portfolio: e.target.value } })}
					sx={{ gridColumn: { sm: "1 / -1" } }}
				/>
			</Box>

			<Typography variant='subtitle2' color='text.secondary' sx={{ mt: 3, mb: 1.5 }}>
				Professional summary
			</Typography>
			<TextField
				label='Summary'
				value={p.about}
				onChange={(e) => set({ about: e.target.value })}
				multiline
				minRows={4}
				fullWidth
				placeholder='Frontend developer with 4 years of experience building React apps for e-commerce…'
				helperText={`${summaryWords} words · aim for 2–4 sentences (30–80 words), without “I” or “my”.`}
			/>

			<Button size='small' onClick={() => setMore(!more)} sx={{ mt: 2, px: 0 }}>
				{more ? "Hide more details" : "More details (optional)"}
			</Button>
			<Collapse in={more}>
				<Box sx={{ ...grid, mt: 1.5 }}>
					<TextField label='Street address' value={p.address.street} onChange={(e) => set({ address: { ...p.address, street: e.target.value } })} />
					<TextField label='PIN code' value={p.address.pincode} onChange={(e) => set({ address: { ...p.address, pincode: e.target.value } })} />
					<TextField
						label='Work phone'
						type='tel'
						value={p.contactNumbers.workPhoneNumber ?? ""}
						onChange={(e) => set({ contactNumbers: { ...p.contactNumbers, workPhoneNumber: e.target.value } })}
					/>
					<TextField select label='Available to join' value={p.availableToJoin} onChange={(e) => set({ availableToJoin: e.target.value })}>
						<MenuItem value=''>Not stated</MenuItem>
						{NOTICE_PERIOD.map((option) => (
							<MenuItem key={option.value} value={option.value}>
								{option.label}
							</MenuItem>
						))}
					</TextField>
				</Box>
			</Collapse>
		</Box>
	);
};
