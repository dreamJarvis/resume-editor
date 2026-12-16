/** @format */

import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import { tempPersoanlDetails } from "./constants";
import { IPublication, IResumeData, ISkill } from "./types";

/* 
	TODO: resolve webpack issue
	fetching data from a function in common.ts to fill personalDetails gives WEBPACK Error
*/
const initialState: IResumeData = {
	personalDetails: tempPersoanlDetails, // to avoid webpack issue
	education: [],
	employmentInfo: [],
	projects: [],
	skills: [],
	publications: [],
};

export const resumeDataSlice = createSlice({
	name: "resumeData",
	initialState,
	reducers: {
		addNewEmploymentData: (state, action) => {
			const updateEmploymentData = [...state.employmentInfo, action.payload];
			state.employmentInfo = updateEmploymentData;
		},
		updateEmploymentDate: (state, action) => {
			const updatedData = { ...action.payload };
			const updatedEmploymentInfo = state.employmentInfo.map((info) => {
				if (info.id === updatedData.id) return { ...info, ...updatedData };
				return info;
			});
			state.employmentInfo = updatedEmploymentInfo;
		},
		addNewEducationData: (state, action) => {
			const updateEducationData = [...state.education, action.payload];
			state.education = updateEducationData;
		},
		updateEducationData: (state, action) => {
			const updatedData = { ...action.payload };
			const updatedEducationInfo = state.education.map((info) => {
				if (info.id === updatedData.id) return { ...info, ...updatedData };
				return info;
			});
			state.education = updatedEducationInfo;
		},
		addNewProjectData: (state, action) => {
			const updateProjectData = [...state.projects, action.payload];
			state.projects = updateProjectData;
		},
		updateProjectData: (state, action) => {
			const updatedData = { ...action.payload };
			const updatedProjectInfo = state.projects.map((info) => {
				if (info.id === updatedData.id) return { ...info, ...updatedData };
				return info;
			});
			state.projects = updatedProjectInfo;
		},
		addNewSkillData: (state, action) => {
			const updateSkillData = [...state.skills, action.payload];
			state.skills = updateSkillData;
		},
		updateSkillData: (state, action) => {
			const updatedData = { ...action.payload };
			const updatedSkillInfo = state.skills.map((info) => {
				if (info.id === updatedData.id) return { ...info, ...updatedData };
				return info;
			});
			state.skills = updatedSkillInfo;
		},
		removeEmployment: (state, action: PayloadAction<number>) => {
			state.employmentInfo = state.employmentInfo.filter((info) => info.id !== action.payload);
		},
		removeEducation: (state, action: PayloadAction<number>) => {
			state.education = state.education.filter((info) => info.id !== action.payload);
		},
		removeProject: (state, action: PayloadAction<string>) => {
			state.projects = state.projects.filter((info) => info.id !== action.payload);
		},
		/** The skills list in the order the user arranged it. */
		setSkills: (state, action: PayloadAction<ISkill[]>) => {
			state.skills = action.payload;
		},
		addPublication: (state, action: PayloadAction<IPublication>) => {
			state.publications.push(action.payload);
		},
		updatePublication: (state, action: PayloadAction<IPublication>) => {
			state.publications = state.publications.map((pub) => (pub.id === action.payload.id ? action.payload : pub));
		},
		removePublication: (state, action: PayloadAction<string>) => {
			state.publications = state.publications.filter((pub) => pub.id !== action.payload);
		},
		/**
		 * Replace the whole resume: loading a saved or uploaded resume, or applying suggestions.
		 * Resumes saved before a section existed (publications) get it empty.
		 */
		replaceResume: (_state, action: PayloadAction<IResumeData>) => ({ ...initialState, ...action.payload, publications: action.payload.publications ?? [] }),
		resetResume: () => initialState,
		addPersonalData: (state, action) => {
			const updatePersonalData = {
				...state.personalDetails,
				...action.payload,
			};
			state.personalDetails = updatePersonalData;
		},
	},
});

export const {
	addPublication,
	addNewEducationData,
	addNewEmploymentData,
	addNewProjectData,
	addNewSkillData,
	addPersonalData,
	removeEducation,
	removeEmployment,
	removeProject,
	removePublication,
	replaceResume,
	resetResume,
	setSkills,
	updateEducationData,
	updateEmploymentDate,
	updateProjectData,
	updatePublication,
	updateSkillData,
} = resumeDataSlice.actions;
export default resumeDataSlice.reducer;
