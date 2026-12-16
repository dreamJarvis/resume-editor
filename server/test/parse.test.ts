import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpError } from "../src/http.ts";
import { extractText, fileKind, heuristicParse, parseResumeText } from "../src/resume/parse.ts";
import { fakeLlm, makePdf, SAMPLE_CV_TEXT } from "./fixtures.ts";
import { designedCvPdf, sidebarCvPdf } from "./layoutPdfs.ts";


describe("file handling", () => {
	it("recognises files by type or extension", () => {
		assert.equal(fileKind("application/pdf", "cv"), "pdf");
		assert.equal(fileKind("application/octet-stream", "CV.DOCX"), "docx");
		assert.equal(fileKind("image/png", "cv.png"), null);
	});

	it("extracts text from a PDF", async () => {
		const text = await extractText(
			makePdf(["Priya Nair", "priya@example.com", "Experience", "Data Analyst, Insight Co", "Mar 2022 - Present", "- Built SQL dashboards for finance"]),
			"pdf",
		);
		assert.equal(text, "Priya Nair\npriya@example.com\nExperience\nData Analyst, Insight Co\nMar 2022 - Present\n- Built SQL dashboards for finance");
		const resume = heuristicParse(text);
		assert.equal(resume.personalDetails.email, "priya@example.com");
		assert.equal(resume.employmentInfo[0]?.jobTitle, "Data Analyst");
		assert.equal(resume.employmentInfo[0]?.joiningDate, "2022-03-01");
		assert.equal(resume.employmentInfo[0]?.jobProfile, "• Built SQL dashboards for finance");
	});

	it("rejects files that are not what they claim to be", async () => {
		await assert.rejects(extractText(Buffer.from("hello, this is not a pdf at all, just some text pretending"), "pdf"), (err: unknown) => {
			return err instanceof HttpError && err.code === "UNREADABLE_FILE";
		});
	});

	it("rejects files with no text", async () => {
		await assert.rejects(extractText(Buffer.from("   \n  "), "txt"), (err: unknown) => err instanceof HttpError && err.code === "NO_TEXT");
	});
});

describe("designed PDF layouts", () => {
	it("reads a CV whose text is stored out of order, with spaced-out headings and links behind words", async () => {
		const text = await extractText(designedCvPdf(), "pdf");
		// Bullets come back under their job, whole, though the file stores them last and wrapped.
		assert.match(text, /Insight Co \| Data Analyst {2}Mar 2022 – Present\n• Built SQL dashboards for the finance team that cut the month-end reporting time by 40%\.\n• Automated/);
		const resume = heuristicParse(text);
		const p = resume.personalDetails;
		assert.deepEqual([p.firstName, p.lastName], ["Priya", "Nair"]);
		assert.equal(p.additionalInfo.linkedIn, "https://www.linkedin.com/in/priya-nair-data/");
		assert.equal(p.additionalInfo.github, "https://github.com/priyanair");

		assert.deepEqual(
			resume.employmentInfo.map((j) => [j.jobTitle, j.companyName, j.joiningDate, j.currentEmployer]),
			[
				["Data Analyst", "Insight Co", "2022-03-01", true],
				["Junior Analyst", "Acme Retail", "2020-06-01", false],
			],
		);
		assert.equal(
			resume.employmentInfo[0].jobProfile,
			"• Built SQL dashboards for the finance team that cut the month-end reporting time by 40%.\n• Automated data quality checks.",
		);
		// Group labels are dropped; brackets and "CI/CD" stay whole; GitHub stays GitHub.
		assert.deepEqual(
			resume.skills.map((s) => s.skill),
			["Python", "SQL", "Power BI", "AWS (S3, Athena)", "CI/CD", "Pandas", "Airflow", "Docker", "GitHub", "Git"],
		);
		assert.deepEqual(
			[...new Set(resume.skills.map((s) => s.group))],
			["Languages & Tools", "Data", "Cloud & Ops"],
		);
		// "Education & Publications" is the education section; the 2023 paper is not a graduation year.
		const [edu] = resume.education;
		assert.deepEqual(
			[edu.course, edu.specialization, edu.university, edu.startingYear, edu.graduationYear],
			["B.Tech", "Computer Science", "Pune Institute of Technology", "2016-01-01", "2020-01-01"],
		);
		// …and the paper listed there becomes a publication.
		assert.equal(resume.education.length, 1);
		assert.deepEqual(
			resume.publications.map(({ type, title, publisher, date }) => [type, title, publisher, date]),
			[["Paper", "Forecasting demand with open data", "Journal of Data", "2023"]],
		);
	});

	it("reads a sidebar layout one column at a time", async () => {
		const text = await extractText(sidebarCvPdf(), "pdf");
		assert.match(text, /^ROHAN DAS\nSKILLS\nPython\nSQL\nExcel\nTableau\nEDUCATION\n/);
		const resume = heuristicParse(text);
		assert.deepEqual(resume.skills.map((s) => s.skill), ["Python", "SQL", "Excel", "Tableau"]);
		assert.deepEqual(
			resume.employmentInfo.map((j) => [j.jobTitle, j.companyName, j.jobProfile.split("\n").length]),
			[
				["Data Analyst", "Zeta Labs", 3],
				["Analyst", "Beta Corp", 2],
			],
		);
		assert.equal(resume.education[0]?.university, "Delhi University");
	});

	it("joins wrapped bullets and reads spaced-out headings in plain text too", () => {
		const resume = heuristicParse(
			[
				"Asha Rao",
				"E X P E R I E N C E",
				"Data Analyst | Insight Co",
				"Mar 2022 - Present",
				"• Built SQL dashboards for the finance team and",
				"reduced reporting time by 40%",
				"• Automated checks",
				"S K I L L S",
				"Java, Go",
			].join("\n"),
		);
		assert.equal(resume.employmentInfo[0]?.jobProfile, "• Built SQL dashboards for the finance team and reduced reporting time by 40%\n• Automated checks");
		assert.deepEqual(resume.skills.map((s) => s.skill), ["Java", "Go"]);
	});
});

describe("heuristicParse", () => {
	const resume = heuristicParse(SAMPLE_CV_TEXT);

	it("reads contact details", () => {
		const p = resume.personalDetails;
		assert.equal(p.firstName, "Rahul");
		assert.equal(p.lastName, "Sharma");
		assert.equal(p.email, "rahul.sharma@example.com");
		assert.equal(p.contactNumbers.contactPhoneNumber, "+91 99000 11122");
		assert.equal(p.address.city, "Pune");
		assert.equal(p.additionalInfo.linkedIn, "https://linkedin.com/in/rahul-sharma-dev");
		assert.equal(p.additionalInfo.github, "https://github.com/rahulsharma");
		assert.match(p.about, /^Backend engineer with five years/);
	});

	it("reads jobs with titles, companies, dates and bullets", () => {
		assert.equal(resume.employmentInfo.length, 2);
		const [current, previous] = resume.employmentInfo;
		assert.equal(current.jobTitle, "Senior Software Engineer");
		assert.equal(current.companyName, "PayFast");
		assert.equal(current.joiningDate, "2023-01-01");
		assert.equal(current.currentEmployer, true);
		assert.equal(current.jobProfile, "• Designed a ledger service handling 2M transactions a day\n• Led migration of 12 services to Kubernetes");
		assert.equal(previous.jobTitle, "Software Engineer");
		assert.equal(previous.companyName, "CodeWorks");
		assert.equal(previous.joiningDate, "2019-06-01");
		assert.equal(previous.leavingDate, "2022-12-01");
	});

	it("reads education, skills and projects", () => {
		assert.equal(resume.education.length, 1);
		const edu = resume.education[0];
		assert.equal(edu.course, "B.E. Computer Engineering");
		assert.equal(edu.university, "University of Pune");
		assert.equal(edu.startingYear, "2015-01-01");
		assert.equal(edu.graduationYear, "2019-01-01");
		assert.equal(edu.marks, "8.1");

		assert.deepEqual(
			resume.skills.map((s) => s.skill),
			["Java", "Python", "SQL", "Spring Boot", "Kafka", "Docker", "Kubernetes", "AWS"],
		);

		assert.equal(resume.projects.length, 1);
		const project = resume.projects[0];
		assert.equal(project.projectTitle, "Expense Tracker");
		assert.equal(project.projectDetails, "• Personal finance app with monthly budget alerts");
		assert.deepEqual(project.skillsUsed, ["Kotlin", "Firebase"]);
		assert.equal(project.repositoryLink, "https://github.com/rahulsharma/expense-tracker");
	});
});

describe("publications", () => {
	it("takes papers out of an Education & Publications section, joining a title wrapped over two lines", () => {
		const resume = heuristicParse(
			[
				"Kavya Menon",
				"EDUCATION & PUBLICATIONS",
				"B.E., Computer Science | Anna University, India  2017 – 2021",
				"White paper: “Rethinking Warehouse Replenishment: A Probabilistic Demand Forecasting Framework for Regional",
				"Retail Networks”, IJSCM Journal, 2024.",
			].join("\n"),
		);
		assert.deepEqual(
			resume.education.map((e) => [e.course, e.specialization, e.university, e.graduationYear]),
			[["B.E.", "Computer Science", "Anna University", "2021-01-01"]],
		);
		assert.deepEqual(
			resume.publications.map(({ type, title, publisher, date, link }) => ({ type, title, publisher, date, link })),
			[
				{
					type: "White paper",
					title: "Rethinking Warehouse Replenishment: A Probabilistic Demand Forecasting Framework for Regional Retail Networks",
					publisher: "IJSCM Journal",
					date: "2024",
					link: "",
				},
			],
		);
	});

	it("reads a Publications section in the common styles", () => {
		const resume = heuristicParse(
			[
				"Asha Rao",
				"PUBLICATIONS",
				"• Journal article: \"Scaling React apps\", ACM Queue, Mar 2023, https://queue.acm.org/scaling",
				"• Building offline-first PWAs, Medium, 2022",
				"• Patent: Method for reading CVs (US 12,345,678), 2021",
				"• Rao, A. and Iyer, K. (2020). Faster parsers for messy text. IEEE Access",
				"SKILLS",
				"Java",
			].join("\n"),
		);
		assert.deepEqual(
			resume.publications.map(({ type, title, publisher, date, link }) => [type, title, publisher, date, link]),
			[
				["Journal article", "Scaling React apps", "ACM Queue", "Mar 2023", "https://queue.acm.org/scaling"],
				["", "Building offline-first PWAs", "Medium", "2022", ""],
				["Patent", "Method for reading CVs (US 12,345,678)", "", "2021", ""],
				["", "Faster parsers for messy text", "IEEE Access", "2020", ""],
			],
		);
		assert.deepEqual(resume.skills.map((s) => s.skill), ["Java"]);
	});

	it("keeps the model's publications, or the CV's when the model lists none", async () => {
		const model = (publications: unknown[]) =>
			fakeLlm(() => ({ firstName: "Rahul", skills: ["Java"], publications }));
		const cv = `${SAMPLE_CV_TEXT}\nPublications\nPaper: “Ledgers at scale”, VLDB, 2022`;

		const fromModel = await parseResumeText(cv, model([{ type: "Conference paper", title: "“Ledgers at scale”", publisher: "VLDB", date: 2022 }]));
		assert.deepEqual(
			fromModel.resume.publications.map(({ type, title, date }) => [type, title, date]),
			[["Conference paper", "Ledgers at scale", "2022"]],
		);
		const fromRules = await parseResumeText(cv, model([]));
		assert.deepEqual(fromRules.resume.publications.map((p) => p.title), ["Ledgers at scale"]);
	});
});

describe("parseResumeText", () => {
	it("uses the model's structure and fills contact gaps from the heuristics", async () => {
		const llm = fakeLlm(() => ({
			firstName: "Rahul",
			lastName: "Sharma",
			email: "",
			summary: "Backend engineer.",
			experience: [
				{ jobTitle: "Senior Software Engineer", companyName: "PayFast", startDate: "2023-01", endDate: "present", skills: ["java", "kubernetes"], bullets: ["Designed a ledger service"] },
			],
			education: [{ degree: "B.E. Computer Engineering", institution: "University of Pune", endYear: 2019 }],
			skills: ["Java", "Spring Boot"],
		}));
		const result = await parseResumeText(SAMPLE_CV_TEXT, llm);
		assert.equal(result.parser, "ai");
		assert.equal(result.resume.personalDetails.email, "rahul.sharma@example.com");
		assert.equal(result.resume.employmentInfo[0].currentEmployer, true);
		assert.equal(result.resume.employmentInfo[0].joiningDate, "2023-01-01");
		assert.deepEqual(result.resume.employmentInfo[0].skills, ["Java", "Kubernetes"]);
		assert.equal(result.resume.employmentInfo[0].jobProfile, "• Designed a ledger service");
		assert.equal(result.resume.education[0].graduationYear, "2019-01-01");
	});

	it("falls back to the heuristic parser when the model fails", async () => {
		const result = await parseResumeText(SAMPLE_CV_TEXT, fakeLlm(() => new Error("connection refused")));
		assert.equal(result.parser, "rules");
		assert.equal(result.aiError, "connection refused");
		assert.equal(result.resume.employmentInfo.length, 2);
	});
});
