import { makeLayoutPdf, type PdfRun } from "./fixtures.ts";

/**
 * A designed one-column CV like many exported from Word or Google Docs: letter-spaced
 * headings, "Company | Title" with dates on the right, bullet signs drawn apart
 * from their words, a skills table, profile links behind words, and every bullet
 * stored after everything else (so storage order is not reading order).
 */
export function designedCvPdf(): Buffer {
	const runs: PdfRun[] = [
		{ text: "PRIYA NAIR", x: 240, y: 740, size: 20, bold: true },
		{ text: "Pune, Maharashtra | priya@example.com | LinkedIn | GitHub", x: 150, y: 720, size: 9 },
		{ text: "WORK EXPERIENCE", x: 50, y: 690, size: 11, bold: true, spacing: 2.5 },
		{ text: "Insight Co", x: 50, y: 670, bold: true },
		{ text: "| Data Analyst", x: 110, y: 670 },
		{ text: "Mar 2022 – Present", x: 470, y: 670, bold: true },
		{ text: "Acme Retail", x: 50, y: 615, bold: true },
		{ text: "| Junior Analyst", x: 118, y: 615 },
		{ text: "Jun 2020 – Feb 2022", x: 465, y: 615, bold: true },
		{ text: "TECHNICAL SKILLS", x: 50, y: 580, size: 11, bold: true, spacing: 2.5 },
		{ text: "Languages & Tools", x: 50, y: 565, bold: true },
		{ text: "Python, SQL, Power BI, AWS (S3, Athena), CI/CD", x: 160, y: 565 },
		{ text: "Data", x: 50, y: 553, bold: true },
		{ text: "Pandas, Airflow", x: 160, y: 553 },
		{ text: "Cloud & Ops", x: 50, y: 541, bold: true },
		{ text: "Docker, GitHub, Git", x: 160, y: 541 },
		{ text: "EDUCATION & PUBLICATIONS", x: 50, y: 515, size: 11, bold: true, spacing: 2.5 },
		{ text: "B.Tech in Computer Science", x: 50, y: 500, bold: true },
		{ text: "| Pune Institute of Technology", x: 190, y: 500 },
		{ text: "2016 – 2020", x: 500, y: 500, bold: true },
		{ text: "Paper: Forecasting demand with open data, Journal of Data, 2023.", x: 50, y: 487 },
		// The bullets, stored last.
		{ text: "•", x: 55, y: 656 },
		{ text: "Built SQL dashboards for the finance team that cut the month-end", x: 65, y: 656 },
		{ text: "reporting time by 40%.", x: 65, y: 644 },
		{ text: "•", x: 55, y: 632 },
		{ text: "Automated data quality checks.", x: 65, y: 632 },
		{ text: "•", x: 55, y: 601 },
		{ text: "Cleaned sales data for weekly reports.", x: 65, y: 601 },
	];
	return makeLayoutPdf(runs, [
		{ url: "https://www.linkedin.com/in/priya-nair-data/", rect: [290, 717, 330, 728] },
		{ url: "https://github.com/priyanair", rect: [338, 717, 370, 728] },
	]);
}

/** A two-column CV: skills and education in a left sidebar, stored line by line across both columns. */
export function sidebarCvPdf(): Buffer {
	const left: Array<[string, number]> = [
		["SKILLS", 700], ["Python", 686], ["SQL", 672], ["Excel", 658], ["Tableau", 644],
		["EDUCATION", 616], ["B.Sc Statistics", 602], ["Delhi University", 588], ["2015 – 2018", 574],
	];
	const right: Array<[string, number, number?]> = [
		["EXPERIENCE", 700], ["Data Analyst | Zeta Labs", 686], ["Jan 2020 – Present", 686, 470],
		["• Built churn models in Python", 672], ["• Cut reporting costs by 10%", 658], ["• Ran weekly A/B test reviews", 644],
		["Analyst | Beta Corp", 616], ["Jun 2018 – Dec 2019", 616, 465], ["• Wrote SQL reports for sales", 602], ["• Kept the KPI dashboard current", 588],
	];
	const runs: PdfRun[] = [{ text: "ROHAN DAS", x: 150, y: 750, size: 22, bold: true }];
	// Stored row by row across both columns, so neither storage order nor a plain
	// top-to-bottom sort keeps the columns apart.
	for (const y of [700, 686, 672, 658, 644, 616, 602, 588, 574]) {
		for (const [text, ly] of left) if (ly === y) runs.push({ text, x: 40, y, bold: /^[A-Z]+$/.test(text) });
		for (const [text, ry, x] of right) if (ry === y) runs.push({ text, x: x ?? 230, y, bold: /^[A-Z]+$/.test(text) });
	}
	return makeLayoutPdf(runs);
}
