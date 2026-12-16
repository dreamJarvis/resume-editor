import { scoreResume } from "../ats/score.ts";
import type { Resume } from "../resume/schema.ts";
import { allResumeSkills } from "../resume/text.ts";
import { buildSiteSearches, type SiteSearch } from "./links.ts";
import { labelFor, roleProbability, scoreJobMatch, type MatchResult } from "./match.ts";
import type { CareerProfile } from "./profile.ts";
import { cachedSearch, type JobListing, type JobSource } from "./sources.ts";

export interface RoleSearch {
	role: string;
	family: string;
	fit: number;
	probability: number;
	label: MatchResult["label"];
	sites: SiteSearch[];
}

export interface SourceStatus {
	name: string;
	ok: boolean;
	count: number;
	error?: string;
}

export interface Recommendations {
	profile: CareerProfile;
	atsScore: number;
	listings: Array<JobListing & { match: MatchResult }>;
	searches: RoleSearch[];
	sources: SourceStatus[];
}

export interface RecommendOptions {
	profile: CareerProfile;
	sources: JobSource[];
	country: string;
	location?: string;
	remote?: boolean;
	/** Roles searched per source. */
	rolesPerSource?: number;
}

function searchKeywords(title: string): string {
	return title.replace(/^(senior|sr\.?|junior|jr\.?|lead|principal|staff)\s+/i, "").trim();
}

export async function recommendJobs(resume: Resume, options: RecommendOptions): Promise<Recommendations> {
	const { profile, sources, country, location, remote, rolesPerSource = 2 } = options;
	const atsScore = scoreResume(resume).score;
	const skills = allResumeSkills(resume);

	const searches: RoleSearch[] = profile.roles.map((role) => {
		const probability = roleProbability(role.fit, atsScore);
		return {
			role: role.title,
			family: role.family,
			fit: role.fit,
			probability,
			label: labelFor(probability),
			sites: buildSiteSearches({
				role: searchKeywords(role.title),
				family: role.family,
				location,
				remote,
				country,
				yearsOfExperience: profile.yearsOfExperience,
			}),
		};
	});

	const keywords = Array.from(new Set(profile.roles.slice(0, rolesPerSource).map((r) => searchKeywords(r.title))));
	const statuses: SourceStatus[] = [];
	const collected: JobListing[] = [];
	await Promise.all(
		sources.map(async (source) => {
			const results = await Promise.allSettled(
				keywords.map((kw) => cachedSearch(source, { keywords: kw, location, remote, country })),
			);
			const ok = results.filter((r): r is PromiseFulfilledResult<JobListing[]> => r.status === "fulfilled");
			const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
			const listings = ok.flatMap((r) => r.value);
			collected.push(...listings);
			statuses.push({
				name: source.name,
				ok: ok.length > 0,
				count: listings.length,
				error: failed ? String((failed.reason as Error)?.message ?? failed.reason) : undefined,
			});
		}),
	);

	const seen = new Set<string>();
	const listings = collected
		.filter((job) => {
			const key = `${job.title.toLowerCase()}|${job.company.toLowerCase()}`;
			if (seen.has(job.url) || seen.has(key)) return false;
			seen.add(job.url);
			seen.add(key);
			return !remote || job.remote;
		})
		.map((job) => ({
			...job,
			match: scoreJobMatch(job, { profile, skills, atsScore, preferredLocation: location }),
		}))
		// Full-text search also returns unrelated postings (sales, support) that mention a skill: drop them.
		.filter((job) => job.match.relevant || job.match.probability >= 30)
		.sort((a, b) => b.match.probability - a.match.probability);

	statuses.sort((a, b) => a.name.localeCompare(b.name));
	return { profile, atsScore, listings: mixSites(listings, 30), searches, sources: statuses };
}

/** The site a listing was posted on (LinkedIn, Naukri…), or else the API it came from. */
const siteOf = (job: JobListing) => (job.publisher || job.source).toLowerCase().replace(/^www\./, "");

/**
 * The best matches, but no single site takes more than `share` of the list
 * while other sites have matches too; the list stays ordered by match.
 */
export function mixSites<T extends JobListing & { match: MatchResult }>(ranked: T[], size: number, share = 0.4): T[] {
	const cap = Math.max(1, Math.ceil(size * share));
	const counts = new Map<string, number>();
	const picked: T[] = [];
	const held: T[] = [];
	for (const job of ranked) {
		const n = counts.get(siteOf(job)) ?? 0;
		if (n < cap) {
			counts.set(siteOf(job), n + 1);
			picked.push(job);
		} else held.push(job);
	}
	// Room left (few sites had matches): fill it with the best of the rest.
	return [...picked.slice(0, size), ...held.slice(0, Math.max(0, size - picked.length))].sort(
		(a, b) => b.match.probability - a.match.probability,
	);
}
