/** @format */

/**
 * The resume itself, laid out the way it prints: one column of real text, which
 * applicant tracking systems read reliably. The preview and the PDF both use it.
 */
import { Fragment, ReactNode } from "react";
import { groupSkills } from "../../../resume/skillGroups";
import { IEducationInfo, IEmploymentInfo, IProjectInfo, IPublication, IResumeData } from "../../../services/types";
import { dateRange } from "../../editor/fields";
import "./resumeDocument.css";

/** "**40%**" → bold 40%: the editor's way to make a metric stand out. */
export function richText(text: string): ReactNode {
	return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
		/^\*\*[^*]+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>
	);
}

/** One bullet per line, without the bullet signs people type. */
export function bulletLines(text: string | undefined): string[] {
	return (text ?? "")
		.split(/\r?\n/)
		.map((line) => line.replace(/^\s*(?:[•●▪◦‣∙·*–-]|\d+[.)])\s+/, "").trim())
		.filter(Boolean);
}

export function withProtocol(url: string): string {
	return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

/** "https://www.linkedin.com/in/asha/" → "linkedin.com/in/asha": readable by people and by ATS. */
export function shortUrl(url: string): string {
	return url
		.trim()
		.replace(/^https?:\/\//i, "")
		.replace(/^www\./i, "")
		.replace(/\/+$/, "");
}

const year = (date: string | undefined) => (date ?? "").match(/\d{4}/)?.[0] ?? "";

/** Newest first: current jobs, then by end date, then by start date. Undated entries keep their place at the end. */
function newestFirst<T>(items: T[], key: (item: T) => string): T[] {
	return items
		.map((item, index) => ({ item, index, key: key(item) }))
		.sort((a, b) => (a.key && b.key ? b.key.localeCompare(a.key) : a.key ? -1 : b.key ? 1 : 0) || a.index - b.index)
		.map(({ item }) => item);
}

const jobKey = (job: IEmploymentInfo) => (job.currentEmployer ? "9999" : job.leavingDate || job.joiningDate || "") + (job.joiningDate || "");

function score(edu: IEducationInfo): string {
	const marks = String(edu.marks ?? "").trim();
	if (!marks) return "";
	if (/10/.test(edu.gradingSystem)) return `CGPA ${marks}/10`;
	if (/\b4\b/.test(edu.gradingSystem)) return `GPA ${marks}/4`;
	if (/%|100/.test(edu.gradingSystem)) return `${marks}%`;
	return marks;
}

/** " | " with real spaces: they let the line wrap there, and ATS reads them as word breaks. */
const Separator = () => (
	<>
		{" "}
		<span className='rd-sep'>|</span>{" "}
	</>
);

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
	<section className='rd-section'>
		<h2 className='rd-section-title'>{title}</h2>
		{children}
	</section>
);

const Entry = ({
	strong,
	light,
	italic = true,
	dates,
	note,
	bullets,
}: {
	strong: string;
	light?: string;
	/** The second part in italics (job titles, technologies); places stay upright. */
	italic?: boolean;
	dates?: string;
	note?: ReactNode;
	bullets?: string[];
}) => (
	<div className='rd-entry'>
		<div className='rd-entry-head'>
			<span className='rd-entry-title'>
				{strong && <strong>{strong}</strong>}
				{strong && light && <Separator />}
				{light && (italic ? <em>{light}</em> : <span className='rd-plain'>{light}</span>)}
			</span>
			{dates && <span className='rd-dates'>{dates}</span>}
		</div>
		{note && <p className='rd-note'>{note}</p>}
		{bullets && bullets.length > 0 && (
			<ul className='rd-bullets'>
				{bullets.map((line, i) => (
					<li key={i}>{richText(line)}</li>
				))}
			</ul>
		)}
	</div>
);

const Link = ({ url }: { url: string }) => (
	<a className='rd-link' href={withProtocol(url)} target='_blank' rel='noreferrer'>
		{shortUrl(url)}
	</a>
);

function joined(items: ReactNode[]): ReactNode {
	return items.map((item, i) => (
		<Fragment key={i}>
			{i > 0 && <Separator />}
			<span className='rd-contact-item'>{item}</span>
		</Fragment>
	));
}

const JobEntry = ({ job }: { job: IEmploymentInfo }) => {
	const company = String(job.companyName ?? "").trim();
	const title = String(job.jobTitle ?? "").trim();
	return (
		<Entry
			strong={company || title}
			light={company ? title : ""}
			dates={dateRange(job.joiningDate, job.leavingDate, Boolean(job.currentEmployer))}
			bullets={bulletLines(job.jobProfile)}
		/>
	);
};

const ProjectEntry = ({ project }: { project: IProjectInfo }) => {
	const links = [project.repositoryLink, project.liveLink].map((l) => (l ?? "").trim()).filter(Boolean);
	const inProgress = project.projectStatus === "in-progress";
	return (
		<Entry
			strong={project.projectTitle.trim()}
			light={project.skillsUsed.filter(Boolean).join(", ")}
			dates={project.started ? dateRange(project.started, project.completed, inProgress) : ""}
			note={links.length ? joined(links.map((url) => <Link key={url} url={url} />)) : undefined}
			bullets={bulletLines(project.projectDetails)}
		/>
	);
};

const EducationEntry = ({ edu }: { edu: IEducationInfo }) => {
	const degree = [edu.course, edu.specialization].map((s) => String(s ?? "").trim()).filter(Boolean).join(", ");
	const end = year(edu.graduationYear);
	const years = [year(edu.startingYear), edu.completed === "no" && end ? `Expected ${end}` : end].filter(Boolean).join(" – ");
	const grade = score(edu);
	return (
		<Entry
			strong={degree || edu.university.trim()}
			light={degree ? edu.university.trim() : ""}
			italic={false}
			dates={years}
			note={grade || undefined}
		/>
	);
};

/** White paper: “Title”, Journal, 2024. — kind in bold, title in quotes and italics. */
const PublicationEntry = ({ pub }: { pub: IPublication }) => {
	const kind = pub.type.trim().replace(/:$/, "");
	const where = [pub.publisher, pub.date].map((s) => s.trim()).filter(Boolean).join(", ");
	const link = pub.link.trim();
	return (
		<p className='rd-publication'>
			{kind && <strong>{kind}: </strong>}
			<em>“{pub.title.trim()}”</em>
			{where && `, ${where}`}.
			{link && (
				<>
					{" "}
					<Link url={link} />
				</>
			)}
		</p>
	);
};

export const ResumeDocument = ({ resume }: { resume: IResumeData }) => {
	const p = resume.personalDetails;
	const name = [p.firstName, p.lastName].map((s) => (s ?? "").trim()).filter(Boolean).join(" ");
	const place = [p.address?.city, p.address?.state].map((s) => (s ?? "").trim()).filter(Boolean).join(", ");
	const phone = p.contactNumbers?.contactPhoneNumber?.trim();
	const email = p.email?.trim();
	const links = [p.additionalInfo?.linkedIn, p.additionalInfo?.github, p.additionalInfo?.portfolio].map((s) => (s ?? "").trim()).filter(Boolean);
	const contact: ReactNode[] = [
		place,
		phone,
		email && <a href={`mailto:${email}`}>{email}</a>,
		...links.map((url) => <Link url={url} />),
	].filter(Boolean);

	const jobs = newestFirst(resume.employmentInfo, jobKey);
	const projects = resume.projects.filter((pr) => pr.projectTitle.trim() || bulletLines(pr.projectDetails).length);
	const education = newestFirst(resume.education, (e) => e.graduationYear || e.startingYear || "");
	const publications = (resume.publications ?? []).filter((pub) => pub.title.trim());
	const skillGroups = groupSkills(resume.skills);
	const grouped = skillGroups.some((g) => g.name);

	return (
		<article className='rd'>
			<header className='rd-header'>
				{name && <h1 className='rd-name'>{name}</h1>}
				{contact.length > 0 && <p className='rd-contact'>{joined(contact)}</p>}
			</header>

			{p.about?.trim() && (
				<Section title='Professional Summary'>
					<p>{richText(p.about.trim())}</p>
				</Section>
			)}

			{jobs.length > 0 && (
				<Section title='Work Experience'>
					{jobs.map((job) => (
						<JobEntry key={job.id} job={job} />
					))}
				</Section>
			)}

			{projects.length > 0 && (
				<Section title='Projects'>
					{projects.map((project) => (
						<ProjectEntry key={project.id} project={project} />
					))}
				</Section>
			)}

			{skillGroups.length > 0 && (
				<Section title='Technical Skills'>
					{grouped ? (
						<div className='rd-skills'>
							{skillGroups.map((group) => (
								<Fragment key={group.name}>
									<span className='rd-skill-label'>{group.name || "Other"}</span>
									<span>{group.skills.map((s) => s.skill.trim()).join(", ")}</span>
								</Fragment>
							))}
						</div>
					) : (
						<p>{skillGroups[0].skills.map((s) => s.skill.trim()).join(", ")}</p>
					)}
				</Section>
			)}

			{(education.length > 0 || publications.length > 0) && (
				<Section title={[education.length && "Education", publications.length && "Publications"].filter(Boolean).join(" & ")}>
					{education.map((edu) => (
						<EducationEntry key={edu.id} edu={edu} />
					))}
					{publications.map((pub) => (
						<PublicationEntry key={pub.id} pub={pub} />
					))}
				</Section>
			)}
		</article>
	);
};

/** True when there is nothing worth showing yet. */
export function isBlankResume(resume: IResumeData): boolean {
	const p = resume.personalDetails;
	return (
		![p.firstName, p.lastName, p.about].some((s) => (s ?? "").trim()) &&
		!resume.employmentInfo.length &&
		!resume.projects.length &&
		!resume.education.length &&
		!resume.skills.length &&
		!resume.publications?.length
	);
}
