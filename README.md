# ATS Resume Builder

Build an ATS-friendly resume, or upload the one you have, see what to fix to raise its ATS score, apply the fixes you pick in one go, and get job recommendations with an estimated chance of being shortlisted.

## Features

- **Accounts.** Register and log in. Registration requires your GitHub and LinkedIn profile URLs; they are validated, normalised and pre-filled into your resume.
- **Build or upload.** The dashboard offers two choices. **Build** opens the resume editor, a side panel with one tab per section (Personal, Experience, Education, Projects, Skills, Publications) that marks what is still missing. **Upload** reads a PDF, DOCX or TXT CV into the draft and opens the same panel so you can check what was read. Every "Edit" button in the app, including the ones on ATS advice, opens that panel at the right section. Edits change a draft kept in your browser; nothing counts against your free updates until you press **Save resume**.
- **Reads designed PDFs.** The PDF reader follows the page layout, not the order text is stored in, so it copes with spaced-out headings, bullets stored apart from their jobs, wrapped bullets, sidebar layouts, skills tables ("Languages & UI  Java, Go" keeps the group) and profile links that exist only behind words like "LinkedIn". Papers listed under "Education & Publications" (or a Publications section) become publications.
- **Preview & PDF.** The preview is a sheet of A4 or US Letter paper showing exactly what prints, with page breaks marked. **Download PDF** prints it through the browser (choose *Save as PDF*), so the PDF has real, selectable text and clickable links that ATS software can read. Wrap words in `**double asterisks**` in a bullet to make them bold.
- **ATS review.** A 0–100 score from 28 named checks across eight areas (contact, summary, experience, skills, education, projects, keywords, readability), so every point is explained. Paste a job description to match its keywords.
- **Suggestions you choose.** Each suggestion is either a fix the app can apply (rewritten bullets, a factual summary, missing skills, profile links), shown as before/after, or advice only you can act on (add real numbers, add a degree). Tick the fixes you want, then apply and save them together.
- **Open-source LLM review.** With a local [Ollama](https://ollama.com) model (default `llama3.1:8b`), or any OpenAI-compatible host serving an open model, the AI rewrites bullets and summaries and adds specific pointers. Without a model, everything still works with rule-based suggestions.
- **Job recommendations.** The app works out the gist of your profile (seniority, years, target roles, top skills), pulls live openings from job APIs and links you to searches on Naukri, Indeed, LinkedIn, foundit, hirist and Wellfound. Every card shows your estimated shortlist chance and opens the job site in a new tab.
- **Unlimited saves.** Saving replaces the stored resume with the current draft, as often as you like; only the latest version is kept.
- **AI limits only where AI costs money.** When the server runs its own model (Ollama), AI is unlimited. When it uses a paid hosted provider, a free account gets **10 AI uses a day** on it, then rule-based results until midnight UTC.
- **Your own model, unlimited.** Users can run a free open-source model on their own computer (Ollama, LM Studio, a llama.cpp server): their browser runs it, so AI reviews, CV reading and job profiles have no daily limit. Or they can add a key from any provider that serves open models behind the OpenAI-compatible API (Groq, OpenRouter, Together AI, DeepInfra). Either way the settings stay in their browser and are never stored on the server.

## Running it

You need Node.js 20 or later.

```bash
# 1. API (http://localhost:4000)
cd server
npm install
cp .env.example .env        # then set JWT_SECRET
npm run dev                 # restarts when src/ or .env changes

# 2. Web app (http://localhost:3000/resume-editor/), in another terminal
npm install
npm start
```

In development the web app proxies `/api` to `localhost:4000` (the `proxy` field in `package.json`). From the repository root, `npm run api` starts the API too.

### Turning on the AI review

```bash
# install Ollama from https://ollama.com, then:
ollama pull llama3.1:8b
```

The API finds it at `http://localhost:11434`. Any Ollama model works; set `LLM_MODEL`. To use a hosted open model instead (Groq, Together, OpenRouter, vLLM, LM Studio, a llama.cpp server), set:

```bash
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_API_KEY=...
LLM_MODEL=<a model id from your provider's model list>
```

The dashboard shows whether the model is reachable. If it is not, reviews and CV parsing fall back to rules, and the page says so.

For a public deployment, a hosted provider is usually the practical choice: an 8B model on a CPU-only server takes tens of seconds to minutes per review and serves only a few users at a time.

### Daily AI allowance

The allowance exists only when each use of the server's model costs money, which `LLM_METERED` says. By default that is true for `LLM_PROVIDER=openai-compatible` (a hosted provider billed per token) and false for `LLM_PROVIDER=ollama` (the server's own model): **with Ollama on the server, AI is unlimited** and nothing below applies. Set `LLM_METERED=false` for a self-hosted vLLM, LM Studio or llama.cpp server, or `true` to ration an Ollama server that is short of capacity.

When metered, free accounts get `FREE_DAILY_AI_LIMIT` AI uses a day (default 10), counted per user and reset at midnight UTC. Each of these uses one:

- an AI review (pressing “Get AI suggestions”; the rule-based check that runs when the page opens is free)
- an uploaded CV read by AI
- a new job profile, which is only rebuilt when the resume has changed

Nothing is counted when a user's own model does the work: a model on their computer, or their own API key. A use is reserved before the model is called, so parallel requests cannot exceed the limit, and given back if the model was down or failed. When the uses run out, requests still succeed with rule-based results, and the page says why and when the count resets. `pro` accounts have no daily limit. To cap your own costs as well, set a monthly spending limit in your provider's dashboard.

### Users' own API keys

On **AI settings** a user picks a provider, pastes an API key, loads the models the key can use and presses **Test and save**. The app sends a tiny test request, and saves only if the model answers. After that, AI reviews, CV reading and job profiles use their provider and do not count against the daily allowance.

- The key is stored in the browser's `localStorage`, sent only with AI requests (`X-LLM-*` headers), used for that request and never saved or logged by the server. It is removed on logout.
- Only API keys are accepted, never AI account passwords.
- The server connects only to public `https` addresses, checked when the connection is opened, so a hostname cannot be pointed at an internal address. Private networks, localhost and cloud metadata addresses are refused, and so are redirects. Replies are capped at 2 MB.
- `OWN_LLM_ENABLED=false` turns the feature off. `OWN_LLM_ALLOW_PRIVATE_HOSTS=true` allows localhost and plain `http` for local testing only; never set it on a public server.

### A model on the user's computer

Our server cannot reach a model on the user's machine (it listens on *their* `localhost`), but their browser can. So on **AI settings** a user picks **Ollama on this computer** or **LM Studio or llama.cpp on this computer**, loads the models it has and presses **Test and save**; the browser checks the model answers. After that:

1. An AI request goes to the server with an `X-LLM-Local` header. The server builds the prompts as usual and, instead of calling a model, replies with the calls it needs answered.
2. The browser runs them on the local model (`/api/chat` for Ollama, with an 8k context window; `/chat/completions` otherwise) and sends the request again with the answers.
3. The server checks the answers exactly as it checks its own model's (JSON shape, then the guardrails below) and replies with the result. An answer with the wrong shape gets one correction round.

The server's model and the daily allowance are not involved, so nothing is counted, and AI reviews run this way are also exempt from the hourly request limit (uploads and job searches keep it). If the browser cannot reach the model, the request is sent once more saying why, and the page shows rule-based results with that reason.

Setup for users:

- **Ollama** allows pages on `localhost` by default. When the app is served from another address (e.g. GitHub Pages), set `OLLAMA_ORIGINS` to the app's origin and restart Ollama.
- **LM Studio**: start the server in the Developer tab and turn on *Enable CORS*.
- Recent Chrome versions ask whether a site may access devices on the local network; the user must allow it.
- An 8B model on a laptop CPU takes a few minutes for a review (about 3 minutes for llama3.1:8b in our test); the browser waits up to 10 minutes.

`OWN_LLM_ENABLED=false` turns this off too.

### Live job listings

Job-board search links work with no setup: each target role gets buttons that open its search on LinkedIn, Indeed, Naukri, foundit, hirist and Wellfound.

LinkedIn, Indeed and Naukri have no public job-search API (Indeed closed its publisher API, and LinkedIn's job data is partner-only), and scraping them breaks their terms. Their live listings come through aggregators instead: **JSearch** (Google for Jobs) and **Jooble**. With neither key set, live openings are remote jobs from Himalayas only, and the page says so. No single site fills more than 40% of the list while other sites have matches.

For live openings:

| Source | Key | What it adds |
| --- | --- | --- |
| [JSearch](https://www.openwebninja.com/api/jsearch) (on RapidAPI) | `JSEARCH_API_KEY` (a RapidAPI key; free plan with a small monthly quota) | Google for Jobs results: LinkedIn, Indeed, Glassdoor, Naukri, foundit and employer sites. Each card names the site and applies there |
| [Himalayas](https://himalayas.app/api) | none (on by default; `HIMALAYAS_API_KEY` optional) | Remote jobs open to hires in `JOBS_COUNTRY`, searched by role. Its terms ask that applicants go through its links and that it is credited, which the jobs page does |
| [Remotive](https://remotive.com/api/remote-jobs) | none (off by default, `JOBS_ENABLE_REMOTIVE=true`) | Remote jobs. Its free feed now ignores the search and returns the same few postings, so it rarely matches |
| [Jooble](https://jooble.org/api/about) | free, `JOOBLE_API_KEY` | Listings gathered from many job boards, each linking to the original site |
| [Adzuna](https://developer.adzuna.com) | free, `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` | Listings in the country set by `JOBS_COUNTRY` |

`JOBS_COUNTRY` defaults to `in`, which adds the India-only boards (Naukri, foundit, hirist). Naukri, Indeed, LinkedIn, foundit, hirist and Wellfound have no public job API, so the app links to their search pages rather than scraping them. Listing results are cached for an hour.

All settings are documented in [server/.env.example](server/.env.example).

## How the numbers are worked out

- **ATS score.** Deterministic: the same resume always gets the same score, and the review page lists every check with its points. The LLM never changes the score.
- **Fix impact (“+4 pts”).** Measured by applying that one fix and re-scoring.
- **Shortlist chance.** A transparent heuristic, not a trained model. It combines how many of the posting's skills you have, how close the job title is to your roles, seniority and years asked for, location, and your ATS score, mapped to 3–92%. The reasons are shown on each card. It is an estimate, not a prediction from the employer.

## Guardrails on suggestions

- Rule-based fixes only restructure or reuse what your resume already says. Anything that needs new facts, such as numbers or a missing degree, is advice.
- AI rewrites are checked: figures that are not in your original text, and skills not found anywhere in your resume, are flagged “Only apply this if it is true for you” and are never pre-selected. So are keyword gaps.
- Replacing a summary you wrote is never pre-selected.

## Project layout

```
src/                 React app (CRA, Redux, MUI, Tailwind)
  api/               API client and response types
  auth/              Login state and route guard
  resume/            Draft ↔ saved-resume sync (drafts survive reloads)
  pages/             Dashboard (Upload or Build), ATS review, Jobs, AI settings, Login, Register
  components/editor/ The side-panel resume editor, one file per section
  components/upload/ The CV upload card
server/              API (Express, SQLite or Turso via libSQL, TypeScript)
  src/ats/           Scoring, rule suggestions, patches, AI review
  src/resume/        Resume schema, CV parsing (PDF/DOCX/TXT)
  src/jobs/          Career profile, job sources, links, match probability
  src/ai.ts          Who runs the model per request; daily AI allowance
  src/llm/           Ollama / OpenAI-compatible client; users' own keys; relay for models on users' computers
  test/              Unit and API tests
```

## Tests

```bash
cd server && npm test                 # 109 tests: scoring, parsing (incl. publications), LLM client, matching, API, saving, the database, AI allowance, own keys, local-model relay, job sources
npm test -- --watchAll=false          # web app: sign-in, registration, building and uploading in the side panel, preview and PDF, skill groups, publications, applying fixes, unlimited saves, the AI allowance, own-key and local-model setup, the local-model relay, a server with no AI model, job links
```

## Deploying

GitHub Pages (`npm run deploy`) hosts only the web app. The API runs on a Node host. Its data lives in a SQLite file (`DATABASE_PATH`), which needs a persistent disk, or in a [Turso](https://turso.tech) database (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`), which suits hosts whose files don't last.

**Database on Turso.** Create a free Turso account and a database, preferably in a region near the API. Copy its URL (`libsql://…`) and create a token for it, from the Turso dashboard or with `turso db show <name> --url` and `turso db tokens create <name>`. The server creates its tables on first start.

**API on Render's free plan.** [render.yaml](render.yaml) is a Render Blueprint for the server: the free instance, Node 22, a generated `JWT_SECRET`, `CORS_ORIGIN` set to GitHub Pages, and `TRUST_PROXY=1` so rate limits see each visitor's address behind Render's load balancer. In the Render dashboard choose **New → Blueprint**, pick this repository and branch, and fill in `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` and, if you have one, `JSEARCH_API_KEY`. A free instance sleeps after 15 idle minutes, so the first visit after that waits about a minute. Its files are wiped on every restart, which is why the data is in Turso. The Blueprint sets `LLM_PROVIDER=none`, because a small CPU instance is too slow for a local model. Visitors can still use their own key or a model on their computer, or you can set a hosted model (see [Turning on the AI review](#turning-on-the-ai-review)).

**Web app on GitHub Pages.** Build it with the API's address and publish:

```bash
REACT_APP_API_URL=https://<your-service>.onrender.com npm run deploy
```

The build copies `index.html` to `404.html`, so opening or refreshing a link such as `/resume-editor/jobs` loads the app instead of GitHub's 404 page.

**Elsewhere:** set `NODE_ENV=production`, `JWT_SECRET` (required in production), `DATABASE_PATH` on a persistent disk or the two Turso settings, `CORS_ORIGIN` to the web app's origin, and `TRUST_PROXY` to the number of proxies in front of the server (unset when there is none).

Paid plans are modelled (`users.plan` is `free` or `pro`, and `pro` has no daily AI limit), but there is no payment flow yet.
