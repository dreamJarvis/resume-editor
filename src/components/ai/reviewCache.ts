import { ReviewResponse } from "../../api/types";
import { IResumeData } from "../../services/types";

type CachedReview = { key: string; jobDescription: string; review: ReviewResponse };

/**
 * The last AI review, kept while the app is open so coming back to the review page
 * shows it again instead of spending another AI use on the same resume.
 * Logging out forgets it, so the next account in this tab never sees it.
 */
let last: CachedReview | null = null;

const keyFor = (resume: IResumeData, jobDescription: string) => JSON.stringify([resume, jobDescription.trim()]);

export const aiReviewCache = {
	/** The cached review, if it was made for this exact resume. */
	get(resume: IResumeData): CachedReview | null {
		return last && last.key === keyFor(resume, last.jobDescription) ? last : null;
	},
	set(resume: IResumeData, jobDescription: string, review: ReviewResponse) {
		last = { key: keyFor(resume, jobDescription), jobDescription: jobDescription.trim(), review };
	},
	clear() {
		last = null;
	},
};
