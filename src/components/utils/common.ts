/** @format */

import { IEducationInfo, IEmploymentInfo, IProjectInfo } from "../../services/types";

/** Whole months between two dates, in either order. */
export const getTotalExperienceInMonths = (
	leavingDate: Date,
	joiningDate: Date
) => {
	const months =
		(leavingDate.getFullYear() - joiningDate.getFullYear()) * 12 +
		(leavingDate.getMonth() - joiningDate.getMonth());
	return Number.isFinite(months) ? Math.abs(months) : 0;
};

let idCounter = 0;
/** Unique within a session; entries are edited and targeted by suggestions by id. */
export const newNumericId = (): number => {
	idCounter = (idCounter + 1) % 1000;
	return Date.now() * 1000 + idCounter;
};
export const newStringId = (): string =>
	`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const getInitializedEducationData = (
	educationInfo: IEducationInfo | null
): IEducationInfo => {
	return {
		id: educationInfo?.id ?? newNumericId(),
		education: educationInfo?.education ?? "",
		university: educationInfo?.university ?? "",
		course: educationInfo?.course ?? "",
		specialization: educationInfo?.specialization ?? "",
		courseType: educationInfo?.courseType ?? "",
		startingYear: educationInfo?.startingYear ?? getTodaysDateISOFormat(),
		graduationYear: educationInfo?.graduationYear ?? getTodaysDateISOFormat(),
		gradingSystem: educationInfo?.gradingSystem ?? "no",
		marks: educationInfo?.marks ?? "no",
		completed: educationInfo?.completed ?? "no",
	};
};

export const getInitializedEmploymentInfo = (
	employmentInfo: IEmploymentInfo | null
): IEmploymentInfo => {
	return {
		id: employmentInfo?.id ?? newNumericId(),
		currentEmployer: employmentInfo?.currentEmployer ?? false,
		employmenttype: employmentInfo?.employmenttype ?? "",
		totalExperience: employmentInfo?.totalExperience ?? 0,
		companyName: employmentInfo?.companyName ?? "",
		jobTitle: employmentInfo?.jobTitle ?? "",
		joiningDate: employmentInfo?.joiningDate ?? "",
		leavingDate: employmentInfo?.leavingDate ?? getTodaysDateISOFormat(),
		skills: employmentInfo?.skills ?? [],
		jobProfile: employmentInfo?.jobProfile ?? "",
		noticePeriod: employmentInfo?.noticePeriod ?? "",
	};
};

export const getInitializedProjectInfo = (
	projectInfo: IProjectInfo | null
): IProjectInfo => {
	return {
		id: projectInfo?.id ?? newStringId(),
		projectTitle: projectInfo?.projectTitle ?? "",
		projectAssociation: projectInfo?.projectAssociation ?? "",
		client: projectInfo?.client ?? "",
		projectStatus: projectInfo?.projectStatus ?? "",
		started: projectInfo?.started ?? getTodaysDateISOFormat(),
		completed: projectInfo?.completed ?? getTodaysDateISOFormat(),
		projectDetails: projectInfo?.projectDetails ?? "",
		skillsUsed: projectInfo?.skillsUsed ?? [],
		liveLink: projectInfo?.liveLink ?? "",
		repositoryLink: projectInfo?.repositoryLink ?? "",
	};
};

export const getTodaysDateISOFormat = (): string => {
	return new Date().toISOString().split("T")[0];
};
