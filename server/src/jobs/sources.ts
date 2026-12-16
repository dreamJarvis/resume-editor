/**
 * Live job listings from APIs that allow it. LinkedIn, Indeed and Naukri have
 * no public job-search API, so their listings come through aggregators:
 *   JSearch (Google for Jobs: LinkedIn, Indeed, Glassdoor, Naukri, foundit and
 *   employer sites; a key with a free monthly quota),
 *   Jooble (free key; gathers Naukri, foundit, Shine and other boards),
 *   Adzuna (free key; listings in the configured country),
 *   Himalayas (remote jobs open to the configured country, no key needed) and
 *   Remotive (remote jobs, no key; its free feed ignores the search).
 * Results are cached for an hour per query to respect the providers' limits.
 */
import type { AppConfig } from "../config.ts";

export interface JobListing {
	id: string;
	title: string;
	company: string;
	location: string;
	remote: boolean;
	url: string;
	/** Which API returned the listing. */
	source: string;
	/** The site that published it, when the API says (JSearch and Jooble do). */
	publisher?: string;
	postedAt?: string;
	salary?: string;
	description: string;
	tags: string[];
}

export interface SourceQuery {
	keywords: string;
	location?: string;
	remote?: boolean;
	country: string;
}

export interface JobSource {
	name: string;
	search(query: SourceQuery): Promise<JobListing[]>;
}

type FetchLike = typeof fetch;

export function stripHtml(html: string): string {
	return html
		.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
		.replace(/<br\s*\/?>|<\/(p|li|div|h\d)>/gi, "\n")
		.replace(/<[^>]+>/g, " ")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&#x27;/g, "'")
		.replace(/[ \t]+/g, " ")
		.replace(/\n\s*\n+/g, "\n")
		.trim();
}

/** Only http(s) links from third parties reach the browser. */
export function safeUrl(value: unknown): string | null {
	if (typeof value !== "string") return null;
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
	} catch {
		return null;
	}
}

async function getJson(fetchImpl: FetchLike, url: string, init: RequestInit = {}): Promise<unknown> {
	const res = await fetchImpl(url, {
		...init,
		headers: { Accept: "application/json", "User-Agent": "resume-editor-job-matcher/0.1", ...(init.headers ?? {}) },
		signal: AbortSignal.timeout(10_000),
	});
	if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
	return res.json();
}

export function remotiveSource(fetchImpl: FetchLike = fetch): JobSource {
	return {
		name: "Remotive",
		async search({ keywords }) {
			const body = (await getJson(fetchImpl, `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(keywords)}&limit=25`)) as {
				jobs?: Array<Record<string, unknown>>;
			};
			return (body.jobs ?? []).flatMap((job) => {
				const url = safeUrl(job.url);
				if (!url) return [];
				return [
					{
						id: `remotive:${job.id}`,
						title: String(job.title ?? ""),
						company: String(job.company_name ?? ""),
						location: String(job.candidate_required_location || "Remote"),
						remote: true,
						url,
						source: "Remotive",
						postedAt: typeof job.publication_date === "string" ? job.publication_date : undefined,
						salary: typeof job.salary === "string" && job.salary ? job.salary : undefined,
						description: stripHtml(String(job.description ?? "")).slice(0, 6000),
						tags: Array.isArray(job.tags) ? job.tags.map(String) : [],
					},
				];
			});
		},
	};
}

/** "Software-Engineer" → "Software Engineer". */
const words = (value: unknown) => String(value).replace(/-/g, " ").trim();

/**
 * Himalayas' terms: apply through the applicationLink it supplies, credit Himalayas
 * visibly, and don't pass the jobs on to other job boards.
 */
export function himalayasSource(apiKey = "", fetchImpl: FetchLike = fetch): JobSource {
	return {
		name: "Himalayas",
		async search({ keywords, country }) {
			// ai_training=hide leaves out paid "evaluate an AI model" gigs that match every engineering search.
			const params = new URLSearchParams({ q: keywords, limit: "20", ai_training: "hide" });
			if (country) params.set("country", (country === "uk" ? "gb" : country).toUpperCase());
			const body = (await getJson(
				fetchImpl,
				`https://himalayas.app/jobs/api/search?${params}`,
				apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {},
			)) as { jobs?: Array<Record<string, unknown>> };
			return (body.jobs ?? []).flatMap((job) => {
				const url = safeUrl(job.applicationLink);
				if (!url) return [];
				const countries = Array.isArray(job.locationRestrictions) ? job.locationRestrictions.map(String) : [];
				const min = Number(job.minSalary);
				const max = Number(job.maxSalary);
				const currency = typeof job.currency === "string" ? `${job.currency} ` : "";
				// Lakh grouping for rupees, thousands elsewhere, whatever the server's own locale.
				const amount = (n: number) => Math.round(n).toLocaleString(job.currency === "INR" ? "en-IN" : "en-US");
				return [
					{
						id: `himalayas:${String(job.guid ?? url)}`,
						title: String(job.title ?? ""),
						company: String(job.companyName ?? ""),
						location: countries.length
							? `Remote (${countries.slice(0, 3).join(", ")}${countries.length > 3 ? ` +${countries.length - 3}` : ""})`
							: "Remote, worldwide",
						remote: true,
						url,
						source: "Himalayas",
						postedAt: typeof job.pubDate === "number" ? new Date(job.pubDate * 1000).toISOString() : undefined,
						salary: min && max ? `${currency}${amount(min)} – ${amount(max)}` : undefined,
						description: stripHtml(String(job.description ?? job.excerpt ?? "")).slice(0, 6000),
						tags: [
							...(Array.isArray(job.categories) ? job.categories.map(words) : []),
							...(Array.isArray(job.seniority) ? job.seniority.map(words) : []),
						],
					},
				];
			});
		},
	};
}

export function adzunaSource(appId: string, appKey: string, fetchImpl: FetchLike = fetch): JobSource {
	return {
		name: "Adzuna",
		async search({ keywords, location, country }) {
			const params = new URLSearchParams({
				app_id: appId,
				app_key: appKey,
				what: keywords,
				results_per_page: "20",
				"content-type": "application/json",
			});
			if (location) params.set("where", location);
			const body = (await getJson(fetchImpl, `https://api.adzuna.com/v1/api/jobs/${country === "uk" ? "gb" : country}/search/1?${params}`)) as {
				results?: Array<Record<string, any>>;
			};
			return (body.results ?? []).flatMap((job) => {
				const url = safeUrl(job.redirect_url);
				if (!url) return [];
				const description = stripHtml(String(job.description ?? ""));
				const min = Number(job.salary_min);
				const max = Number(job.salary_max);
				return [
					{
						id: `adzuna:${job.id}`,
						title: stripHtml(String(job.title ?? "")),
						company: String(job.company?.display_name ?? ""),
						location: String(job.location?.display_name ?? ""),
						remote: /remote|work from home|wfh/i.test(`${job.title} ${description}`),
						url,
						source: "Adzuna",
						postedAt: typeof job.created === "string" ? job.created : undefined,
						salary: min && max ? `${Math.round(min).toLocaleString()} – ${Math.round(max).toLocaleString()}` : undefined,
						description: description.slice(0, 6000),
						tags: job.category?.label ? [String(job.category.label)] : [],
					},
				];
			});
		},
	};
}

export function joobleSource(apiKey: string, fetchImpl: FetchLike = fetch): JobSource {
	return {
		name: "Jooble",
		async search({ keywords, location, remote }) {
			const body = (await getJson(fetchImpl, `https://jooble.org/api/${encodeURIComponent(apiKey)}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ keywords, location: location || (remote ? "Remote" : ""), page: "1" }),
			})) as { jobs?: Array<Record<string, unknown>> };
			return (body.jobs ?? []).flatMap((job) => {
				const url = safeUrl(job.link);
				if (!url) return [];
				const description = stripHtml(String(job.snippet ?? ""));
				return [
					{
						id: `jooble:${job.id}`,
						title: stripHtml(String(job.title ?? "")),
						company: String(job.company ?? ""),
						location: String(job.location ?? ""),
						remote: /remote|work from home|wfh/i.test(`${job.title} ${job.location} ${description}`),
						url,
						source: "Jooble",
						publisher: typeof job.source === "string" && job.source ? job.source : undefined,
						postedAt: typeof job.updated === "string" ? job.updated : undefined,
						salary: typeof job.salary === "string" && job.salary ? job.salary : undefined,
						description,
						tags: [],
					},
				];
			});
		},
	};
}

/** ISO country codes: the app's "uk" is "gb". */
const isoCountry = (country: string) => (country === "uk" ? "gb" : country);

const JSEARCH_HOST = "jsearch.p.rapidapi.com";

/**
 * JSearch (by OpenWeb Ninja, on RapidAPI): Google for Jobs results, so one
 * search covers LinkedIn, Indeed, Glassdoor, Naukri, foundit and employer
 * career sites. Each listing names the site it was posted on and links there.
 */
export function jsearchSource(apiKey: string, fetchImpl: FetchLike = fetch): JobSource {
	return {
		name: "JSearch",
		async search({ keywords, location, remote, country }) {
			const params = new URLSearchParams({
				query: `${keywords}${location ? ` in ${location}` : ""}`,
				page: "1",
				num_pages: "1",
				country: isoCountry(country),
				date_posted: "month",
			});
			if (remote) params.set("work_from_home", "true");
			const body = (await getJson(fetchImpl, `https://${JSEARCH_HOST}/search?${params}`, {
				headers: { "X-RapidAPI-Key": apiKey, "X-RapidAPI-Host": JSEARCH_HOST },
			})) as { data?: Array<Record<string, any>> };
			return (Array.isArray(body.data) ? body.data : []).flatMap((job) => {
				const url = safeUrl(job.job_apply_link) ?? safeUrl(job.job_google_link);
				if (!url) return [];
				const place = [job.job_city, job.job_state, job.job_country].filter((p) => typeof p === "string" && p).join(", ");
				const description = stripHtml(String(job.job_description ?? ""));
				const min = Number(job.job_min_salary);
				const max = Number(job.job_max_salary);
				const currency = typeof job.job_salary_currency === "string" ? `${job.job_salary_currency} ` : "";
				const amount = (n: number) => Math.round(n).toLocaleString(job.job_salary_currency === "INR" ? "en-IN" : "en-US");
				const period = typeof job.job_salary_period === "string" ? ` a ${job.job_salary_period.toLowerCase()}` : "";
				const posted = Number(job.job_posted_at_timestamp);
				const remoteJob = job.job_is_remote === true;
				return [
					{
						id: `jsearch:${String(job.job_id ?? url)}`,
						title: String(job.job_title ?? ""),
						company: String(job.employer_name ?? ""),
						location: remoteJob ? (place ? `Remote (${place})` : "Remote") : place || String(job.job_location ?? ""),
						remote: remoteJob,
						url,
						source: "JSearch",
						publisher: typeof job.job_publisher === "string" && job.job_publisher ? job.job_publisher : undefined,
						postedAt: posted > 0 ? new Date(posted * 1000).toISOString() : undefined,
						salary: min && max ? `${currency}${amount(min)} – ${amount(max)}${period}` : undefined,
						description: description.slice(0, 6000),
						tags: typeof job.job_employment_type === "string" ? [words(job.job_employment_type).toLowerCase()] : [],
					},
				];
			});
		},
	};
}

export function configuredSources(config: AppConfig["jobs"], fetchImpl: FetchLike = fetch): JobSource[] {
	const sources: JobSource[] = [];
	if (config.jsearchApiKey) sources.push(jsearchSource(config.jsearchApiKey, fetchImpl));
	if (config.joobleApiKey) sources.push(joobleSource(config.joobleApiKey, fetchImpl));
	if (config.adzunaAppId && config.adzunaAppKey) sources.push(adzunaSource(config.adzunaAppId, config.adzunaAppKey, fetchImpl));
	if (config.enableHimalayas) sources.push(himalayasSource(config.himalayasApiKey, fetchImpl));
	if (config.enableRemotive) sources.push(remotiveSource(fetchImpl));
	return sources;
}

const cache = new Map<string, { at: number; listings: JobListing[] }>();
const CACHE_MS = 60 * 60 * 1000;

export async function cachedSearch(source: JobSource, query: SourceQuery): Promise<JobListing[]> {
	const key = `${source.name}|${query.country}|${query.keywords.toLowerCase()}|${(query.location ?? "").toLowerCase()}|${query.remote ? 1 : 0}`;
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < CACHE_MS) return hit.listings;
	const listings = await source.search(query);
	cache.set(key, { at: Date.now(), listings });
	if (cache.size > 500) cache.delete(cache.keys().next().value!);
	return listings;
}
