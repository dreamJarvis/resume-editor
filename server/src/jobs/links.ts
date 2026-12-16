/**
 * Search links into job boards that have no public API (Naukri, Indeed,
 * LinkedIn, foundit, hirist, Wellfound). Formats follow each site's own
 * search-result URLs.
 */
import { ROLE_FAMILIES } from "../ats/keywords.ts";

export interface SiteSearch {
	siteId: string;
	site: string;
	url: string;
}

const COUNTRY_NAMES: Record<string, string> = {
	in: "India",
	us: "United States",
	gb: "United Kingdom",
	uk: "United Kingdom",
	ca: "Canada",
	au: "Australia",
	de: "Germany",
	sg: "Singapore",
	ae: "United Arab Emirates",
};

const INDEED_HOSTS: Record<string, string> = {
	in: "in.indeed.com",
	us: "www.indeed.com",
	gb: "uk.indeed.com",
	uk: "uk.indeed.com",
	ca: "ca.indeed.com",
	au: "au.indeed.com",
	de: "de.indeed.com",
	sg: "sg.indeed.com",
	ae: "ae.indeed.com",
};

export function slugify(value: string): string {
	return value
		.toLowerCase()
		.replace(/\+/g, " plus ")
		.replace(/#/g, " sharp ")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

export interface SearchInput {
	role: string;
	family?: string;
	location?: string;
	remote?: boolean;
	country: string;
	yearsOfExperience?: number;
}

export function buildSiteSearches(input: SearchInput): SiteSearch[] {
	const { role, location, remote, country } = input;
	const q = encodeURIComponent(role);
	const countryName = COUNTRY_NAMES[country] ?? "";
	const place = location?.trim() || (remote ? "Remote" : countryName);
	const years = input.yearsOfExperience !== undefined ? Math.floor(input.yearsOfExperience) : undefined;
	const searches: SiteSearch[] = [];

	if (country === "in") {
		const loc = location?.trim();
		const naukriPath = `${slugify(role)}-jobs${loc ? `-in-${slugify(loc)}` : ""}`;
		const naukriQuery = new URLSearchParams({ k: role, ...(loc ? { l: loc } : {}), ...(years !== undefined ? { experience: String(years) } : {}) });
		searches.push({ siteId: "naukri", site: "Naukri", url: `https://www.naukri.com/${naukriPath}?${naukriQuery}` });
		searches.push({
			siteId: "foundit",
			site: "foundit",
			url: `https://www.foundit.in/search/${slugify(role)}-jobs${loc ? `-in-${slugify(loc)}` : remote ? "-in-remote" : ""}`,
		});
		searches.push({ siteId: "hirist", site: "hirist.tech", url: `https://www.hirist.tech/k/${slugify(role)}-jobs` });
	}

	const indeedHost = INDEED_HOSTS[country] ?? "www.indeed.com";
	searches.push({
		siteId: "indeed",
		site: "Indeed",
		url: `https://${indeedHost}/jobs?q=${q}${place ? `&l=${encodeURIComponent(place)}` : ""}`,
	});
	searches.push({
		siteId: "linkedin",
		site: "LinkedIn",
		url: `https://www.linkedin.com/jobs/search/?keywords=${q}${place && place !== "Remote" ? `&location=${encodeURIComponent(place)}` : ""}${remote ? "&f_WT=2" : ""}`,
	});

	const wellfoundRole = ROLE_FAMILIES.find((f) => f.id === input.family)?.wellfoundSlug ?? "software-engineer";
	searches.push({
		siteId: "wellfound",
		site: "Wellfound",
		url: `https://wellfound.com/role/l/${wellfoundRole}/${slugify(location?.trim() || countryName || "remote")}`,
	});

	return searches;
}
