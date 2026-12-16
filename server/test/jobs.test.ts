import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSiteSearches, slugify } from "../src/jobs/links.ts";
import { requiredYears, scoreJobMatch } from "../src/jobs/match.ts";
import { ruleProfile } from "../src/jobs/profile.ts";
import { mixSites, recommendJobs } from "../src/jobs/recommend.ts";
import { himalayasSource, jsearchSource, remotiveSource, safeUrl, type JobListing, type JobSource } from "../src/jobs/sources.ts";
import { allResumeSkills } from "../src/resume/text.ts";
import { NOW, sampleResume } from "./fixtures.ts";

describe("job-board links", () => {
	it("builds each site's search URL format for India", () => {
		const searches = buildSiteSearches({ role: "React Developer", family: "frontend", location: "Bengaluru", country: "in", yearsOfExperience: 4.6 });
		const byId = Object.fromEntries(searches.map((s) => [s.siteId, s.url]));
		assert.equal(byId.naukri, "https://www.naukri.com/react-developer-jobs-in-bengaluru?k=React+Developer&l=Bengaluru&experience=4");
		assert.equal(byId.foundit, "https://www.foundit.in/search/react-developer-jobs-in-bengaluru");
		assert.equal(byId.hirist, "https://www.hirist.tech/k/react-developer-jobs");
		assert.equal(byId.indeed, "https://in.indeed.com/jobs?q=React%20Developer&l=Bengaluru");
		assert.equal(byId.linkedin, "https://www.linkedin.com/jobs/search/?keywords=React%20Developer&location=Bengaluru");
		assert.equal(byId.wellfound, "https://wellfound.com/role/l/frontend-engineer/bengaluru");
	});

	it("leaves out India-only boards elsewhere", () => {
		const ids = buildSiteSearches({ role: "Data Engineer", country: "us", remote: true }).map((s) => s.siteId);
		assert.deepEqual(ids, ["indeed", "linkedin", "wellfound"]);
	});

	it("slugifies symbols readably", () => {
		assert.equal(slugify("C++ / C# Developer"), "c-plus-plus-c-sharp-developer");
		assert.equal(slugify("Node.js Developer"), "node-js-developer");
	});
});

describe("career profile", () => {
	it("derives years, seniority and target roles from the resume", () => {
		const profile = ruleProfile(sampleResume(), NOW);
		assert.equal(profile.yearsOfExperience, 5.4);
		assert.equal(profile.seniority, "mid");
		assert.equal(profile.roles[0].title, "Frontend Developer");
		assert.equal(profile.roles[0].family, "frontend");
		assert.ok(profile.roles.every((r) => r.fit > 0 && r.fit <= 1));
		assert.ok(profile.topSkills.includes("React"));
	});
});

describe("match probability", () => {
	const resume = sampleResume();
	const candidate = { profile: ruleProfile(resume, NOW), skills: allResumeSkills(resume), atsScore: 70 };

	it("ranks a close match above a poor one", () => {
		const close = scoreJobMatch(
			{ title: "Frontend Engineer", description: "React, TypeScript, Redux and JavaScript. 3+ years of experience.", remote: true },
			candidate,
		);
		const poor = scoreJobMatch(
			{ title: "Senior Data Engineer", description: "Spark, Airflow, Snowflake, Kafka. 8+ years of experience." },
			candidate,
		);
		assert.ok(close.probability >= 65, `close ${close.probability}`);
		assert.equal(close.label, "High");
		assert.ok(poor.probability < 30, `poor ${poor.probability}`);
		assert.equal(poor.label, "Low");
		assert.deepEqual(close.missingSkills, []);
		assert.deepEqual(poor.missingSkills.sort(), ["Airflow", "Kafka", "Snowflake", "Spark"]);
		assert.ok(poor.reasons.some((r) => r.includes("8+ years")));
	});

	it("stays within 3–92%", () => {
		const best = scoreJobMatch({ title: "Frontend Developer", description: "React JavaScript TypeScript Redux", remote: true }, { ...candidate, atsScore: 100 });
		const worst = scoreJobMatch({ title: "Chief Financial Officer", description: "15+ years in Excel modelling" }, { ...candidate, atsScore: 0 });
		assert.ok(best.probability <= 92);
		assert.ok(worst.probability >= 3);
	});

	it("reads required years", () => {
		assert.equal(requiredYears("Minimum 5 years of experience"), 5);
		assert.equal(requiredYears("3-5 yrs"), 3);
		assert.equal(requiredYears("4+ years"), 4);
		assert.equal(requiredYears("no experience needed"), null);
	});
});

describe("sources", () => {
	it("maps Remotive results and drops unsafe links", async () => {
		const fakeFetch = (async () =>
			new Response(
				JSON.stringify({
					jobs: [
						{ id: 1, url: "https://remotive.com/remote-jobs/1", title: "React Developer", company_name: "Acme", candidate_required_location: "India", description: "<p>React &amp; <b>TypeScript</b></p>", tags: ["react"] },
						{ id: 2, url: "javascript:alert(1)", title: "Bad", company_name: "Evil", description: "" },
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;
		const jobs = await remotiveSource(fakeFetch).search({ keywords: "react", country: "in" });
		assert.equal(jobs.length, 1);
		assert.equal(jobs[0].description, "React & TypeScript");
		assert.equal(jobs[0].remote, true);
		assert.equal(safeUrl("javascript:alert(1)"), null);
	});

	it("asks Himalayas for jobs open to the country, without AI-training gigs, and applies through its link", async () => {
		const asked: string[] = [];
		const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
			asked.push(String(url));
			assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer hk_test");
			return new Response(
				JSON.stringify({
					jobs: [
						{
							guid: "https://himalayas.app/companies/acme/jobs/react-dev",
							title: "React Developer",
							companyName: "Acme",
							locationRestrictions: ["India", "Nepal"],
							applicationLink: "https://himalayas.app/companies/acme/jobs/react-dev?utm_source=api",
							pubDate: 1797000000,
							minSalary: 1200000,
							maxSalary: 1800000,
							currency: "INR",
							description: "<p>React &amp; TypeScript</p>",
							categories: ["Software-Engineer"],
							seniority: ["Mid-level"],
						},
						{ guid: "x", title: "Bad", applicationLink: "javascript:alert(1)" },
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;
		const jobs = await himalayasSource("hk_test", fakeFetch).search({ keywords: "react developer", country: "in" });
		const query = new URL(asked[0]).searchParams;
		assert.deepEqual([query.get("q"), query.get("country"), query.get("ai_training")], ["react developer", "IN", "hide"]);
		assert.equal(jobs.length, 1);
		assert.equal(jobs[0].url, "https://himalayas.app/companies/acme/jobs/react-dev?utm_source=api");
		assert.equal(jobs[0].location, "Remote (India, Nepal)");
		assert.equal(jobs[0].remote, true);
		assert.equal(jobs[0].salary, "INR 12,00,000 – 18,00,000");
		assert.deepEqual(jobs[0].tags, ["Software Engineer", "Mid level"]);
	});

	it("asks JSearch (Google for Jobs) and shows the site each job was posted on", async () => {
		const asked: Array<{ url: string; headers: Headers }> = [];
		const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
			asked.push({ url: String(url), headers: new Headers(init?.headers) });
			return new Response(
				JSON.stringify({
					status: "OK",
					data: [
						{
							job_id: "abc123",
							job_title: "Frontend Developer",
							employer_name: "Shop Inc",
							job_publisher: "LinkedIn",
							job_apply_link: "https://www.linkedin.com/jobs/view/123",
							job_is_remote: false,
							job_city: "Bengaluru",
							job_state: "Karnataka",
							job_country: "IN",
							job_posted_at_timestamp: 1797000000,
							job_min_salary: 1200000,
							job_max_salary: 1800000,
							job_salary_currency: "INR",
							job_salary_period: "YEAR",
							job_employment_type: "FULLTIME",
							job_description: "React, TypeScript and Redux.",
						},
						{ job_id: "x", job_title: "Bad", job_apply_link: "javascript:alert(1)" },
						{ job_id: "r", job_title: "React Engineer", employer_name: "Remote Co", job_publisher: "Naukri.com", job_is_remote: true, job_google_link: "https://www.google.com/search?q=r" },
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;
		const jobs = await jsearchSource("rapid-key", fakeFetch).search({ keywords: "Frontend Developer", location: "Bengaluru", country: "in" });
		const { url, headers } = asked[0];
		assert.equal(new URL(url).host, "jsearch.p.rapidapi.com");
		const query = new URL(url).searchParams;
		assert.deepEqual([query.get("query"), query.get("country"), query.get("date_posted")], ["Frontend Developer in Bengaluru", "in", "month"]);
		assert.equal(headers.get("X-RapidAPI-Key"), "rapid-key");
		assert.equal(headers.get("X-RapidAPI-Host"), "jsearch.p.rapidapi.com");

		assert.deepEqual(
			jobs.map((j) => [j.title, j.publisher, j.url, j.location, j.remote]),
			[
				["Frontend Developer", "LinkedIn", "https://www.linkedin.com/jobs/view/123", "Bengaluru, Karnataka, IN", false],
				["React Engineer", "Naukri.com", "https://www.google.com/search?q=r", "Remote", true],
			],
		);
		assert.equal(jobs[0].source, "JSearch");
		assert.equal(jobs[0].salary, "INR 12,00,000 – 18,00,000 a year");
		assert.deepEqual(jobs[0].tags, ["fulltime"]);
	});

	it("keeps any one site from filling the list while others have matches", () => {
		type Ranked = Parameters<typeof mixSites>[0][number];
		const listing = (id: string, site: string, probability: number) => ({ id, publisher: site, source: "API", match: { probability } }) as unknown as Ranked;
		const ranked = [
			...Array.from({ length: 8 }, (_, i) => listing(`h${i}`, "Himalayas", 90 - i)),
			listing("l1", "LinkedIn", 70),
			listing("n1", "Naukri.com", 60),
		];
		// At most 40% from one site: 2 of 4.
		assert.deepEqual(mixSites(ranked, 4).map((j) => j.id), ["h0", "h1", "l1", "n1"]);
		// Room left once every site is in: the best of the rest fill it, still best first.
		assert.deepEqual(mixSites(ranked, 6).map((j) => j.id), ["h0", "h1", "h2", "h3", "l1", "n1"]);
		// Only one site had matches: it fills the list.
		assert.equal(mixSites(ranked.slice(0, 8), 5).length, 5);
	});

	it("combines sources, de-duplicates, ranks and reports failures", async () => {
		const job = (id: string, title: string, description: string, extra: Partial<JobListing> = {}): JobListing => ({
			id,
			title,
			company: `Co ${id}`,
			location: "Bengaluru",
			remote: false,
			url: `https://jobs.example.com/${id}`,
			source: "Fake",
			description,
			tags: [],
			...extra,
		});
		const good: JobSource = {
			name: "Fake",
			async search() {
				return [
					job("a", "Frontend Developer", "React TypeScript Redux JavaScript"),
					job("a", "Frontend Developer", "React TypeScript Redux JavaScript"),
					job("b", "Full Stack Developer", "React, Node.js, PostgreSQL and Kubernetes"),
					job("d", "Data Engineer", "Spark Airflow Snowflake"),
					job("c", "Account Executive", "Sales quota and pipeline"),
				];
			},
		};
		const broken: JobSource = {
			name: "Broken",
			async search() {
				throw new Error("503 from upstream");
			},
		};
		const resume = sampleResume();
		const result = await recommendJobs(resume, { profile: ruleProfile(resume, NOW), sources: [good, broken], country: "in", location: "Bengaluru" });
		assert.deepEqual(
			result.listings.map((l) => l.id),
			["a", "b"],
			"duplicates and unrelated postings (sales, data) are dropped; best match first",
		);
		assert.ok(result.listings[0].match.probability > result.listings[1].match.probability);
		assert.deepEqual(result.sources, [
			{ name: "Broken", ok: false, count: 0, error: "503 from upstream" },
			{ name: "Fake", ok: true, count: 10, error: undefined },
		]);
		assert.ok(result.searches.length >= 2);
		assert.ok(result.searches[0].sites.some((s) => s.siteId === "naukri"));
	});
});
