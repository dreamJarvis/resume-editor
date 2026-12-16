import type { AppConfig } from "../src/config.ts";
import type { JsonRequest, LlmClient, LlmStatus } from "../src/llm/client.ts";
import { normaliseResume, type Resume } from "../src/resume/schema.ts";

export const NOW = new Date("2026-12-01T00:00:00Z");

/** A reasonable but imperfect resume: paragraph descriptions, weak verbs, skills missing from the Skills section. */
export function sampleResume(): Resume {
	return normaliseResume({
		personalDetails: {
			firstName: "Asha",
			lastName: "Verma",
			email: "asha@example.com",
			about: "",
			address: { city: "Bengaluru", state: "Karnataka" },
			contactNumbers: { contactPhoneNumber: "+91 98450 12345" },
			additionalInfo: { linkedIn: "", github: "", portfolio: "" },
		},
		employmentInfo: [
			{
				id: 101,
				jobTitle: "Frontend Developer",
				companyName: "Acme Retail",
				joiningDate: "2022-01-01",
				currentEmployer: true,
				skills: ["React", "TypeScript", "Redux"],
				jobProfile:
					"Responsible for the checkout UI built in React. Worked on performance improvements that cut page load time by 40%. I mentored two junior developers.",
			},
			{
				id: 102,
				jobTitle: "Software Engineer Intern",
				companyName: "Bright Labs",
				joiningDate: "2021-01-01",
				leavingDate: "2021-07-01",
				skills: ["JavaScript", "Node.js"],
				jobProfile: "• Built internal dashboards with Node.js\n• Helped with code reviews",
			},
		],
		projects: [
			{
				id: "p1",
				projectTitle: "Resume Builder",
				projectDetails: "An ATS friendly resume builder with PDF export and drag and drop sections for students.",
				skillsUsed: ["React", "Tailwind CSS"],
				repositoryLink: "https://github.com/asha/resume-builder",
			},
		],
		education: [
			{ id: 201, course: "B.Tech", specialization: "Computer Science", university: "PES University", startingYear: "2017-01-01", graduationYear: "2021-01-01" },
		],
		skills: [
			{ id: 1, skill: "JavaScript" },
			{ id: 2, skill: "HTML" },
			{ id: 3, skill: "CSS" },
		],
	});
}

export const SAMPLE_CV_TEXT = `Rahul Sharma
rahul.sharma@example.com | +91 99000 11122 | Pune, Maharashtra
linkedin.com/in/rahul-sharma-dev | github.com/rahulsharma

Summary
Backend engineer with five years of experience building payment APIs in Java and Spring Boot.

Experience
Senior Software Engineer | PayFast
Jan 2023 - Present
• Designed a ledger service handling 2M transactions a day
• Led migration of 12 services to Kubernetes

Software Engineer, CodeWorks
Jun 2019 - Dec 2022
• Built REST APIs in Java and Spring Boot
• Reduced report generation time by 60% with PostgreSQL indexing

Education
B.E. Computer Engineering
University of Pune, 2015 - 2019, 8.1 CGPA

Skills
Languages: Java, Python, SQL
Frameworks: Spring Boot, Kafka, Docker, Kubernetes, AWS

Projects
Expense Tracker
• Personal finance app with monthly budget alerts
Tech: Kotlin, Firebase
https://github.com/rahulsharma/expense-tracker
`;

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
	return {
		port: 0,
		corsOrigins: ["http://localhost:3000"],
		jwtSecret: "test-secret",
		database: { location: ":memory:", authToken: "" },
		trustProxy: false,
		freeDailyAiLimit: 10,
		ownLlm: { enabled: true, allowPrivateHosts: false },
		llm: {
			provider: "none",
			model: "test-model",
			ollamaBaseUrl: "http://127.0.0.1:1",
			baseUrl: "",
			apiKey: "",
			timeoutMs: 2000,
			numCtx: 8192,
			metered: true,
		},
		jobs: {
			country: "in",
			enableHimalayas: false,
			himalayasApiKey: "",
			enableRemotive: false,
			adzunaAppId: "",
			adzunaAppKey: "",
			joobleApiKey: "",
			jsearchApiKey: "",
		},
		...overrides,
	};
}

/** An LLM stand-in that answers from a function, so tests control the model's output. */
export function fakeLlm(answer: (req: JsonRequest<unknown>) => unknown, status: Partial<LlmStatus> = {}): LlmClient & { calls: JsonRequest<unknown>[] } {
	const calls: JsonRequest<unknown>[] = [];
	return {
		provider: "ollama",
		model: "fake-model",
		calls,
		async status() {
			return { provider: "ollama", model: "fake-model", available: true, ...status };
		},
		async json<T>(req: JsonRequest<T>): Promise<T> {
			calls.push(req as JsonRequest<unknown>);
			const raw = answer(req as JsonRequest<unknown>);
			if (raw instanceof Error) throw raw;
			return req.schema.parse(raw);
		},
	};
}

/** Write numbered PDF objects (the first is the catalog) into a file with a valid cross-reference table. */
function pdfFile(objects: string[]): Buffer {
	let pdf = "%PDF-1.4\n";
	const offsets: number[] = [];
	objects.forEach((obj, i) => {
		offsets.push(Buffer.byteLength(pdf, "latin1"));
		pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
	});
	const xref = Buffer.byteLength(pdf, "latin1");
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(pdf, "latin1");
}

/** A minimal one-page PDF with real text objects. */
export function makePdf(lines: string[]): Buffer {
	const escape = (s: string) => s.replace(/[\\()]/g, (m) => `\\${m}`);
	const content = ["BT", "/F1 11 Tf", "14 TL", "50 780 Td", ...lines.map((l) => `(${escape(l)}) '`), "ET"].join("\n");
	return pdfFile([
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	]);
}

export interface PdfRun {
	text: string;
	x: number;
	y: number;
	size?: number;
	bold?: boolean;
	/** Extra space between letters (Tc), as designed headings use. */
	spacing?: number;
}

export interface PdfLink {
	url: string;
	rect: [number, number, number, number];
}

/**
 * A one-page PDF that places every piece of text itself, stored in the order
 * given (which need not be reading order), with optional clickable links.
 */
export function makeLayoutPdf(runs: PdfRun[], links: PdfLink[] = []): Buffer {
	const winAnsi: Record<string, number> = { "•": 0x95, "–": 0x96, "—": 0x97, "“": 0x93, "”": 0x94 };
	const encode = (text: string) =>
		[...text]
			.map((ch) => {
				const code = winAnsi[ch] ?? ch.charCodeAt(0);
				if (code > 255) throw new Error(`makeLayoutPdf cannot encode ${ch}`);
				return code < 32 || code > 126 || "\\()".includes(ch) ? `\\${code.toString(8).padStart(3, "0")}` : ch;
			})
			.join("");
	const content = runs
		.map((r) => `BT /${r.bold ? "F2" : "F1"} ${r.size ?? 10} Tf ${r.spacing ?? 0} Tc 1 0 0 1 ${r.x} ${r.y} Tm (${encode(r.text)}) Tj ET`)
		.join("\n");
	const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
	const annots = links.map((_, i) => `${7 + i} 0 R`).join(" ");
	return pdfFile([
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Annots [${annots}] >>`,
		`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
		font("Helvetica"),
		font("Helvetica-Bold"),
		...links.map((l) => `<< /Type /Annot /Subtype /Link /Rect [${l.rect.join(" ")}] /Border [0 0 0] /A << /S /URI /URI (${l.url}) >> >>`),
	]);
}
