import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectSkills } from "../src/ats/keywords.ts";
import { applyPatches, type Patch } from "../src/ats/patches.ts";
import { reviewResume, vetAiSuggestion } from "../src/ats/review.ts";
import { scoreResume } from "../src/ats/score.ts";
import { bulletise, draftSummary, mergeSuggestions, rewriteBullet, ruleSuggestions, type Suggestion } from "../src/ats/suggestions.ts";
import { HttpError } from "../src/http.ts";
import { emptyResume } from "../src/resume/schema.ts";
import { splitBullets, totalExperienceMonths } from "../src/resume/text.ts";
import { fakeLlm, NOW, sampleResume } from "./fixtures.ts";

describe("splitBullets", () => {
	it("drops bullet signs and **bold** marks", () => {
		assert.deepEqual(splitBullets("• **Built** a ledger handling **2M** payments a day\n- Led a team of 4"), [
			"Built a ledger handling 2M payments a day",
			"Led a team of 4",
		]);
	});
});

describe("detectSkills", () => {
	it("does not read ordinary words as skills", () => {
		const found = detectSkills("Worked with the rest of the team to excel at delivery in Spring 2021");
		assert.deepEqual([...found], []);
	});
	it("tells Java from JavaScript and React from React Native", () => {
		assert.deepEqual([...detectSkills("Built apps in React Native and JavaScript")].sort(), ["JavaScript", "React Native"]);
		assert.deepEqual([...detectSkills("Java backend, ReactJS frontend")].sort(), ["Java", "React"]);
	});
	it("handles symbols in names", () => {
		assert.deepEqual([...detectSkills("C++, C# and .NET; Node.js")].sort(), [".NET", "C#", "C++", "Node.js"]);
	});
});

describe("scoreResume", () => {
	it("scores an empty resume near zero and explains every point", () => {
		const report = scoreResume(emptyResume());
		assert.ok(report.score <= 10, `score ${report.score}`);
		assert.equal(report.grade, "Needs work");
		const total = report.categories.reduce((sum, c) => sum + c.max, 0);
		assert.equal(total, 100);
	});

	it("is deterministic", () => {
		const a = scoreResume(sampleResume(), { now: NOW });
		const b = scoreResume(sampleResume(), { now: NOW });
		assert.deepEqual(a, b);
	});

	it("uses job-description keywords when given", () => {
		const report = scoreResume(sampleResume(), { jobDescription: "We need React, TypeScript, GraphQL and AWS experience", now: NOW });
		assert.equal(report.keywords.source, "job-description");
		assert.deepEqual(report.keywords.missing.sort(), ["AWS", "GraphQL"]);
	});

	it("counts overlapping jobs once", () => {
		const resume = sampleResume();
		resume.employmentInfo[1].leavingDate = "2022-06-01"; // overlaps the current job by 5 months
		assert.equal(totalExperienceMonths(resume, NOW), 71); // Jan 2021 – Dec 2026, counted once
	});
});

describe("rule suggestions", () => {
	it("turns paragraphs into bullets with stronger openings, without adding facts", () => {
		const result = bulletise("Responsible for the checkout UI. Worked on performance improvements. I mentored two developers.");
		assert.ok(result);
		assert.equal(result.value, "• Owned the checkout UI.\n• Developed performance improvements.\n• Mentored two developers.");
	});

	it("turns the action after a weak opening into the verb", () => {
		assert.equal(rewriteBullet("Worked on migrating the codebase to TypeScript"), "Migrated the codebase to TypeScript");
		assert.equal(rewriteBullet("Responsible for building the payments API"), "Built the payments API");
		assert.equal(rewriteBullet("Helped with designing the schema"), "Designed the schema");
		assert.equal(rewriteBullet("was involved in the platform rewrite"), "Contributed to the platform rewrite");
		// Words ending in -ing that are not actions stay as they are.
		assert.equal(rewriteBullet("Worked on string parsing utilities"), "Developed string parsing utilities");
		// Phrases that cannot be swapped safely are left alone.
		assert.equal(rewriteBullet("Worked with the design team on onboarding"), "Worked with the design team on onboarding");
	});

	it("leaves already-good bullets alone", () => {
		assert.equal(bulletise("• Built the checkout UI\n• Reduced load time by 40%"), null);
	});

	it("drafts a summary only from facts in the resume", () => {
		const summary = draftSummary(sampleResume(), NOW)!;
		assert.match(summary, /^Frontend Developer with 5\+ years of experience at Acme Retail and Bright Labs\./);
		assert.match(summary, /Skilled in JavaScript, HTML, CSS, React and TypeScript\./);
		assert.match(summary, /Resume Builder/);
	});

	it("offers a factual summary in place of a weak one, showing the old text", () => {
		const resume = sampleResume();
		resume.personalDetails.about = "I am a hardworking developer.";
		const report = scoreResume(resume, { now: NOW });
		const rewrite = ruleSuggestions(resume, report, { now: NOW }).find((s) => s.id === "rules:summary:rewrite")!;
		assert.equal(rewrite.before, "I am a hardworking developer.");
		assert.equal(rewrite.patch?.type, "setSummary");
		assert.ok(rewrite.impact > 0);
	});

	it("suggests applicable fixes and measures their impact by re-scoring", () => {
		const resume = sampleResume();
		const report = scoreResume(resume, { now: NOW });
		const suggestions = ruleSuggestions(resume, report, {
			account: { linkedinUrl: "https://www.linkedin.com/in/asha", githubUrl: "https://github.com/asha" },
			now: NOW,
		});
		const byId = new Map(suggestions.map((s) => [s.id, s]));

		const fromWork = byId.get("rules:skills:from-work")!;
		assert.deepEqual(fromWork.patch, { type: "addSkills", skills: ["React", "TypeScript", "Redux", "Node.js", "Tailwind CSS"] });
		assert.ok(fromWork.impact > 0);
		assert.equal(fromWork.requiresConfirmation, undefined);

		assert.equal(byId.get("rules:contact:linkedin")!.patch?.type, "setContactLink");
		assert.equal(byId.get("rules:summary:draft")!.patch?.type, "setSummary");
		assert.equal(byId.get("rules:experience:bullets:101")!.patch?.type, "setEmploymentDescription");
		// Adding skills the resume never mentions must be confirmed by the user.
		const gaps = byId.get("rules:keywords:gaps");
		if (gaps) assert.equal(gaps.requiresConfirmation, true);
		// Missing numbers are advice, never an automatic edit.
		assert.equal(byId.get("rules:experience:metrics:102")?.patch, undefined);

		// Applying every safe patch raises the score.
		const safe = suggestions.filter((s) => s.patch && !s.requiresConfirmation).map((s) => s.patch!);
		const after = scoreResume(applyPatches(resume, safe, NOW), { now: NOW });
		assert.ok(after.score > report.score + 10, `${report.score} -> ${after.score}`);
	});
});

describe("applyPatches", () => {
	it("rejects patches for entries that no longer exist", () => {
		assert.throws(
			() => applyPatches(sampleResume(), [{ type: "setEmploymentDescription", employmentId: 999, value: "x" }]),
			(err: unknown) => err instanceof HttpError && err.status === 400,
		);
	});

	it("adds skills once, with dates taken from the jobs that use them", () => {
		const patch: Patch = { type: "addSkills", skills: ["react", "React", "javascript", "Kubernetes"] };
		const after = applyPatches(sampleResume(), [patch], NOW);
		const names = after.skills.map((s) => s.skill);
		assert.deepEqual(names, ["JavaScript", "HTML", "CSS", "React", "Kubernetes"]);
		const react = after.skills.find((s) => s.skill === "React")!;
		assert.equal(react.usedFrom, "2022-01-01");
		assert.equal(react.lastUsed, "2026-12-01");
	});

	it("does not modify the input", () => {
		const resume = sampleResume();
		const before = JSON.stringify(resume);
		applyPatches(resume, [{ type: "setSummary", value: "New summary" }]);
		assert.equal(JSON.stringify(resume), before);
	});
});

describe("AI review", () => {
	it("flags figures the model added and drops patches for unknown entries", () => {
		const resume = sampleResume();
		const invented = vetAiSuggestion(
			resume,
			{ category: "experience", severity: "high", title: "Rewrite", detail: "", patch: { type: "setEmploymentDescription", employmentId: 102, value: "• Built 15 dashboards" } },
			0,
		);
		assert.equal(invented.requiresConfirmation, true);
		assert.match(invented.detail, /15/);

		const unknown = vetAiSuggestion(
			resume,
			{ category: "experience", severity: "high", title: "Rewrite", detail: "", patch: { type: "setEmploymentDescription", employmentId: 555, value: "• x" } },
			1,
		);
		assert.equal(unknown.patch, undefined);
	});

	it("puts AI rewrites in place of rule rewrites for the same entry", async () => {
		const llm = fakeLlm(() => ({
			overall: "Solid frontend profile; needs a summary and numbers.",
			suggestions: [
				{
					category: "experience",
					severity: "high",
					title: "Sharpen your Acme Retail bullets",
					detail: "Lead with outcomes.",
					patch: {
						type: "setEmploymentDescription",
						employmentId: "101",
						value: "• Owned the React checkout UI\n• Cut page load time by 40% through performance work\n• Mentored two junior developers",
					},
				},
				{ category: "nonsense", severity: "urgent", title: "Add a portfolio link", detail: "Show your work." },
				{ title: "x" },
			],
		}));
		const result = await reviewResume(sampleResume(), { llm, now: NOW });
		assert.equal(result.ai.used, true);
		assert.equal(result.ai.overall, "Solid frontend profile; needs a summary and numbers.");
		const forJob = result.suggestions.filter((s) => s.patch?.type === "setEmploymentDescription" && s.patch.employmentId === 101);
		assert.equal(forJob.length, 1);
		assert.equal(forJob[0].source, "ai");
		assert.equal(forJob[0].requiresConfirmation, undefined, "40 and two come from the original text");
		const advice = result.suggestions.find((s) => s.title === "Add a portfolio link")!;
		assert.equal(advice.category, "experience");
		assert.equal(advice.severity, "medium");
		assert.ok(!result.suggestions.some((s) => s.title === "x"));
	});

	it("falls back to rules when the model fails", async () => {
		const llm = fakeLlm(() => new Error("model timed out"));
		const result = await reviewResume(sampleResume(), { llm, now: NOW });
		assert.equal(result.ai.used, false);
		assert.equal(result.ai.error, "model timed out");
		assert.ok(result.suggestions.length > 3);
	});

	it("does not call the model when it is unavailable", async () => {
		const llm = fakeLlm(() => ({}), { available: false, reason: "Model llama3.1:8b is not pulled" });
		const result = await reviewResume(sampleResume(), { llm, now: NOW });
		assert.equal(llm.calls.length, 0);
		assert.equal(result.ai.error, "Model llama3.1:8b is not pulled");
	});
});

describe("merging AI and rule suggestions", () => {
	const skillsFix = (id: string, source: Suggestion["source"], skills: string[], requiresConfirmation = false): Suggestion => ({
		id,
		title: id,
		category: "skills",
		severity: "medium",
		detail: "",
		source,
		impact: 2,
		patch: { type: "addSkills", skills },
		...(requiresConfirmation ? { requiresConfirmation } : {}),
	});
	const ids = (list: Suggestion[]) => list.map((s) => s.id).sort();

	it("drops a skills fix that only repeats skills another one adds", () => {
		const merged = mergeSuggestions(
			[skillsFix("ai:work", "ai", ["React", "redux"]), skillsFix("ai:again", "ai", ["Redux", "React"])],
			[skillsFix("rules:work", "rules", ["react"])],
		);
		assert.deepEqual(ids(merged), ["ai:work"]);
	});

	it("keeps skills fixes that add something new", () => {
		const merged = mergeSuggestions([skillsFix("ai:keywords", "ai", ["GraphQL"])], [skillsFix("rules:work", "rules", ["React"])]);
		assert.deepEqual(ids(merged), ["ai:keywords", "rules:work"]);
	});

	it("never lets a fix that needs confirming hide a safe one", () => {
		const merged = mergeSuggestions(
			[skillsFix("ai:keywords", "ai", ["React", "Kubernetes"], true)],
			[skillsFix("rules:work", "rules", ["React"])],
		);
		assert.deepEqual(ids(merged), ["ai:keywords", "rules:work"]);
	});
});
