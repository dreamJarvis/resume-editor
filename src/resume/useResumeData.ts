/** @format */

import { useMemo } from "react";
import { useSelector } from "react-redux";
import { IResumeData } from "../services/types";
import { RootState } from "../store";

/** The whole resume from Redux; a new object only when one of its sections changes. */
export function useResumeData(): IResumeData {
	const personalDetails = useSelector((state: RootState) => state.personalDetails);
	const education = useSelector((state: RootState) => state.education);
	const employmentInfo = useSelector((state: RootState) => state.employmentInfo);
	const projects = useSelector((state: RootState) => state.projects);
	const skills = useSelector((state: RootState) => state.skills);
	const publications = useSelector((state: RootState) => state.publications);
	return useMemo(
		() => ({ personalDetails, education, employmentInfo, projects, skills, publications }),
		[personalDetails, education, employmentInfo, projects, skills, publications]
	);
}
