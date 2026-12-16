/** @format */

import { Autocomplete, Chip, TextField, TextFieldProps } from "@mui/material";
import { useState } from "react";

/** "2023-04-15", "2023-04" or "2023" as the YYYY-MM a month input needs. */
export function toMonthValue(value: string | undefined | null): string {
	const text = String(value ?? "").trim();
	const full = text.match(/^(\d{4})-(\d{2})/);
	if (full) return `${full[1]}-${full[2]}`;
	const year = text.match(/^(\d{4})$/);
	return year ? `${year[1]}-01` : "";
}

/** A month input; the resume keeps dates as YYYY-MM-DD, so the first of the month is stored. */
export const MonthField = ({
	value,
	onChange,
	...props
}: Omit<TextFieldProps, "value" | "onChange" | "type"> & { value: string | undefined; onChange: (iso: string) => void }) => (
	<TextField
		{...props}
		type='month'
		value={toMonthValue(value)}
		onChange={(e) => onChange(e.target.value ? `${e.target.value}-01` : "")}
		InputLabelProps={{ shrink: true }}
	/>
);

function uniqueAdd(list: string[], additions: string[]): string[] {
	const seen = new Set(list.map((s) => s.toLowerCase()));
	const result = [...list];
	for (const raw of additions) {
		const item = raw.trim();
		if (item && !seen.has(item.toLowerCase())) {
			seen.add(item.toLowerCase());
			result.push(item);
		}
	}
	return result;
}

/** Split typed text at commas, semicolons and new lines outside brackets: "AWS (EC2, S3)" stays whole. */
export function splitTyped(text: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let part = "";
	for (const ch of text) {
		if (ch === "(" || ch === "[") depth++;
		else if ((ch === ")" || ch === "]") && depth > 0) depth--;
		if (depth === 0 && /[,;\n]/.test(ch)) {
			parts.push(part);
			part = "";
			continue;
		}
		part += ch;
	}
	parts.push(part);
	return parts;
}

/** Type a word and press Enter or comma to add it; paste "React, Node.js" to add several. */
export const ChipsInput = ({
	label,
	value,
	onChange,
	options = [],
	placeholder,
	helperText,
}: {
	label: string;
	value: string[];
	onChange: (value: string[]) => void;
	options?: string[];
	placeholder?: string;
	helperText?: string;
}) => {
	const [input, setInput] = useState("");
	return (
		<Autocomplete
			multiple
			freeSolo
			autoSelect
			options={options.filter((o) => !value.some((v) => v.toLowerCase() === o.toLowerCase()))}
			value={value}
			inputValue={input}
			onInputChange={(_e, next) => {
				const parts = splitTyped(next);
				if (parts.length > 1) {
					onChange(uniqueAdd(value, parts.slice(0, -1)));
					setInput(parts[parts.length - 1]);
				} else {
					setInput(next);
				}
			}}
			onChange={(_e, next) => onChange(uniqueAdd([], next as string[]))}
			renderTags={(tags, getTagProps) =>
				tags.map((tag, index) => <Chip size='small' label={tag} {...getTagProps({ index })} key={`${tag}-${index}`} />)
			}
			renderInput={(params) => (
				<TextField {...params} label={label} placeholder={value.length ? "" : placeholder} helperText={helperText} />
			)}
		/>
	);
};

/** "2022-04-01" → "Apr 2022". */
export function formatMonth(value: string | undefined | null): string {
	const month = toMonthValue(value);
	if (!month) return "";
	const [year, m] = month.split("-").map(Number);
	return new Date(year, m - 1, 1).toLocaleString("en", { month: "short", year: "numeric" });
}

export function dateRange(start: string | undefined, end: string | undefined, current: boolean): string {
	const from = formatMonth(start);
	const to = current ? "Present" : formatMonth(end);
	if (!from && !to) return "";
	return `${from || "?"} – ${to || "?"}`;
}
