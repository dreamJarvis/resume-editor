/**
 * Turn an uploaded CV (PDF, DOCX or TXT) into the editor's resume structure.
 * An LLM does the structuring when one is available; a heuristic section
 * parser is the fallback and also fills contact details the model missed.
 */
import mammoth from "mammoth";
// unpdf is pinned to 1.6.2: later releases bundle a PDF.js that needs Node 22+.
import { getDocumentProxy } from "unpdf";
import { z } from "zod";
import { canonicalSkill } from "../ats/keywords.ts";
import { HttpError } from "../http.ts";
import type { LlmClient } from "../llm/client.ts";
import { newNumericId, newStringId, normaliseResume, type Resume } from "./schema.ts";
import { parseLooseDate, toIsoDate } from "./text.ts";

export const ACCEPTED_TYPES: Record<string, "pdf" | "docx" | "txt"> = {
	"application/pdf": "pdf",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
	"text/plain": "txt",
};

export function fileKind(mimetype: string, filename: string): "pdf" | "docx" | "txt" | null {
	if (ACCEPTED_TYPES[mimetype]) return ACCEPTED_TYPES[mimetype];
	const ext = filename.toLowerCase().split(".").pop();
	return ext === "pdf" || ext === "docx" || ext === "txt" ? ext : null;
}

interface PdfTextItem {
	str: string;
	transform: number[];
	width: number;
	height?: number;
}

interface PdfLinkAnnotation {
	subtype?: string;
	url?: string;
	rect?: number[];
}

/** A piece of text where the page shows it (PDF points, y grows upwards). */
interface Run {
	str: string;
	x: number;
	y: number;
	w: number;
	size: number;
}

/** One printed line, read left to right. */
interface PdfLine {
	text: string;
	x: number;
	y: number;
	size: number;
	/** Starts with a bullet sign. */
	bullet: boolean;
	/** Where the words after the bullet sign start, when the sign is a separate piece. */
	textX: number | null;
}

const BULLET_SIGN = /^[•●▪◦‣∙·■►➢✓*–-]$/;
const visible = (run: Run) => run.str.trim() !== "";

/**
 * Text pieces grouped into lines, top to bottom and left to right. PDFs need
 * not store text in reading order: some store every bullet after all the headings.
 */
function groupLines(runs: Run[]): Run[][] {
	const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
	const lines: Run[][] = [];
	let line: Run[] = [];
	let lineY = 0;
	let lineSize = 0;
	for (const run of sorted) {
		// Pieces a little above or below the baseline (bullet signs, superscripts) stay on the line.
		if (line.length && Math.abs(lineY - run.y) > Math.max(2, 0.35 * Math.min(lineSize, run.size))) {
			lines.push(line);
			line = [];
		}
		if (!line.length) {
			lineY = run.y;
			lineSize = run.size;
		}
		line.push(run);
	}
	if (line.length) lines.push(line);
	return lines.map((l) => l.sort((a, b) => a.x - b.x));
}

/**
 * Mid-line positions where text starts after a gap on three or more lines: a tab
 * stop, such as the column after "Languages & UI" in a skills table.
 */
function tabStops(lines: Run[][]): number[] {
	const counts = new Map<number, number>();
	for (const line of lines) {
		const shown = line.filter(visible);
		const seen = new Set<number>();
		for (let i = 1; i < shown.length; i++) {
			const gap = shown[i].x - (shown[i - 1].x + shown[i - 1].w);
			if (gap < 0.3 * shown[i].size) continue;
			const x = Math.round(shown[i].x * 2) / 2;
			if (!seen.has(x)) counts.set(x, (counts.get(x) ?? 0) + 1);
			seen.add(x);
		}
	}
	return [...counts].filter(([, n]) => n >= 3).map(([x]) => x);
}

function lineOf(runs: Run[], stops: number[]): PdfLine {
	const shown = runs.filter(visible);
	let text = "";
	let end = -Infinity;
	let last: Run | null = null;
	for (const run of shown) {
		// Some PDFs draw bold text twice, a fraction of a point apart.
		if (last && last.str === run.str && Math.abs(last.x - run.x) < 1) continue;
		if (last && BULLET_SIGN.test(text)) text += " ";
		else if (text) {
			const gap = run.x - end;
			const atStop = gap >= 0.3 * run.size && stops.some((x) => Math.abs(x - run.x) <= 0.75);
			// Two spaces mark a column break: a right-aligned date or a table column.
			if (gap > 2 * run.size || atStop) text = `${text.trimEnd()}  `;
			else if (gap > Math.max(1, 0.2 * run.size) && !/\s$/.test(text) && !/^\s/.test(run.str)) text += " ";
		}
		text += run.str;
		end = Math.max(end, run.x + run.w);
		last = run;
	}
	const first = shown[0];
	const signOnly = first !== undefined && BULLET_SIGN.test(first.str.trim());
	return {
		text: text.trim(),
		x: first?.x ?? 0,
		y: first?.y ?? 0,
		size: first?.size ?? 10,
		bullet: signOnly || /^[•●▪◦‣∙·■►➢✓]/.test(text.trim()),
		textX: signOnly ? shown[1]?.x ?? null : null,
	};
}

/** Join a bullet's wrapped lines back into one: they start where the bullet's words start. */
function unwrapBullets(lines: PdfLine[]): PdfLine[] {
	const out: PdfLine[] = [];
	for (const line of lines) {
		const prev = out[out.length - 1];
		const indented =
			prev?.textX != null ? Math.abs(line.x - prev.textX) <= 2 : prev !== undefined && line.x > prev.x + 1 && line.x < prev.x + 3 * prev.size;
		if (prev?.bullet && !line.bullet && indented && prev.y - line.y <= 1.8 * Math.max(prev.size, line.size)) {
			prev.text = /[A-Za-z]-$/.test(prev.text) ? prev.text + line.text : `${prev.text} ${line.text}`;
			prev.y = line.y;
			continue;
		}
		out.push(line);
	}
	return out;
}

/**
 * The x of the gap between two columns, if the page has a sidebar layout: below
 * any full-width header, no text crosses it and both sides hold a fair share of it.
 */
function columnGutter(runs: Run[], pageWidth: number): { x: number; top: number } | null {
	const shown = runs.filter(visible);
	if (shown.length < 20) return null;
	let best: { x: number; top: number; count: number } | null = null;
	for (let x = pageWidth * 0.2; x <= pageWidth * 0.8; x += 2) {
		const crossing = shown.filter((r) => r.x < x - 1 && r.x + r.w > x + 1);
		const top = crossing.length ? Math.min(...crossing.map((r) => r.y)) : Infinity;
		const below = shown.filter((r) => r.y < top - 1);
		const left = below.filter((r) => r.x + r.w <= x + 1).length;
		const right = below.length - left;
		if (below.length < shown.length * 0.6 || left < below.length * 0.2 || right < below.length * 0.2) continue;
		if (!best || below.length > best.count) best = { x, top, count: below.length };
	}
	return best && { x: best.x, top: best.top };
}

function pageLines(runs: Run[]): PdfLine[] {
	const lines = groupLines(runs);
	const stops = tabStops(lines);
	return unwrapBullets(lines.map((l) => lineOf(l, stops)).filter((l) => l.text));
}

/** A page's lines in reading order: the header, then a sidebar layout's left column, then its right. */
function readingOrder(runs: Run[], pageWidth: number): PdfLine[] {
	const gutter = columnGutter(runs, pageWidth);
	if (!gutter) return pageLines(runs);
	const body = runs.filter((r) => r.y < gutter.top - 1);
	const onLeft = (r: Run) => r.x + r.w <= gutter.x + 1;
	const topOf = (side: Run[]) => Math.max(...side.filter(visible).map((r) => r.y));
	// Whatever sits above the point where both columns have started (a name over the main column) is header.
	const start = Math.min(topOf(body.filter(onLeft)), topOf(body.filter((r) => !onLeft(r)))) + 1;
	const columns = body.filter((r) => r.y <= start);
	return [
		...pageLines(runs.filter((r) => r.y >= gutter.top - 1 || r.y > start)),
		...pageLines(columns.filter(onLeft)),
		...pageLines(columns.filter((r) => !onLeft(r))),
	];
}

/** Link targets (LinkedIn, GitHub, portfolio) often exist only behind words like "LinkedIn". */
function addLinkTargets(lines: PdfLine[], links: PdfLinkAnnotation[]) {
	const sorted = links
		.filter((a) => a.subtype === "Link" && typeof a.url === "string" && /^https?:\/\//i.test(a.url) && a.rect?.length === 4)
		.sort((a, b) => a.rect![0] - b.rect![0]);
	for (const link of sorted) {
		const [x1, y1, , y2] = link.rect!;
		const url = link.url!;
		const line = lines
			.filter((l) => l.y >= y1 - 2 && l.y <= y2 + 2 && l.x <= x1 + 1)
			.sort((a, b) => b.x - a.x)[0];
		if (lines.some((l) => l.text.includes(url))) continue;
		if (line) line.text = `${line.text}  ${url}`;
		else lines.push({ text: url, x: x1, y: y1, size: 10, bullet: false, textX: null });
	}
}

/** PDF text in reading order with its line breaks kept: section headings depend on them. */
async function pdfText(buffer: Buffer): Promise<string> {
	const pdf = await getDocumentProxy(new Uint8Array(buffer));
	const lines: string[] = [];
	for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
		const page = await pdf.getPage(pageNumber);
		const content = await page.getTextContent();
		const runs: Run[] = [];
		for (const raw of content.items) {
			if (!("str" in raw)) continue;
			const item = raw as PdfTextItem;
			const [, , c, d, x, y] = item.transform;
			if (!item.str) continue;
			runs.push({ str: item.str, x, y, w: item.width, size: Math.hypot(c, d) || item.height || 10 });
		}
		const pageText = readingOrder(runs, page.getViewport({ scale: 1 }).width);
		try {
			addLinkTargets(pageText, (await page.getAnnotations()) as PdfLinkAnnotation[]);
		} catch {
			// Links are a bonus; the text is what matters.
		}
		lines.push(...pageText.map((l) => l.text));
	}
	return lines.join("\n");
}

export async function extractText(buffer: Buffer, kind: "pdf" | "docx" | "txt"): Promise<string> {
	let text = "";
	try {
		if (kind === "pdf") {
			if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("not a PDF");
			text = await pdfText(buffer);
		} else if (kind === "docx") {
			text = (await mammoth.extractRawText({ buffer })).value;
		} else {
			text = buffer.toString("utf8");
		}
	} catch {
		throw new HttpError(422, "UNREADABLE_FILE", "Could not read that file. Upload a PDF, DOCX or TXT resume.");
	}
	text = text.replace(/\u0000/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
	if (text.length < 50) {
		throw new HttpError(
			422,
			"NO_TEXT",
			"No text found in the file. If it is a scanned image, export it as a text-based PDF or DOCX and try again.",
		);
	}
	return text;
}

// ---------------------------------------------------------------- heuristics

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{3,5}/;
const LINKEDIN = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+\/?/i;
const GITHUB = /(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9-]+\/?/i;
const URL = /https?:\/\/[^\s)|,]+/gi;

type Section = "header" | "summary" | "experience" | "education" | "skills" | "projects" | "publications" | "other";

// Spaces are optional so the same patterns match letter-spaced headings ("S K I L L S")
// once their spaces are taken out.
const HEADINGS: Array<[Section, RegExp]> = [
	["summary", /^(professional\s*|career\s*)?(summary|profile|objective|about(\s*me)?)$/i],
	["experience", /^(work\s*|professional\s*|relevant\s*)?(experience|employment(\s*history)?|work\s*history|career\s*history)$/i],
	[
		"education",
		/^(education|academic(s|\s*background|\s*qualifications)?|qualifications)(\s*(&|and)\s*(publications|certifications?|training|awards|achievements|courses))?$/i,
	],
	["skills", /^((technical|key|core)\s*)?(skills|technologies|tech\s*stack|competencies|expertise)(\s*&\s*tools)?$/i],
	["projects", /^((personal|academic|key|selected|side)\s*)?projects$/i],
	["publications", /^(selected\s*)?(publications?|papers|research\s*papers|white\s*papers?|research\s*(&|and)\s*publications)$/i],
	["other", /^(certifications?|awards|achievements|languages|interests|hobbies|volunteer(ing)?|references)$/i],
];

function headingOf(line: string): Section | null {
	const cleaned = line.replace(/[:•|_=-]+$/g, "").replace(/^[•|_=-]+/g, "").trim();
	const squeezed = cleaned.replace(/\s+/g, "");
	if (!squeezed || squeezed.length > 40) return null;
	for (const [section, pattern] of HEADINGS) if (pattern.test(cleaned) || pattern.test(squeezed)) return section;
	return null;
}

export function splitSections(text: string): Record<Section, string[]> {
	const sections: Record<Section, string[]> = {
		header: [],
		summary: [],
		experience: [],
		education: [],
		skills: [],
		projects: [],
		publications: [],
		other: [],
	};
	let current: Section = "header";
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line) continue;
		const heading = headingOf(line);
		if (heading) {
			current = heading;
			continue;
		}
		sections[current].push(line);
	}
	// Under "Education & Publications", papers sit among the degrees: move them out.
	const [education, papers] = takePublications(sections.education);
	sections.education = education;
	sections.publications.push(...papers);
	return sections;
}

/** "White paper: …", "Journal article: …": a line that starts a publication. */
const PUBLICATION_KIND =
	/^(?:white\s*paper|(?:research|conference|journal|technical)\s*(?:paper|article)|journal|conference|paper|article|publication|patent|book(?:\s*chapter)?|thesis|preprint)\s*:/i;

/** True while a quotation (a paper's title) is still open. */
function openQuote(text: string): boolean {
	const curly = (text.match(/“/g) ?? []).length > (text.match(/”/g) ?? []).length;
	return curly || (text.match(/"/g) ?? []).length % 2 === 1;
}

/** Whether `line` carries on the entry `previous` (a title wrapped onto the next line). */
function continuesEntry(previous: string, line: string): boolean {
	if (BULLET.test(line) || PUBLICATION_KIND.test(line)) return false;
	return openQuote(previous) || /[,:]$/.test(previous) || /^[a-z]/.test(line);
}

/** Split education lines into the degrees and the publications listed with them. */
function takePublications(lines: string[]): [string[], string[]] {
	const rest: string[] = [];
	const papers: string[] = [];
	let inPaper = false;
	for (const line of lines) {
		const plain = line.replace(BULLET, "");
		if (PUBLICATION_KIND.test(plain)) inPaper = true;
		else if (inPaper) inPaper = !DEGREE.test(plain) && continuesEntry(papers[papers.length - 1], line);
		(inPaper ? papers : rest).push(line);
	}
	return [rest, papers];
}

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE = `(?:${MONTH}\\s*'?\\d{2,4}|\\d{1,2}[/.-]\\d{4}|\\d{4})`;
const DATE_RANGE = new RegExp(`(${DATE})\\s*(?:-|–|—|to|until)\\s*(present|current|now|till date|${DATE})`, "i");
const BULLET = /^[•●▪◦‣∙·*–-]\s*/;
/** Lines that belong to an entry's body even without a bullet: "Tech: …", bare links. */
const DETAIL_LINE = /^(?:(?:tech(?:nologies|\s*stack)?|stack|tools|built with|links?|github|demo)\s*:|https?:\/\/\S+$)/i;

function toIso(value: string): string {
	const date = parseLooseDate(value.replace(/sept/i, "sep"));
	return date ? toIsoDate(date) : "";
}

const JOB_TITLE =
	/\b(engineer|developer|programmer|architect|manager|lead|intern|analyst|designer|consultant|scientist|specialist|administrator|officer|director|associate|executive|head|founder|co-founder|president|coordinator|technician|tester|sde|sre|qa|cto|ceo|vp|trainee|fellow|researcher|assistant|advisor|strategist|accountant)\b/i;

/** "Title | Company", "Title at Company" or "Company | Title": the part that reads like a job title wins. */
function splitTitleCompany(text: string): [string, string] {
	const cleaned = text.replace(/[|,–—-]\s*$/, "").trim();
	const at = cleaned.match(/^(.*?)\s+(?:at|@)\s+(.*)$/i);
	if (at) return [at[1].trim(), at[2].trim()];
	const parts = cleaned.split(/\s*(?:\||,|–|—|\s-\s|\s{2,})\s*/).filter(Boolean);
	if (parts.length >= 2 && !JOB_TITLE.test(parts[0]) && JOB_TITLE.test(parts[1])) return [parts[1], [parts[0], ...parts.slice(2)].join(", ")];
	return [parts[0] ?? "", parts.slice(1).join(", ")];
}

interface Block {
	header: string[];
	body: string[];
	range?: RegExpMatchArray;
}

/** A line that carries on the previous bullet: it starts mid-sentence, or the bullet stopped mid-sentence. */
function continues(previous: string, line: string): boolean {
	return /^[a-z]{2}/.test(line) || /[,;:&(–-]$|\b(and|or|of|to|for|the|a|an|in|on|by|with|from|at|via|into)$/i.test(previous);
}

/** Group a section into entries: a header line or two, then bullets. */
function blocks(lines: string[]): Block[] {
	const result: Block[] = [];
	let current: Block | null = null;
	for (const line of lines) {
		const isBullet = BULLET.test(line) || line.length > 110 || DETAIL_LINE.test(line);
		const range = line.match(DATE_RANGE);
		if (current && current.body.length && !isBullet && !range && continues(current.body[current.body.length - 1], line)) {
			current.body[current.body.length - 1] += ` ${line}`;
			continue;
		}
		const startsEntry = !isBullet && (!current || current.body.length > 0 || current.header.length >= 3);
		if (startsEntry) {
			current = { header: [line], body: [], range: range ?? undefined };
			result.push(current);
		} else if (current && !isBullet && current.body.length === 0) {
			current.header.push(line);
			if (range && !current.range) current.range = range;
		} else if (current) {
			current.body.push(line.replace(BULLET, "").trim());
		}
	}
	return result;
}

function parseExperience(lines: string[]): Resume["employmentInfo"] {
	return blocks(lines)
		.filter((b) => b.range || b.body.length)
		.map((b) => {
			const headerText = b.header.map((h) => h.replace(DATE_RANGE, "").trim()).filter(Boolean);
			let [title, company] = splitTitleCompany(headerText[0] ?? "");
			if (!company && headerText[1]) company = splitTitleCompany(headerText[1])[0];
			const end = b.range?.[2] ?? "";
			const current = /present|current|now|till/i.test(end);
			return {
				id: newNumericId(),
				currentEmployer: current,
				employmenttype: "full time",
				totalExperience: 0,
				companyName: company,
				jobTitle: title,
				joiningDate: b.range ? toIso(b.range[1]) : "",
				leavingDate: current ? toIsoDate(new Date()) : b.range ? toIso(end) : "",
				skills: [],
				jobProfile: b.body.map((line) => `• ${line}`).join("\n"),
				noticePeriod: "",
			};
		});
}

const DEGREE = /\b(b\.?\s?tech|m\.?\s?tech|b\.?\s?e\b|m\.?\s?e\b|b\.?\s?sc|m\.?\s?sc|bca|mca|mba|bba|b\.?\s?com|m\.?\s?com|ph\.?\s?d|bachelor|master|diploma|associate|doctor|hsc|ssc|12th|10th|high school|senior secondary)/i;
const INSTITUTION = /\b(university|college|institute|school|academy|iit|nit|iiit|bits)\b/i;

const YEAR = /\b(19|20)\d{2}\b/g;
const GRADE = /(\d{1,2}(?:\.\d{1,2})?)\s*(?:\/\s*10|cgpa|gpa)|(\d{2}(?:\.\d+)?)\s*%/i;

/** "B.E., Computer Science" or "B.Tech in Computer Science" → degree and specialisation. */
function splitDegree(text: string): [string, string] {
	const match = text.match(/^(.+?)(?:,\s*|\s+in\s+)(.+)$/i);
	return match && DEGREE.test(match[1]) && !DEGREE.test(match[2]) ? [match[1].trim(), match[2].trim()] : [text, ""];
}

function parseEducation(lines: string[]): Resume["education"] {
	const entries: Resume["education"] = [];
	const plain = lines.map((l) => l.replace(BULLET, ""));
	for (let i = 0; i < plain.length; i++) {
		const line = plain[i];
		if (!DEGREE.test(line)) continue;
		// The lines around a degree describe it, up to the next degree.
		const after: string[] = [];
		for (let j = i + 1; j <= i + 2 && j < plain.length && !DEGREE.test(plain[j]); j++) after.push(plain[j]);
		const before = i > 0 && !DEGREE.test(plain[i - 1]) ? [plain[i - 1]] : [];
		const nearby = [...before, ...after];

		const segments = line.split(/\s*(?:\||–|—|\s{2,})\s*/).filter(Boolean);
		let degreePart = segments.find((part) => DEGREE.test(part)) ?? line;
		if (INSTITUTION.test(degreePart)) degreePart = degreePart.split(/\s*,\s*/).find((part) => DEGREE.test(part)) ?? degreePart;
		const [course, specialization] = splitDegree(
			degreePart.replace(DATE_RANGE, "").replace(YEAR, "").replace(/[\s,|–—-]+$/, "").trim(),
		);
		const institutionText = [line, ...nearby].find((l) => INSTITUTION.test(l)) ?? "";
		const university = institutionText.split(/\s*[,|–—]\s*|\s{2,}/).find((part) => INSTITUTION.test(part)) ?? "";
		// Years on the degree's own line beat years nearby (a 2024 publication is not a graduation).
		const years = line.match(YEAR) ?? [line, ...nearby].join(" ").match(YEAR) ?? [];
		const grade = line.match(GRADE) ?? nearby.join(" ").match(GRADE);
		entries.push({
			id: newNumericId(),
			education: /master|m\.?\s?tech|m\.?\s?sc|mca|mba|m\.?\s?com|m\.?\s?e\b/i.test(line)
				? "Masters/Post-Graduation"
				: /ph\.?\s?d|doctor/i.test(line)
					? "Doctorate/PhD"
					: "Graduation",
			university: university.replace(DATE_RANGE, "").replace(YEAR, "").trim(),
			course,
			specialization,
			courseType: "full time",
			startingYear: years.length > 1 ? `${years[0]}-01-01` : "",
			graduationYear: years.length ? `${years[years.length - 1]}-01-01` : "",
			gradingSystem: grade ? (grade[2] ? "% Marks of 100 Maximum" : "Scale 10 Grading System") : "",
			marks: grade ? grade[1] ?? grade[2] ?? "" : "",
			completed: "yes",
		});
	}
	return entries;
}

/**
 * Split a list on commas, pipes, bullets, semicolons, " / " and wide gaps, but
 * not inside brackets ("AWS (EC2, S3)") or within a word ("CI/CD").
 */
function splitList(text: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let part = "";
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === "(" || ch === "[") depth++;
		else if ((ch === ")" || ch === "]") && depth > 0) depth--;
		const wideGap = /\s/.test(ch) && /\s/.test(text[i + 1] ?? "");
		const spacedSlash = text.startsWith(" / ", i);
		if (depth === 0 && (/[,|•·;\t]/.test(ch) || wideGap || spacedSlash)) {
			parts.push(part);
			part = "";
			while (/\s/.test(text[i + 1] ?? "") || (spacedSlash && text[i + 1] === "/")) i++;
			continue;
		}
		part += ch;
	}
	parts.push(part);
	return parts.map((p) => p.trim()).filter(Boolean);
}

/** "Languages: Java, Go" or "Languages & UI  Java, Go" (a label in its own column). */
const SKILL_LABEL = /^(?:([^:,()]{1,30}):\s*|([^:,()]{1,30}?)(?:\s{2,}|\t)\s*(?=[^,]+,))/;

interface ParsedSkill {
	skill: string;
	group: string;
}

/** Skills, each under the label of its line when the line has one ("Languages & UI"). */
function parseGroupedSkills(lines: string[]): ParsedSkill[] {
	const seen = new Set<string>();
	const skills: ParsedSkill[] = [];
	for (const raw of lines) {
		const line = raw.replace(BULLET, "");
		const label = line.match(SKILL_LABEL);
		const group = (label?.[1] ?? label?.[2] ?? "").trim();
		for (const item of splitList(label ? line.slice(label[0].length) : line)) {
			const skill = tidySkill(item.replace(BULLET, ""));
			if (!skill || skill.length > 40 || /^(and|etc\.?)$/i.test(skill) || seen.has(skill.toLowerCase())) continue;
			seen.add(skill.toLowerCase());
			skills.push({ skill, group });
		}
	}
	return skills.slice(0, 60);
}

function parseSkills(lines: string[]): string[] {
	return parseGroupedSkills(lines).map((s) => s.skill);
}

/**
 * A skill as the candidate wrote it, with the usual capitals ("java" → "Java").
 * Aliases are for keyword matching: "GitHub" must not become "Git" on the resume.
 */
function tidySkill(skill: string): string {
	const canonical = canonicalSkill(skill);
	return canonical.toLowerCase() === skill.trim().toLowerCase() ? canonical : skill.trim();
}

function uniqueSkills(skills: string[]): string[] {
	return Array.from(new Map(skills.map(tidySkill).filter(Boolean).map((s) => [s.toLowerCase(), s])).values());
}

function parseProjects(lines: string[]): Resume["projects"] {
	return blocks(lines)
		.filter((b) => b.header[0])
		.map((b) => {
			const all = [...b.header, ...b.body].join(" ");
			const techLine = [...b.header, ...b.body].find((l) => /^(tech(nologies|\s*stack)?|stack|tools|built with)\s*:/i.test(l));
			const urls = all.match(URL) ?? [];
			const body = b.body.filter((l) => l !== techLine && !/^https?:\/\/\S+$/i.test(l));
			return {
				id: newStringId(),
				projectTitle: splitTitleCompany(b.header[0].replace(URL, "").replace(DATE_RANGE, ""))[0],
				projectAssociation: "self-project",
				client: "",
				projectStatus: "completed",
				started: b.range ? toIso(b.range[1]) : "",
				completed: b.range ? toIso(b.range[2]) : "",
				projectDetails: body.map((l) => `• ${l}`).join("\n"),
				skillsUsed: techLine ? parseSkills([techLine]) : [],
				liveLink: urls.find((u) => !/github\.com/i.test(u)) ?? "",
				repositoryLink: urls.find((u) => /github\.com/i.test(u)) ?? "",
			};
		});
}

/** "PRIYA NAIR" → "Priya Nair". Names already in mixed case are kept as written. */
/** One entry per publication, with wrapped lines joined. */
function publicationEntries(lines: string[]): string[] {
	const entries: string[] = [];
	for (const line of lines) {
		const last = entries[entries.length - 1];
		const text = line.replace(BULLET, "").trim();
		if (last !== undefined && continuesEntry(last, line)) entries[entries.length - 1] = `${last} ${text}`;
		else if (text) entries.push(text);
	}
	return entries;
}

/** Split on commas and pipes that are not inside brackets: "Patent (US 12,345), 2021". */
function splitOutsideBrackets(text: string): string[] {
	const parts = [""];
	let depth = 0;
	for (const char of text) {
		if (char === "(" || char === "[") depth++;
		if ((char === ")" || char === "]") && depth > 0) depth--;
		if (depth === 0 && (char === "," || char === "|")) parts.push("");
		else parts[parts.length - 1] += char;
	}
	return parts.map((part) => part.trim());
}

const PUBLICATION_DATE = new RegExp(`^\\(?((?:${MONTH}\\s*)?(?:19|20)\\d{2})\\)?$`, "i");

/** "White paper: “Title”, IJSCM Journal, 2024." → kind, title, where and when it appeared. */
export function parsePublication(entry: string): Omit<Resume["publications"][number], "id"> {
	let rest = entry.trim();
	const link = rest.match(URL)?.[0] ?? "";
	rest = rest.replace(URL, "").replace(/[\s.,;]+$/, "").trim();
	let type = "";
	const kind = rest.match(/^([A-Za-z][A-Za-z ]{1,30}):\s*/);
	if (kind && kind[1].trim().split(/\s+/).length <= 3) {
		type = kind[1].trim();
		rest = rest.slice(kind[0].length);
	}
	// Citation style: "Authors (2023). Title. Venue".
	const cited = rest.match(/^.+?\s*\(((?:19|20)\d{2})\)\.?\s+(.+?)\.\s+(.+)$/);
	if (cited) return { type, title: cited[2], publisher: cited[3], date: cited[1], link };
	let title: string;
	let parts: string[];
	const quoted = rest.match(/^“([^”]+)”|^"([^"]+)"/);
	if (quoted) {
		title = (quoted[1] ?? quoted[2]).trim();
		parts = splitOutsideBrackets(rest.slice(quoted[0].length));
	} else {
		[title, ...parts] = splitOutsideBrackets(rest);
	}
	parts = parts.map((part) => part.trim()).filter(Boolean);
	let dateIndex = parts.length - 1;
	while (dateIndex >= 0 && !PUBLICATION_DATE.test(parts[dateIndex])) dateIndex--;
	const date = dateIndex >= 0 ? parts.splice(dateIndex, 1)[0].replace(/[()]/g, "") : "";
	return { type, title: title.replace(/[\s,]+$/, ""), publisher: parts.join(", "), date, link };
}

function parsePublications(lines: string[]): Resume["publications"] {
	return publicationEntries(lines)
		.map((entry) => ({ id: newStringId(), ...parsePublication(entry) }))
		.filter((pub) => pub.title);
}

function nameCase(name: string): string {
	return /\p{Ll}/u.test(name) ? name : name.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase());
}

function withProtocol(url: string): string {
	return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

export function heuristicParse(text: string): Resume {
	const sections = splitSections(text);
	const headerText = sections.header.join("\n");
	const email = text.match(EMAIL)?.[0] ?? "";
	const phone = headerText.replace(EMAIL, "").match(PHONE)?.[0]?.trim() ?? "";
	const linkedIn = text.match(LINKEDIN)?.[0];
	const github = text.match(GITHUB)?.[0];
	// github.io pages are portfolios; github.com profiles are not.
	const portfolio = (headerText.match(URL) ?? []).find((u) => !/linkedin\.com/i.test(u) && !GITHUB.test(u)) ?? "";
	const nameLine =
		sections.header.find(
			(l) => !EMAIL.test(l) && !/\d{4}/.test(l) && !/linkedin|github|http/i.test(l) && /^[A-Za-z][A-Za-z.'\s-]{2,50}$/.test(l) && l.split(/\s+/).length <= 4,
		) ?? "";
	const [firstName, ...rest] = nameCase(nameLine).split(/\s+/);
	const headerParts = sections.header.flatMap((l) => l.split(/\s*[|•·]\s*/));
	const cityPart = headerParts.find((part) => !EMAIL.test(part) && /^[A-Za-z][A-Za-z\s]+,\s*[A-Za-z][A-Za-z\s]+$/.test(part));
	const [city, state] = cityPart ? cityPart.split(/\s*,\s*/) : ["", ""];

	return normaliseResume({
		personalDetails: {
			firstName: firstName ?? "",
			lastName: rest.join(" "),
			email,
			about: sections.summary.join(" "),
			address: { city, state },
			contactNumbers: { contactPhoneNumber: phone },
			additionalInfo: {
				linkedIn: linkedIn ? withProtocol(linkedIn) : "",
				github: github ? withProtocol(github) : "",
				portfolio,
			},
		},
		employmentInfo: parseExperience(sections.experience),
		education: parseEducation(sections.education),
		projects: parseProjects(sections.projects),
		skills: parseGroupedSkills(sections.skills).map(({ skill, group }) => ({ id: newNumericId(), skill, group })),
		publications: parsePublications(sections.publications),
	});
}

// ---------------------------------------------------------------------- LLM

const looseObject = z.record(z.string(), z.unknown());
const llmResumeSchema = z.object({
	firstName: z.string().catch(""),
	lastName: z.string().catch(""),
	email: z.string().catch(""),
	phone: z.string().catch(""),
	city: z.string().catch(""),
	state: z.string().catch(""),
	linkedIn: z.string().catch(""),
	github: z.string().catch(""),
	portfolio: z.string().catch(""),
	summary: z.string().catch(""),
	experience: z.array(looseObject).catch([]),
	education: z.array(looseObject).catch([]),
	projects: z.array(looseObject).catch([]),
	skills: z.array(z.string()).catch([]),
	publications: z.array(looseObject).catch([]),
});

const str = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const list = (value: unknown) => (Array.isArray(value) ? value.map(str).filter(Boolean) : typeof value === "string" ? value.split(",").map((s) => s.trim()).filter(Boolean) : []);
const bulletsOf = (value: unknown) => {
	const items = Array.isArray(value) ? value.map(str) : str(value).split(/\r?\n/);
	return items.map((l) => l.replace(BULLET, "").trim()).filter(Boolean).map((l) => `• ${l}`).join("\n");
};

const PARSE_PROMPT = (text: string) => `Extract this resume into JSON. Copy the candidate's wording; do not summarise, invent or improve anything.
Dates: use "YYYY-MM" or "YYYY". Use "present" for a current job's end date.

JSON shape:
{
  "firstName": "", "lastName": "", "email": "", "phone": "", "city": "", "state": "",
  "linkedIn": "", "github": "", "portfolio": "",
  "summary": "",
  "experience": [{ "jobTitle": "", "companyName": "", "employmentType": "full time|contract|internship", "startDate": "", "endDate": "", "skills": [""], "bullets": [""] }],
  "education": [{ "degree": "", "specialization": "", "institution": "", "startYear": "", "endYear": "", "grade": "" }],
  "projects": [{ "title": "", "bullets": [""], "technologies": [""], "liveLink": "", "repositoryLink": "" }],
  "skills": [""],
  "publications": [{ "type": "white paper|journal article|conference paper|…", "title": "", "publisher": "", "date": "", "link": "" }]
}

RESUME TEXT
${text.slice(0, 14000)}`;

function fromLlm(data: z.infer<typeof llmResumeSchema>): Resume {
	return normaliseResume({
		personalDetails: {
			firstName: nameCase(data.firstName),
			lastName: nameCase(data.lastName),
			email: data.email,
			about: data.summary,
			address: { city: data.city, state: data.state },
			contactNumbers: { contactPhoneNumber: data.phone },
			additionalInfo: {
				linkedIn: data.linkedIn ? withProtocol(data.linkedIn) : "",
				github: data.github ? withProtocol(data.github) : "",
				portfolio: data.portfolio ? withProtocol(data.portfolio) : "",
			},
		},
		employmentInfo: data.experience.map((e) => {
			const end = str(e.endDate);
			const current = !end || /present|current|now/i.test(end);
			return {
				id: newNumericId(),
				jobTitle: str(e.jobTitle),
				companyName: str(e.companyName),
				employmenttype: str(e.employmentType) || "full time",
				joiningDate: toIso(str(e.startDate)),
				currentEmployer: current,
				leavingDate: current ? toIsoDate(new Date()) : toIso(end),
				skills: uniqueSkills(list(e.skills)),
				jobProfile: bulletsOf(e.bullets),
			};
		}),
		education: data.education.map((e) => {
			const degree = str(e.degree);
			return {
				id: newNumericId(),
				education: /master|m\.?\s?tech|m\.?\s?sc|mca|mba/i.test(degree) ? "Masters/Post-Graduation" : /ph\.?\s?d|doctor/i.test(degree) ? "Doctorate/PhD" : "Graduation",
				course: degree,
				specialization: str(e.specialization),
				university: str(e.institution),
				startingYear: toIso(str(e.startYear)),
				graduationYear: toIso(str(e.endYear)),
				marks: str(e.grade),
				courseType: "full time",
				completed: "yes",
			};
		}),
		projects: data.projects.map((p) => ({
			id: newStringId(),
			projectTitle: str(p.title),
			projectAssociation: "self-project",
			projectStatus: "completed",
			projectDetails: bulletsOf(p.bullets),
			skillsUsed: uniqueSkills(list(p.technologies)),
			liveLink: str(p.liveLink),
			repositoryLink: str(p.repositoryLink),
		})),
		skills: uniqueSkills(data.skills).map((skill) => ({ id: newNumericId(), skill })),
		publications: data.publications.map((p) => ({
			id: newStringId(),
			type: str(p.type),
			title: str(p.title).replace(/^[“"]|[”"]$/g, ""),
			publisher: str(p.publisher),
			date: str(p.date),
			link: str(p.link),
		})),
	});
}

/** Fill blanks in `primary` from `fallback` (contact fields the model skipped). */
function fillContactGaps(primary: Resume, fallback: Resume): Resume {
	const p = primary.personalDetails;
	const f = fallback.personalDetails;
	p.firstName ||= f.firstName;
	p.lastName ||= f.lastName;
	p.email ||= f.email;
	p.contactNumbers.contactPhoneNumber ||= f.contactNumbers.contactPhoneNumber;
	p.additionalInfo.linkedIn ||= f.additionalInfo.linkedIn;
	p.additionalInfo.github ||= f.additionalInfo.github;
	p.additionalInfo.portfolio ||= f.additionalInfo.portfolio;
	p.address.city ||= f.address.city;
	// The CV's own skill groups ("Languages & UI") beat the model's flat list.
	if (!primary.skills.length || fallback.skills.some((s) => s.group)) primary.skills = fallback.skills;
	if (!primary.publications.length) primary.publications = fallback.publications;
	return primary;
}

export interface ParseResult {
	resume: Resume;
	parser: "ai" | "rules";
	aiError?: string;
}

export async function parseResumeText(text: string, llm?: LlmClient): Promise<ParseResult> {
	const heuristic = heuristicParse(text);
	if (!llm) return { resume: heuristic, parser: "rules" };
	const status = await llm.status();
	if (!status.available) return { resume: heuristic, parser: "rules", aiError: status.reason };
	try {
		const data = await llm.json({
			system: "You convert resumes into structured JSON. Reply with a single JSON object and nothing else.",
			prompt: PARSE_PROMPT(text),
			schema: llmResumeSchema,
			maxTokens: 4000,
		});
		const resume = fillContactGaps(fromLlm(data), heuristic);
		// A model that returned almost nothing is worse than the heuristic result.
		if (!resume.employmentInfo.length && !resume.education.length && !resume.skills.length) {
			return { resume: heuristic, parser: "rules", aiError: "The model returned an empty resume" };
		}
		return { resume, parser: "ai" };
	} catch (err) {
		return { resume: heuristic, parser: "rules", aiError: (err as Error).message };
	}
}
