/** @format */

import AddIcon from "@mui/icons-material/Add";
import { Autocomplete, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { addPublication, removePublication, updatePublication } from "../../services/resumeReducers";
import { IPublication } from "../../services/types";
import { RootState } from "../../store";
import { newStringId } from "../utils/common";
import { EntryCard, formGrid, fullRow } from "./EntryCard";
import { useEditorTools } from "./tools";

const KINDS = ["White paper", "Journal article", "Conference paper", "Book chapter", "Blog post", "Patent", "Thesis"];

export const PublicationsSection = ({ showErrors }: { showErrors: boolean }) => {
	const dispatch = useDispatch();
	const { removeWithUndo } = useEditorTools();
	const publications = useSelector((state: RootState) => state.publications);
	const [expanded, setExpanded] = useState<string | null>(publications.length === 1 ? publications[0].id : null);

	const update = (pub: IPublication, patch: Partial<IPublication>) => dispatch(updatePublication({ ...pub, ...patch }));
	const add = () => {
		const pub: IPublication = { id: newStringId(), type: "", title: "", publisher: "", date: "", link: "" };
		dispatch(addPublication(pub));
		setExpanded(pub.id);
	};

	return (
		<Box>
			<Typography variant='body2' color='text.secondary' sx={{ mb: 2 }}>
				Optional. Papers, articles, patents or talks you wrote. They print with your education, as “Education &amp; Publications”.
			</Typography>
			<Stack spacing={1.5}>
				{publications.map((pub) => {
					const title = pub.title.trim() || "New publication";
					return (
						<EntryCard
							key={pub.id}
							title={title}
							subtitle={[pub.type, pub.publisher, pub.date].filter((v) => v.trim()).join(" · ")}
							expanded={expanded === pub.id}
							onToggle={() => setExpanded(expanded === pub.id ? null : pub.id)}
							onDelete={() => removeWithUndo(`Deleted ${title}`, removePublication(pub.id))}
							missing={pub.title.trim() ? undefined : "title"}>
							<Box sx={formGrid}>
								<TextField
									sx={fullRow}
									label='Title'
									required
									value={pub.title}
									error={showErrors && !pub.title.trim()}
									onChange={(e) => update(pub, { title: e.target.value })}
								/>
								<Autocomplete
									freeSolo
									options={KINDS}
									inputValue={pub.type}
									onInputChange={(_e, type) => update(pub, { type })}
									renderInput={(params) => <TextField {...params} label='Type' placeholder='White paper' />}
								/>
								<TextField
									label='Published in'
									placeholder='Journal, conference or site'
									value={pub.publisher}
									onChange={(e) => update(pub, { publisher: e.target.value })}
								/>
								<TextField label='Year or date' placeholder='2024' value={pub.date} onChange={(e) => update(pub, { date: e.target.value })} />
								<TextField label='Link' placeholder='https://…' value={pub.link} onChange={(e) => update(pub, { link: e.target.value })} />
							</Box>
						</EntryCard>
					);
				})}
			</Stack>
			<Button startIcon={<AddIcon />} onClick={add} sx={{ mt: 2 }}>
				Add publication
			</Button>
		</Box>
	);
};
