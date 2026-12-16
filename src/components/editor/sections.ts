/** @format */

import { CategoryId } from "../../api/types";
import { IResumeData } from "../../services/types";

export type EditorSection = "personal" | "experience" | "education" | "projects" | "skills" | "publications";

export const SECTIONS: Array<{ id: EditorSection; label: string }> = [
	{ id: "personal", label: "Personal" },
	{ id: "experience", label: "Experience" },
	{ id: "education", label: "Education" },
	{ id: "projects", label: "Projects" },
	{ id: "skills", label: "Skills" },
	{ id: "publications", label: "Publications" },
];

export function isEditorSection(value: unknown): value is EditorSection {
	return SECTIONS.some((s) => s.id === value);
}

/** Which part of the editor fixes an ATS category. */
export function sectionForCategory(category: CategoryId): EditorSection {
	switch (category) {
		case "contact":
		case "summary":
			return "personal";
		case "education":
			return "education";
		case "projects":
			return "projects";
		case "skills":
		case "keywords":
			return "skills";
		default:
			return "experience";
	}
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const blank = (value: unknown) => !String(value ?? "").trim();

/** Required details that are still missing, per section. */
export function missingDetails(resume: IResumeData): Record<EditorSection, string[]> {
	const p = resume.personalDetails;
	const personal: string[] = [];
	if (blank(p.firstName)) personal.push("First name");
	if (blank(p.lastName)) personal.push("Last name");
	if (blank(p.email)) personal.push("Email");
	else if (!EMAIL.test(p.email.trim())) personal.push("A valid email");
	if (blank(p.contactNumbers.contactPhoneNumber)) personal.push("Phone");
	if (blank(p.address.city)) personal.push("City");

	const experience = resume.employmentInfo.flatMap((job, i) => {
		const name = String(job.jobTitle || job.companyName || "").trim() || `Job ${i + 1}`;
		const missing: string[] = [];
		if (blank(job.jobTitle)) missing.push("job title");
		if (blank(job.companyName)) missing.push("company");
		if (blank(job.joiningDate)) missing.push("start date");
		if (!job.currentEmployer && blank(job.leavingDate)) missing.push("end date");
		return missing.length ? [`${name}: ${missing.join(", ")}`] : [];
	});

	const education = resume.education.flatMap((edu, i) => {
		const name = edu.course.trim() || edu.university.trim() || `Education ${i + 1}`;
		const missing: string[] = [];
		if (blank(edu.course)) missing.push("degree or course");
		if (blank(edu.university)) missing.push("institute");
		if (blank(edu.graduationYear)) missing.push("graduation date");
		return missing.length ? [`${name}: ${missing.join(", ")}`] : [];
	});

	const projects = resume.projects.flatMap((project, i) => (blank(project.projectTitle) ? [`Project ${i + 1}: title`] : []));

	const publications = resume.publications.flatMap((pub, i) => (blank(pub.title) ? [`Publication ${i + 1}: title`] : []));

	return { personal, experience, education, projects, skills: [], publications };
}

export function wordCount(text: string): number {
	return text.trim() ? text.trim().split(/\s+/).length : 0;
}
