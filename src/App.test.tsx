/** @format */

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { createMemoryRouter, Navigate, RouterProvider, RouteObject } from "react-router-dom";
import { api, ownLlmStore, tokenStore } from "./api/client";
import { listLocalModels, testLocalModel } from "./api/localModel";
import { AiAllowance, Recommendations, ReviewResponse, Suggestion, Usage, User } from "./api/types";
import App from "./App";
import { AuthProvider } from "./auth/AuthContext";
import { aiReviewCache } from "./components/ai/reviewCache";
import { AiSettings } from "./pages/AiSettings";
import { AtsReview } from "./pages/AtsReview";
import { ConvertToPDF } from "./components/resume/view/ConvertToPDF";
import { Dashboard } from "./pages/Dashboard";
import { Register } from "./pages/auth/Register";
import { Login } from "./pages/auth/Login";
import { Jobs } from "./pages/Jobs";
import { replaceResume } from "./services/resumeReducers";
import { IResumeData } from "./services/types";
import { store } from "./store";

// These render the whole app (MUI header, side panel, page) in jsdom, where role
// queries over that much markup can take several seconds on a laptop.
jest.setTimeout(30_000);

jest.mock("./api/client", () => {
	const actual = jest.requireActual("./api/client");
	const fn = () => jest.fn();
	return {
		...actual,
		api: {
			health: fn(),
			register: fn(),
			login: fn(),
			me: fn(),
			getResume: fn(),
			saveResume: fn(),
			uploadResume: fn(),
			analyze: fn(),
			apply: fn(),
			recommendations: fn(),
			testOwnKey: fn(),
		},
	};
});

jest.mock("./api/localModel", () => ({
	...jest.requireActual("./api/localModel"),
	listLocalModels: jest.fn(),
	testLocalModel: jest.fn(),
}));

const mocked = api as jest.Mocked<typeof api>;

const user: User = {
	id: 7,
	email: "asha@example.com",
	firstName: "Asha",
	lastName: "Verma",
	githubUrl: "https://github.com/asha",
	linkedinUrl: "https://www.linkedin.com/in/asha",
	plan: "free",
	createdAt: "2026-12-01T00:00:00Z",
};

const allowance = (remaining: number, limit = 10): AiAllowance => ({
	limit,
	used: limit - remaining,
	remaining,
	resetsAt: "2026-12-17T00:00:00.000Z",
});

const usage = (ai: AiAllowance = allowance(10)): Usage => ({ plan: "free", hasResume: true, ai });

const resume: IResumeData = {
	personalDetails: {
		about: "I am a developer.",
		firstName: "Asha",
		lastName: "Verma",
		image: "",
		dob: "1998-01-01",
		availableToJoin: "",
		address: { street: "", city: "Bengaluru", state: "", pincode: "" },
		email: "asha@example.com",
		contactNumbers: { contactPhoneNumber: "9845012345" },
		additionalInfo: { linkedIn: "", portfolio: "", github: "" },
	},
	education: [],
	employmentInfo: [],
	projects: [],
	skills: [],
	publications: [],
};

const report = (score: number) => ({
	score,
	grade: "Fair" as const,
	categories: [{ id: "skills" as const, label: "Skills", earned: 5, max: 15, checks: [] }],
	keywords: { source: "role" as const, target: "Frontend Developer", matched: ["React"], missing: ["Redux"] },
});

function renderRoutes(routes: RouteObject[], initialEntry: string) {
	const router = createMemoryRouter(routes, { initialEntries: [initialEntry] });
	render(
		<Provider store={store}>
			<AuthProvider>
				<RouterProvider router={router} />
			</AuthProvider>
		</Provider>
	);
	return { router };
}

/** The app shell (nav, top bar, saved-resume sync) around one page. */
function renderSignedIn(
	path: string,
	element: JSX.Element,
	ai = allowance(10),
	{ saved = resume }: { saved?: IResumeData } = {}
) {
	tokenStore.set("token");
	mocked.me.mockResolvedValue({ user, usage: usage(ai) });
	mocked.getResume.mockResolvedValue({ resume: saved, updatedAt: "2026-12-10T00:00:00Z", usage: usage(ai) });
	return renderRoutes(
		[
			{ path: "/resume-editor/login", element: <Login /> },
			{ path: "/", element: <App />, children: [{ path: path.slice(1), element }] },
		],
		path
	);
}

const emptyResume: IResumeData = {
	...resume,
	personalDetails: { ...resume.personalDetails, about: "", contactNumbers: { contactPhoneNumber: "" }, address: { ...resume.personalDetails.address, city: "" } },
};

const rulesReview: ReviewResponse = { report: report(40), ai: { used: false }, suggestions: [] };

beforeEach(() => {
	jest.resetAllMocks();
	localStorage.clear();
	aiReviewCache.clear();
	store.dispatch(replaceResume(resume));
	mocked.health.mockResolvedValue({ ok: true, llm: { provider: "ollama", model: "llama3.1:8b", available: true }, ownKey: { enabled: true } });
	mocked.analyze.mockResolvedValue(rulesReview);
});

test("sends signed-out visitors to the login page", async () => {
	renderRoutes(
		[
			{ path: "/resume-editor/login", element: <Login /> },
			{ path: "/", element: <App />, children: [{ path: "resume-editor/", element: <p>dashboard</p> }] },
		],
		"/resume-editor/"
	);
	expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();
	expect(screen.queryByText("dashboard")).not.toBeInTheDocument();
});

test("registration requires GitHub and LinkedIn profile URLs", async () => {
	mocked.register.mockResolvedValue({ token: "t", user, usage: usage() });
	renderRoutes(
		[
			{ path: "/resume-editor/register", element: <Register /> },
			{ path: "/resume-editor/", element: <p>dashboard</p> },
		],
		"/resume-editor/register"
	);
	userEvent.type(screen.getByLabelText(/First name/), "Asha");
	userEvent.type(screen.getByLabelText(/Last name/), "Verma");
	userEvent.type(screen.getByLabelText(/Email/), "asha@example.com");
	userEvent.type(screen.getByLabelText(/Password/), "s3cure-pass");
	userEvent.type(screen.getByLabelText(/GitHub profile/), "https://gitlab.com/asha");
	userEvent.click(screen.getByRole("button", { name: "Create account" }));

	expect(screen.getByText("Your GitHub profile, like https://github.com/username")).toBeInTheDocument();
	expect(screen.getByText("Your LinkedIn profile, like https://www.linkedin.com/in/your-name")).toBeInTheDocument();
	expect(mocked.register).not.toHaveBeenCalled();

	userEvent.clear(screen.getByLabelText(/GitHub profile/));
	userEvent.type(screen.getByLabelText(/GitHub profile/), "github.com/asha");
	userEvent.type(screen.getByLabelText(/LinkedIn profile/), "linkedin.com/in/asha-verma");
	userEvent.click(screen.getByRole("button", { name: "Create account" }));

	expect(await screen.findByText("dashboard")).toBeInTheDocument();
	expect(mocked.register).toHaveBeenCalledWith({
		firstName: "Asha",
		lastName: "Verma",
		email: "asha@example.com",
		password: "s3cure-pass",
		githubUrl: "github.com/asha",
		linkedinUrl: "linkedin.com/in/asha-verma",
	});
	expect(tokenStore.get()).toBe("t");
});

test("ATS review applies only the chosen fixes, saves, and reports the new score", async () => {
	const suggestion = (s: Partial<Suggestion> & Pick<Suggestion, "id" | "title">): Suggestion => ({
		category: "skills",
		severity: "medium",
		detail: "",
		source: "rules",
		impact: 2,
		...s,
	});
	const review: ReviewResponse = {
		report: report(60),
		ai: { used: false, error: "Could not reach the model server" },
		suggestions: [
			suggestion({ id: "skills", title: "List the skills you already use at work", patch: { type: "addSkills", skills: ["React"] } }),
			suggestion({
				id: "summary",
				title: "Replace your summary with a fact-based one",
				patch: { type: "setSummary", value: "Frontend developer skilled in React." },
				before: "I am a developer.",
			}),
			suggestion({
				id: "keywords",
				title: "Add missing keywords for Frontend Developer",
				patch: { type: "addSkills", skills: ["Redux"] },
				requiresConfirmation: true,
			}),
			suggestion({ id: "metrics", title: "Quantify your impact", category: "experience" }),
		],
	};
	const updated = { ...resume, skills: [{ id: 1, skill: "React", softwareVersion: "", lastUsed: "", usedFrom: "", usedTill: "" }] };
	mocked.analyze.mockResolvedValue(review);
	mocked.apply.mockResolvedValue({ resume: updated, report: report(64), previousScore: 60 });
	mocked.saveResume.mockResolvedValue({ resume: updated, updatedAt: "2026-12-16T00:00:00Z", created: false, unchanged: false, usage: usage() });

	renderSignedIn("/resume-editor/review", <AtsReview />);

	expect(await screen.findByText("Fixes we can apply (3)")).toBeInTheDocument();
	// Opening the page runs the free rule-based check, not an AI review.
	expect(mocked.analyze).toHaveBeenCalledWith({ resume, jobDescription: undefined, quick: true });
	expect(screen.getByText(/The AI model isn't available/)).toBeInTheDocument();
	// Facts already in the resume are pre-selected; replacing the summary or adding unproven skills is opt-in.
	expect(screen.getByRole("checkbox", { name: "Apply: List the skills you already use at work" })).toBeChecked();
	expect(screen.getByRole("checkbox", { name: "Apply: Replace your summary with a fact-based one" })).not.toBeChecked();
	expect(screen.getByRole("checkbox", { name: "Apply: Add missing keywords for Frontend Developer" })).not.toBeChecked();
	expect(screen.getByText("Only apply this if it is true for you.")).toBeInTheDocument();
	expect(screen.getByText("Things only you can add (1)")).toBeInTheDocument();

	userEvent.click(screen.getByRole("button", { name: "Apply and save" }));

	expect(await screen.findByText(/Applied 1 change and saved your resume\. ATS score 60 → 64\./)).toBeInTheDocument();
	expect(mocked.apply).toHaveBeenCalledWith({ resume, patches: [{ type: "addSkills", skills: ["React"] }], jobDescription: undefined });
	expect(mocked.saveResume).toHaveBeenCalledWith(updated);
	expect(store.getState().skills.map((s) => s.skill)).toEqual(["React"]);
	await waitFor(() => expect(mocked.analyze).toHaveBeenLastCalledWith({ resume: updated, jobDescription: undefined, quick: true }));
});

test("ticking a fix only unticks fixes that rewrite the same text, and the page says so", async () => {
	const rewrite = (id: string, title: string, employmentId: number): Suggestion => ({
		id,
		title,
		category: "experience",
		severity: "medium",
		detail: "",
		source: "ai",
		impact: 2,
		patch: { type: "setEmploymentDescription", employmentId, value: `• ${title}` },
		before: "Worked on things.",
	});
	mocked.analyze.mockResolvedValue({
		report: report(60),
		ai: { used: false },
		suggestions: [
			rewrite("verbs", "Start bullets with action verbs", 1),
			rewrite("numbers", "Add numbers to your results", 1),
			rewrite("other-job", "Tighten your internship bullets", 2),
			{ id: "skills", title: "List the skills you already use at work", category: "skills", severity: "medium", detail: "", source: "rules", impact: 2, patch: { type: "addSkills", skills: ["React"] } },
			{ id: "ai-skills", title: "Add skills used at work", category: "skills", severity: "medium", detail: "", source: "ai", impact: 2, patch: { type: "addSkills", skills: ["React"] } },
		],
	});

	renderSignedIn("/resume-editor/review", <AtsReview />);
	const box = (title: string) => screen.findByRole("checkbox", { name: `Apply: ${title}` });

	// One rewrite per job is ticked to start with; the competing one says why it is not.
	expect(await box("Start bullets with action verbs")).toBeChecked();
	expect(await box("Add numbers to your results")).not.toBeChecked();
	expect(screen.getByText(/Rewrites the same text as “Start bullets with action verbs”, so you can tick only one of them\./)).toBeInTheDocument();
	expect(screen.getByText(/Rewrites the same text as “Add numbers to your results”/)).toBeInTheDocument();
	expect(await box("Tighten your internship bullets")).toBeChecked();
	// Skill fixes only add skills, so they never replace each other.
	expect(await box("List the skills you already use at work")).toBeChecked();
	expect(await box("Add skills used at work")).toBeChecked();
	expect(screen.queryByText(/Rewrites the same text as “(List the skills|Add skills used)/)).not.toBeInTheDocument();

	userEvent.click(await box("Add numbers to your results"));
	expect(await box("Add numbers to your results")).toBeChecked();
	expect(await box("Start bullets with action verbs")).not.toBeChecked();
	// Fixes for other places stay ticked.
	expect(await box("Tighten your internship bullets")).toBeChecked();
	expect(await box("List the skills you already use at work")).toBeChecked();

	// Unticking one leaves the rest alone.
	userEvent.click(await box("List the skills you already use at work"));
	expect(await box("List the skills you already use at work")).not.toBeChecked();
	expect(await box("Add skills used at work")).toBeChecked();
	expect(await box("Add numbers to your results")).toBeChecked();
	expect(await box("Tighten your internship bullets")).toBeChecked();
});

test("job cards show the shortlist chance and open the job site in a new tab", async () => {
	const recommendations: Recommendations = {
		atsScore: 72,
		profile: {
			headline: "Frontend Developer · 4+ yrs",
			summary: "Builds React storefronts.",
			seniority: "mid",
			yearsOfExperience: 4.5,
			roles: [{ title: "Frontend Developer", family: "frontend", fit: 0.9 }],
			topSkills: ["React"],
			source: "rules",
		},
		searches: [
			{
				role: "Frontend Developer",
				family: "frontend",
				fit: 0.9,
				probability: 88,
				label: "High",
				sites: [{ siteId: "naukri", site: "Naukri", url: "https://www.naukri.com/frontend-developer-jobs-in-bengaluru?k=Frontend+Developer" }],
			},
		],
		listings: [
			{
				id: "j1",
				title: "React Engineer",
				company: "Shop Inc",
				location: "Bengaluru",
				remote: false,
				url: "https://jobs.example.com/react",
				source: "Jooble",
				publisher: "foundit.in",
				description: "",
				tags: [],
				match: { probability: 81, label: "High", relevant: true, matchedSkills: ["React"], missingSkills: ["GraphQL"], reasons: ["Matches 1 of 2 skills in the posting"] },
			},
			{
				id: "j2",
				title: "Frontend Engineer",
				company: "Pay Co",
				location: "Bengaluru, Karnataka, IN",
				remote: false,
				url: "https://www.linkedin.com/jobs/view/123",
				source: "JSearch",
				publisher: "LinkedIn",
				description: "",
				tags: [],
				match: { probability: 74, label: "High", relevant: true, matchedSkills: ["React"], missingSkills: [], reasons: [] },
			},
		],
		sources: [
			{ name: "JSearch", ok: true, count: 1 },
			{ name: "Jooble", ok: true, count: 1 },
		],
	};
	mocked.recommendations.mockResolvedValue(recommendations);
	renderSignedIn("/resume-editor/jobs", <Jobs />);

	expect(await screen.findByText("React Engineer")).toBeInTheDocument();
	expect(mocked.recommendations).toHaveBeenCalledWith({ resume, location: "Bengaluru", remote: false });
	expect(screen.getByText("81% · High")).toBeInTheDocument();
	expect(screen.getByText("foundit.in via Jooble")).toBeInTheDocument();
	expect(screen.getByText("LinkedIn via JSearch")).toBeInTheDocument();
	expect(screen.queryByText(/don't share their listings/)).not.toBeInTheDocument();

	const [apply] = screen.getAllByRole("link", { name: /View and apply/ });
	expect(apply).toHaveAttribute("href", "https://jobs.example.com/react");
	expect(apply).toHaveAttribute("target", "_blank");
	expect(apply).toHaveAttribute("rel", "noopener noreferrer");

	expect(screen.getByText("Estimated chance for Frontend Developer roles")).toBeInTheDocument();
	const naukri = screen.getByRole("link", { name: /Naukri/ });
	expect(naukri).toHaveAttribute("target", "_blank");
	expect(naukri).toHaveAttribute("href", "https://www.naukri.com/frontend-developer-jobs-in-bengaluru?k=Frontend+Developer");
});

test("with only remote-job boards set up, the page says where LinkedIn, Indeed and Naukri jobs are", async () => {
	mocked.recommendations.mockResolvedValue({
		atsScore: 72,
		profile: { headline: "Frontend Developer", summary: "", seniority: "mid", yearsOfExperience: 4, roles: [], topSkills: [], source: "rules" },
		searches: [],
		listings: [],
		sources: [{ name: "Himalayas", ok: true, count: 0 }],
	});
	renderSignedIn("/resume-editor/jobs", <Jobs />);
	expect(await screen.findByText(/These are remote jobs from Himalayas\. LinkedIn, Indeed and Naukri don't share their listings/)).toBeInTheDocument();
});

test("AI suggestions run only on request and spend the daily allowance", async () => {
	const rules: ReviewResponse = { report: report(60), ai: { used: false }, suggestions: [] };
	mocked.analyze.mockImplementation(async (input) => {
		if (input.quick) return rules;
		return mocked.analyze.mock.calls.filter(([i]) => !i.quick).length === 1
			? { ...rules, ai: { used: true, via: "server", model: "llama3.1:8b", overall: "Strong frontend profile." }, aiAllowance: allowance(0, 2) }
			: { ...rules, ai: { used: false, limited: true }, aiAllowance: allowance(0, 2) };
	});
	renderSignedIn("/resume-editor/review", <AtsReview />, allowance(1, 2));

	expect(await screen.findByText(/Rule-based suggestions\. Choose “Get AI suggestions”/)).toBeInTheDocument();
	expect(mocked.analyze).toHaveBeenCalledTimes(1);
	expect(await screen.findByText("Uses 1 of your 1 AI uses left today.")).toBeInTheDocument();
	expect(screen.getByRole("link", { name: "1 of 2 AI uses left today" })).toHaveAttribute("href", "/resume-editor/ai");

	userEvent.click(screen.getByRole("button", { name: "Get AI suggestions" }));
	expect(await screen.findByText("Strong frontend profile.")).toBeInTheDocument();
	expect(mocked.analyze).toHaveBeenLastCalledWith({ resume, jobDescription: undefined, quick: false });
	// The top bar follows the allowance the server returned, and the AI button turns off at zero.
	expect(await screen.findByRole("link", { name: "0 of 2 AI uses left today" })).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Get AI suggestions" })).toBeDisabled();
	expect(screen.getByText(/No AI uses left today; they reset at/)).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Check with rules" })).toBeEnabled();
});

test("when the allowance is used up, the page says why and points to the own-key option", async () => {
	mocked.analyze.mockResolvedValue({ report: report(60), ai: { used: false, limited: true }, aiAllowance: allowance(0, 10), suggestions: [] });
	renderSignedIn("/resume-editor/review", <AtsReview />, allowance(1, 10));
	userEvent.click(await screen.findByRole("button", { name: "Get AI suggestions" }));
	expect(await screen.findByText(/You have used today's 10 free AI uses, so these are rule-based suggestions\./)).toBeInTheDocument();
	expect(screen.getByRole("link", { name: "Use your own model" })).toHaveAttribute("href", "/resume-editor/ai");
});

test("own API key: tested before saving, kept in this browser, removed on logout", async () => {
	mocked.health.mockResolvedValue({
		ok: true,
		llm: { provider: "ollama", model: "llama3.1:8b", available: false, reason: "Model is not pulled" },
		ownKey: { enabled: true },
		freeDailyAiLimit: 10,
	});
	mocked.testOwnKey
		.mockResolvedValueOnce({ ok: true, models: ["llama-a", "llama-b"], modelListed: null })
		.mockResolvedValueOnce({ ok: false, models: ["llama-a", "llama-b"], modelListed: false, error: "The AI provider returned 404; check the base URL and model name" })
		.mockResolvedValueOnce({ ok: true, models: ["llama-a", "llama-b"], modelListed: true, latencyMs: 800 });
	renderSignedIn("/resume-editor/ai", <AiSettings />);

	expect(await screen.findByText(/The server's AI model is not available right now/)).toBeInTheDocument();
	expect(screen.getByText(/left today · resets at/)).toBeInTheDocument();

	userEvent.type(screen.getByLabelText(/^API key/), "gsk_test1234");
	userEvent.click(screen.getByRole("button", { name: "Load models" }));
	expect(await screen.findByText("The key works. Choose one of 2 models.")).toBeInTheDocument();
	expect(mocked.testOwnKey).toHaveBeenCalledWith({ baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk_test1234" });

	// A model that does not answer is not saved.
	userEvent.type(screen.getByRole("combobox", { name: /^Model/ }), "no-such-model");
	userEvent.click(screen.getByRole("button", { name: "Test and save" }));
	expect(await screen.findByText(/Not saved: The AI provider returned 404/)).toBeInTheDocument();
	expect(ownLlmStore.get()).toBeNull();

	userEvent.clear(screen.getByRole("combobox", { name: /^Model/ }));
	userEvent.type(screen.getByRole("combobox", { name: /^Model/ }), "llama-b");
	userEvent.click(screen.getByRole("button", { name: "Test and save" }));
	expect(await screen.findByText(/Connected: llama-b answered in 0\.8 s/)).toBeInTheDocument();
	expect(ownLlmStore.get()).toEqual({ providerId: "groq", baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk_test1234", model: "llama-b" });
	expect(screen.getByText(/key •••• 1234/)).toBeInTheDocument();
	expect(screen.getByRole("link", { name: "AI: your own key" })).toBeInTheDocument();

	// Logging out forgets the key and the last AI review.
	aiReviewCache.set(resume, "", rulesReview);
	userEvent.click(screen.getByRole("button", { name: "Account menu" }));
	userEvent.click(await screen.findByRole("menuitem", { name: "Log out" }));
	await waitFor(() => expect(ownLlmStore.get()).toBeNull());
	expect(aiReviewCache.get(resume)).toBeNull();
});

test("a model on this computer: found and tested from the browser, then AI has no daily limit", async () => {
	mocked.health.mockResolvedValue({ ok: true, llm: { provider: "ollama", model: "llama3.1:8b", available: true }, ownKey: { enabled: true }, freeDailyAiLimit: 10 });
	(listLocalModels as jest.Mock).mockResolvedValue(["llama3.1:8b", "qwen2.5:7b"]);
	(testLocalModel as jest.Mock).mockResolvedValue({ ok: true, models: ["llama3.1:8b", "qwen2.5:7b"], latencyMs: 2000 });
	renderSignedIn("/resume-editor/ai", <AiSettings />, allowance(0, 10));

	userEvent.click(await screen.findByRole("combobox", { name: /^Provider/ }));
	userEvent.click(await screen.findByRole("option", { name: "Ollama on this computer" }));
	expect(screen.getByLabelText(/^Address on this computer/)).toHaveValue("http://localhost:11434");
	// Ollama has no key; the page says how to set it up.
	expect(screen.queryByLabelText(/^API key/)).not.toBeInTheDocument();
	expect(screen.getByText(/ollama pull llama3\.1:8b/)).toBeInTheDocument();
	expect(screen.getByText(/This browser runs the model/)).toBeInTheDocument();

	userEvent.click(screen.getByRole("button", { name: "Load models" }));
	expect(await screen.findByText("Found 2 models on this computer.")).toBeInTheDocument();
	expect(listLocalModels).toHaveBeenCalledWith({ local: "ollama", baseUrl: "http://localhost:11434", apiKey: "" });

	userEvent.type(screen.getByRole("combobox", { name: /^Model/ }), "llama3.1:8b");
	userEvent.click(screen.getByRole("button", { name: "Test and save" }));
	expect(await screen.findByText(/Connected: llama3\.1:8b answered in 2\.0 s\. .* run on this computer, with no daily limit\./)).toBeInTheDocument();
	expect(mocked.testOwnKey).not.toHaveBeenCalled();
	expect(ownLlmStore.get()).toEqual({ providerId: "ollama-local", baseUrl: "http://localhost:11434", apiKey: "", model: "llama3.1:8b", local: "ollama" });
	expect(screen.getByText(/http:\/\/localhost:11434 · no daily limit/)).toBeInTheDocument();
	expect(screen.getByRole("link", { name: "AI: on this computer" })).toBeInTheDocument();
});

test("when the server runs its own model, AI is unlimited and the page says why", async () => {
	mocked.health.mockResolvedValue({ ok: true, llm: { provider: "ollama", model: "llama3.1:8b", available: true }, ownKey: { enabled: true }, freeDailyAiLimit: null });
	renderSignedIn("/resume-editor/ai", <AiSettings />, { limit: null, used: 4, remaining: null, resetsAt: "2026-12-17T00:00:00.000Z" });
	expect(await screen.findByText("Unlimited. This server runs its own open-source model, so AI uses are not counted.")).toBeInTheDocument();
	expect(screen.queryByText(/Each AI review, each CV read by AI/)).not.toBeInTheDocument();
	expect(screen.getByRole("link", { name: "Unlimited AI" })).toBeInTheDocument();
});

test("when the server has no AI model, the pages point to adding your own", async () => {
	mocked.health.mockResolvedValue({ ok: true, llm: { provider: "none", model: "llama3.1:8b", available: false, reason: "no AI model is set up on this server" }, ownKey: { enabled: true }, freeDailyAiLimit: null });
	renderSignedIn("/resume-editor/ai", <AiSettings />, { limit: null, used: 0, remaining: null, resetsAt: "2026-12-17T00:00:00.000Z", serverModel: false });
	expect(await screen.findByText(/This server has no AI model, so AI runs only on a model you add below/)).toBeInTheDocument();
	expect(screen.queryByText(/This server runs its own open-source model/)).not.toBeInTheDocument();
	expect(screen.queryByText(/The server's AI model is not available/)).not.toBeInTheDocument();
	expect(screen.getByRole("link", { name: "Add your AI model" })).toBeInTheDocument();
});

test("with a model on this computer, AI review stays available after the free uses run out", async () => {
	ownLlmStore.set({ providerId: "ollama-local", baseUrl: "http://localhost:11434", apiKey: "", model: "llama3.1:8b", local: "ollama" });
	mocked.analyze.mockImplementation(async (input) =>
		input.quick
			? rulesReview
			: { ...rulesReview, ai: { used: false, via: "local", model: "llama3.1:8b", error: "Could not reach http://localhost:11434 from this page." } }
	);
	renderSignedIn("/resume-editor/review", <AtsReview />, allowance(0, 10));
	expect(await screen.findByText("Runs on llama3.1:8b on this computer, with no daily limit.")).toBeInTheDocument();
	userEvent.click(screen.getByRole("button", { name: "Get AI suggestions" }));
	expect(await screen.findByText(/The model on this computer didn't answer \(Could not reach http:\/\/localhost:11434/)).toBeInTheDocument();
	expect(screen.getByRole("link", { name: "Check its settings" })).toHaveAttribute("href", "/resume-editor/ai");
});

const editorPanel = () => screen.findByRole("dialog", { name: "Resume editor" });

test("the dashboard offers Upload or Build, and Build fills the draft in the side panel", async () => {
	renderSignedIn("/resume-editor/", <Dashboard />, allowance(10), { saved: emptyResume });

	expect(await screen.findByText("Upload your resume")).toBeInTheDocument();
	expect(screen.getByText("Build your resume")).toBeInTheDocument();
	userEvent.click(screen.getByRole("button", { name: "Start building" }));

	const panel = within(await editorPanel());
	expect(panel.getByRole("tab", { name: "Personal" })).toHaveAttribute("aria-selected", "true");
	userEvent.type(panel.getByLabelText(/^Phone/), "9845012345");
	userEvent.type(panel.getByLabelText(/^City/), "Pune");
	expect(store.getState().personalDetails.contactNumbers.contactPhoneNumber).toBe("9845012345");
	expect(store.getState().personalDetails.address.city).toBe("Pune");
	// The draft is ahead of the saved resume.
	expect(screen.getAllByText("Unsaved changes").length).toBeGreaterThan(0);

	userEvent.click(panel.getByRole("button", { name: "Next: Experience" }));
	userEvent.click(panel.getByRole("button", { name: "Add experience" }));
	userEvent.type(panel.getByLabelText(/^Job title/), "Frontend Developer");
	userEvent.type(panel.getByLabelText(/^Company/), "Shop Inc");
	expect(store.getState().employmentInfo).toMatchObject([{ jobTitle: "Frontend Developer", companyName: "Shop Inc" }]);

	// Deleting can be undone.
	userEvent.click(panel.getByRole("button", { name: "Delete Frontend Developer · Shop Inc" }));
	expect(store.getState().employmentInfo).toHaveLength(0);
	userEvent.click(await screen.findByRole("button", { name: "Undo" }));
	expect(store.getState().employmentInfo).toHaveLength(1);

	userEvent.click(panel.getByRole("tab", { name: "Skills" }));
	userEvent.type(panel.getByLabelText(/^Skills/), "React, TypeScript,");
	expect(store.getState().skills.map((s) => s.skill)).toEqual(["React", "TypeScript"]);
});

test("each save replaces the saved resume, as often as you like", async () => {
	mocked.saveResume.mockImplementation(async (sent) => ({ resume: sent, updatedAt: "2026-12-16T00:00:00Z", created: false, unchanged: false, usage: usage() }));
	renderSignedIn("/resume-editor/", <Dashboard />);
	userEvent.click(await screen.findByRole("button", { name: "Edit resume" }));
	const panel = within(await editorPanel());

	for (const city of ["Pune", "Delhi", "Goa"]) {
		userEvent.clear(panel.getByLabelText(/^City/));
		userEvent.type(panel.getByLabelText(/^City/), city);
		userEvent.click(panel.getByRole("button", { name: "Save resume" }));
		expect(await screen.findByText("Resume saved.")).toBeInTheDocument();
		expect(panel.getByRole("button", { name: "Save resume" })).toBeDisabled();
		userEvent.click(screen.getByRole("button", { name: "Close" }));
		await waitFor(() => expect(screen.queryByText("Resume saved.")).not.toBeInTheDocument());
		expect(mocked.saveResume).toHaveBeenLastCalledWith(expect.objectContaining({ personalDetails: expect.objectContaining({ address: expect.objectContaining({ city }) }) }));
	}
	expect(mocked.saveResume).toHaveBeenCalledTimes(3);
	expect(screen.queryByRole("dialog", { name: /update/i })).not.toBeInTheDocument();
});

test("an uploaded CV replaces the draft and opens in the side panel", async () => {
	const parsed: IResumeData = {
		...resume,
		personalDetails: { ...resume.personalDetails, firstName: "Rahul", lastName: "Sharma" },
		skills: [{ id: 1, skill: "Java", softwareVersion: "", lastUsed: "", usedFrom: "", usedTill: "" }],
	};
	mocked.uploadResume.mockResolvedValue({ resume: parsed, parser: "ai", ai: { used: true, via: "server" }, aiAllowance: allowance(9), report: report(70) });
	renderSignedIn("/resume-editor/", <Dashboard />);

	const file = new File(["%PDF"], "cv.pdf", { type: "application/pdf" });
	userEvent.upload(await screen.findByLabelText("Resume file"), file);

	const panel = within(await editorPanel());
	expect(panel.getByText("Filled in from cv.pdf")).toBeInTheDocument();
	expect(panel.getByText(/Read by AI: 0 jobs, 0 projects, 0 education entries and 1 skill\. ATS score 70\./)).toBeInTheDocument();
	expect(panel.getByLabelText(/^First name/)).toHaveValue("Rahul");
	expect(store.getState().personalDetails.firstName).toBe("Rahul");
	expect(mocked.uploadResume).toHaveBeenCalledWith(file);
	// The page behind the open panel is hidden from assistive tech, so include hidden elements.
	expect(await screen.findByRole("link", { name: "9 of 10 AI uses left today", hidden: true })).toBeInTheDocument();
});

test("ATS advice and the old section addresses open the same panel at the right section", async () => {
	mocked.analyze.mockResolvedValue({
		report: report(50),
		ai: { used: false },
		suggestions: [{ id: "edu", title: "Add your education", category: "education", severity: "high", detail: "", source: "rules", impact: 10 }],
	});
	renderSignedIn("/resume-editor/review", <AtsReview />);
	userEvent.click(await screen.findByRole("button", { name: "Edit education" }));
	const panel = within(await editorPanel());
	expect(panel.getByRole("tab", { name: "Education" })).toHaveAttribute("aria-selected", "true");
	expect(panel.getByRole("button", { name: "Add education" })).toBeInTheDocument();
});

test("old one-page editor addresses open the side panel", async () => {
	tokenStore.set("token");
	mocked.me.mockResolvedValue({ user, usage: usage() });
	mocked.getResume.mockResolvedValue({ resume, updatedAt: "2026-12-10T00:00:00Z", usage: usage() });
	const { router } = renderRoutes(
		[
			{ path: "/resume-editor/login", element: <Login /> },
			{
				path: "/",
				element: <App />,
				children: [
					{ path: "resume-editor/", element: <Dashboard /> },
					{ path: "resume-editor/employment", element: <Navigate to='/resume-editor/?edit=experience' replace /> },
				],
			},
		],
		"/resume-editor/employment"
	);
	const panel = within(await editorPanel());
	expect(panel.getByRole("tab", { name: "Experience" })).toHaveAttribute("aria-selected", "true");
	await waitFor(() => expect(router.state.location.search).toBe(""));
	expect(router.state.location.pathname).toBe("/resume-editor/");
});

const skill = (id: number, name: string, group = "") => ({ id, skill: name, group, softwareVersion: "", lastUsed: "", usedFrom: "", usedTill: "" });

test("the preview shows the resume as it prints, and Download PDF prints it under the person's name", async () => {
	const job = { employmenttype: "full time", totalExperience: 0, skills: [], noticePeriod: "" };
	const full: IResumeData = {
		...resume,
		personalDetails: { ...resume.personalDetails, additionalInfo: { linkedIn: "https://www.linkedin.com/in/asha-verma/", github: "", portfolio: "" } },
		employmentInfo: [
			{ ...job, id: 1, currentEmployer: false, companyName: "Shop Inc", jobTitle: "Frontend Developer", joiningDate: "2021-08-01", leavingDate: "2023-03-01", jobProfile: "• Cut page load time by **40%**\n• Built the checkout" },
			{ ...job, id: 2, currentEmployer: true, companyName: "Neutrinos", jobTitle: "Software Engineer", joiningDate: "2024-04-01", leavingDate: "", jobProfile: "Owned the claims flow" },
		],
		education: [
			{ id: 1, education: "Graduation", university: "Pune University", course: "B.E.", specialization: "Computer Science", courseType: "full time", startingYear: "2016-01-01", graduationYear: "2020-01-01", gradingSystem: "Scale 10 Grading System", marks: "8.1", completed: "yes" },
		],
		skills: [skill(1, "React", "Languages & UI"), skill(2, "TypeScript", "Languages & UI"), skill(3, "Docker", "Cloud")],
		publications: [{ id: "p1", type: "White paper", title: "Demand forecasting playbook", publisher: "IJSCM Journal", date: "2024", link: "" }],
	};
	const print = jest.spyOn(window, "print").mockImplementation(() => undefined);
	const title = document.title;
	renderSignedIn("/resume-editor/convert_pdf", <ConvertToPDF />, allowance(10), { saved: full });

	const preview = within(await screen.findByRole("region", { name: "Resume preview" }));
	expect(preview.getByRole("heading", { level: 1, name: "Asha Verma" })).toBeInTheDocument();
	expect(preview.getByRole("link", { name: "linkedin.com/in/asha-verma" })).toHaveAttribute("href", "https://www.linkedin.com/in/asha-verma/");
	expect(preview.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
		"Professional Summary",
		"Work Experience",
		"Technical Skills",
		"Education & Publications",
	]);
	// The current job comes first: company in bold, then the title, dates on the right.
	expect(preview.getAllByText(/^(Neutrinos|Shop Inc)$/).map((e) => e.textContent)).toEqual(["Neutrinos", "Shop Inc"]);
	expect(preview.getByText("Apr 2024 – Present")).toBeInTheDocument();
	expect(preview.getByText("40%").tagName).toBe("STRONG");
	expect(preview.getByText("Languages & UI")).toBeInTheDocument();
	expect(preview.getByText("React, TypeScript")).toBeInTheDocument();
	expect(preview.getByText("B.E., Computer Science")).toBeInTheDocument();
	expect(preview.getByText("CGPA 8.1/10")).toBeInTheDocument();
	// Publications print under education: the kind in bold, the title quoted in italics.
	expect(preview.getByText((_, el) => el?.tagName === "P" && el.textContent === "White paper: “Demand forecasting playbook”, IJSCM Journal, 2024.")).toBeInTheDocument();
	expect(preview.getByText("White paper:").tagName).toBe("STRONG");
	expect(preview.getByText("“Demand forecasting playbook”").tagName).toBe("EM");

	userEvent.click(screen.getByRole("button", { name: "Download PDF" }));
	expect(print).toHaveBeenCalledTimes(1);
	expect(document.title).toBe("Asha_Verma_Resume");
	window.dispatchEvent(new Event("afterprint"));
	expect(document.title).toBe(title);
	print.mockRestore();
});

test("an empty resume has nothing to download yet", async () => {
	const blank: IResumeData = { ...emptyResume, personalDetails: { ...emptyResume.personalDetails, firstName: "", lastName: "" } };
	renderSignedIn("/resume-editor/convert_pdf", <ConvertToPDF />, allowance(10), { saved: blank });
	expect(await screen.findByText("Nothing to preview yet")).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Download PDF" })).toBeDisabled();
});

test("skills can be sorted into named groups", async () => {
	renderSignedIn("/resume-editor/", <Dashboard />, allowance(10), { saved: { ...resume, skills: [skill(1, "React"), skill(2, "TypeScript")] } });
	userEvent.click(await screen.findByRole("button", { name: "Edit resume" }));
	const panel = within(await editorPanel());
	userEvent.click(panel.getByRole("tab", { name: "Skills" }));

	userEvent.click(panel.getByRole("button", { name: "Sort into groups" }));
	const [first] = panel.getAllByRole("textbox", { name: "Group name" });
	userEvent.type(first, "Languages{enter}");
	userEvent.type(panel.getByRole("combobox", { name: "Skills in Group 2" }), "AWS (EC2, S3),");
	expect(store.getState().skills.map((s) => [s.skill, s.group])).toEqual([
		["React", "Languages"],
		["TypeScript", "Languages"],
		["AWS (EC2, S3)", "Group 2"],
	]);
});

test("publications are added in the side panel", async () => {
	renderSignedIn("/resume-editor/", <Dashboard />);
	userEvent.click(await screen.findByRole("button", { name: "Edit resume" }));
	const panel = within(await editorPanel());
	userEvent.click(panel.getByRole("tab", { name: "Publications" }));
	userEvent.click(panel.getByRole("button", { name: "Add publication" }));
	// The title is required: the tab is marked until it is filled in.
	expect(panel.getByText("New publication")).toBeInTheDocument();
	userEvent.type(panel.getByLabelText(/^Title/), "Demand forecasting playbook");
	userEvent.type(panel.getByLabelText(/^Type/), "White paper");
	userEvent.type(panel.getByLabelText(/^Published in/), "IJSCM Journal");
	userEvent.type(panel.getByLabelText(/^Year or date/), "2024");
	expect(store.getState().publications).toMatchObject([
		{ type: "White paper", title: "Demand forecasting playbook", publisher: "IJSCM Journal", date: "2024", link: "" },
	]);

	userEvent.click(panel.getByRole("button", { name: "Delete Demand forecasting playbook" }));
	expect(store.getState().publications).toHaveLength(0);
	userEvent.click(await screen.findByRole("button", { name: "Undo" }));
	expect(store.getState().publications).toHaveLength(1);
});
