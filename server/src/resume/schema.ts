/**
 * Server-side copy of the resume shape the React app keeps in Redux
 * (src/services/types.ts). Keep the two in step.
 *
 * Parsing is lenient on purpose: input comes from the editor, from uploaded
 * CVs and from LLM answers. Missing fields get defaults, numbers become
 * strings where a string is expected, over-long text is truncated and lists
 * are capped, so any object normalises into a complete resume.
 */
import { z } from "zod";

let idCounter = 0;
export function newNumericId(): number {
	idCounter = (idCounter + 1) % 1000;
	return Date.now() * 1000 + idCounter;
}
export function newStringId(): string {
	return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const text = (max: number) =>
	z.preprocess(
		(value) =>
			typeof value === "string" ? value.slice(0, max) : typeof value === "number" ? String(value) : "",
		z.string(),
	);

const flag = z.preprocess((value) => value === true || value === "true" || value === "yes", z.boolean());

const numericId = z.preprocess(
	(value) => (typeof value === "number" && Number.isFinite(value) ? value : newNumericId()),
	z.number(),
);

const stringId = z.preprocess(
	(value) => (typeof value === "string" && value.length > 0 && value.length <= 60 ? value : newStringId()),
	z.string(),
);

/** A list of short strings; also accepts "a, b, c". */
const stringList = z.preprocess((value) => {
	const items = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
	return items
		.filter((item): item is string => typeof item === "string")
		.map((item) => item.trim().slice(0, 80))
		.filter(Boolean)
		.slice(0, 100);
}, z.array(z.string()));

function list<T extends z.ZodType>(item: T, max: number) {
	return z.preprocess(
		(value) => (Array.isArray(value) ? value.filter((x) => x && typeof x === "object").slice(0, max) : []),
		z.array(item),
	);
}

function object<T extends z.ZodRawShape>(shape: T) {
	return z.preprocess((value) => (value && typeof value === "object" ? value : {}), z.object(shape));
}

export const personalSchema = object({
	about: text(5000),
	firstName: text(100),
	lastName: text(100),
	image: text(500_000),
	dob: text(40),
	availableToJoin: text(40),
	address: object({ street: text(200), city: text(100), state: text(100), pincode: text(20) }),
	email: text(200),
	contactNumbers: object({ contactPhoneNumber: text(40), workPhoneNumber: text(40), homeNumber: text(40) }),
	additionalInfo: object({ linkedIn: text(300), portfolio: text(300), github: text(300) }),
});

export const educationSchema = z.object({
	id: numericId,
	education: text(100),
	university: text(200),
	course: text(200),
	specialization: text(200),
	courseType: text(60),
	startingYear: text(40),
	graduationYear: text(40),
	gradingSystem: text(60),
	marks: text(40),
	completed: text(20),
});

export const employmentSchema = z.object({
	id: numericId,
	currentEmployer: flag,
	employmenttype: text(40),
	totalExperience: z.preprocess((value) => (typeof value === "number" && Number.isFinite(value) ? value : 0), z.number()),
	companyName: text(200),
	jobTitle: text(200),
	joiningDate: text(40),
	leavingDate: text(40),
	skills: stringList,
	jobProfile: text(5000),
	noticePeriod: text(40),
});

export const projectSchema = z.object({
	id: stringId,
	projectTitle: text(200),
	projectAssociation: text(200),
	client: text(200),
	projectStatus: text(40),
	started: text(40),
	completed: text(40),
	projectDetails: text(5000),
	skillsUsed: stringList,
	liveLink: text(300),
	repositoryLink: text(300),
});

export const skillSchema = z.object({
	id: numericId,
	skill: text(80),
	/** Optional heading the skill is listed under, such as "Languages" or "Cloud & DevOps". */
	group: text(60),
	softwareVersion: text(40),
	lastUsed: text(40),
	usedFrom: text(40),
	usedTill: text(40),
});

export const publicationSchema = z.object({
	id: stringId,
	/** What kind of work it is, such as "White paper", "Journal article" or "Conference paper". */
	type: text(60),
	title: text(300),
	/** The journal, conference, site or publisher it appeared in. */
	publisher: text(200),
	/** When it came out, as the person writes it: "2024" or "Mar 2024". */
	date: text(40),
	link: text(300),
});

/** Give every entry of a list a distinct id; the editor and the suggestions address entries by id. */
function uniqueIds<T extends { id: number | string }>(items: T[], make: () => T["id"]): T[] {
	const seen = new Set<T["id"]>();
	return items.map((item) => {
		if (!seen.has(item.id)) {
			seen.add(item.id);
			return item;
		}
		let id = make();
		while (seen.has(id)) id = make();
		seen.add(id);
		return { ...item, id };
	});
}

export const resumeSchema = object({
	personalDetails: personalSchema,
	education: list(educationSchema, 30),
	employmentInfo: list(employmentSchema, 50),
	projects: list(projectSchema, 50),
	skills: list(skillSchema, 150),
	publications: list(publicationSchema, 30),
}).transform((resume) => ({
	...resume,
	education: uniqueIds(resume.education, newNumericId),
	employmentInfo: uniqueIds(resume.employmentInfo, newNumericId),
	projects: uniqueIds(resume.projects, newStringId),
	skills: uniqueIds(
		resume.skills.filter((skill) => skill.skill.trim() !== ""),
		newNumericId,
	),
	publications: uniqueIds(resume.publications, newStringId),
}));

export type Resume = z.output<typeof resumeSchema>;
export type EmploymentInfo = Resume["employmentInfo"][number];
export type ProjectInfo = Resume["projects"][number];
export type SkillInfo = Resume["skills"][number];
export type EducationInfo = Resume["education"][number];
export type PublicationInfo = Resume["publications"][number];

/** Normalise any value into a complete resume. Never throws. */
export function normaliseResume(input: unknown): Resume {
	return resumeSchema.parse(input);
}

export function emptyResume(): Resume {
	return normaliseResume({});
}
