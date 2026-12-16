/**
 * Canonical skills with the spellings that appear in resumes and job ads,
 * and role families used to infer target roles and expected keywords.
 * Deliberately avoids ambiguous aliases such as "go", "r", "c" or "express".
 */

export const SKILL_ALIASES: Record<string, string[]> = {
	JavaScript: ["javascript", "es6", "ecmascript"],
	TypeScript: ["typescript"],
	React: ["react", "react.js", "reactjs", "react js"],
	"React Native": ["react native", "react-native"],
	Redux: ["redux", "redux toolkit"],
	"Next.js": ["next.js", "nextjs", "next js"],
	Angular: ["angular", "angularjs", "angular.js"],
	"Vue.js": ["vue", "vue.js", "vuejs"],
	HTML: ["html", "html5"],
	CSS: ["css", "css3", "scss", "sass"],
	"Tailwind CSS": ["tailwind", "tailwindcss", "tailwind css"],
	"Material UI": ["material ui", "material-ui", "mui"],
	Webpack: ["webpack"],
	"Node.js": ["node.js", "nodejs", "node js"],
	"Express.js": ["express.js", "expressjs"],
	NestJS: ["nestjs", "nest.js"],
	GraphQL: ["graphql"],
	"REST APIs": ["rest api", "rest apis", "restful", "restful apis"],
	Microservices: ["microservices", "microservice"],
	Java: ["java"],
	"Spring Boot": ["spring boot", "springboot", "spring framework"],
	Kotlin: ["kotlin"],
	Swift: ["swift"],
	Flutter: ["flutter"],
	Dart: ["dart"],
	Android: ["android"],
	iOS: ["ios"],
	Python: ["python"],
	Django: ["django"],
	Flask: ["flask"],
	FastAPI: ["fastapi"],
	Golang: ["golang"],
	Rust: ["rust"],
	"C++": ["c++", "cpp"],
	"C#": ["c#", "csharp"],
	".NET": [".net", "dotnet", "asp.net"],
	PHP: ["php"],
	Laravel: ["laravel"],
	Ruby: ["ruby", "ruby on rails", "rails"],
	Scala: ["scala"],
	SQL: ["sql"],
	PostgreSQL: ["postgresql", "postgres"],
	MySQL: ["mysql"],
	MongoDB: ["mongodb", "mongo"],
	Redis: ["redis"],
	Elasticsearch: ["elasticsearch", "elastic search"],
	DynamoDB: ["dynamodb"],
	Kafka: ["kafka"],
	RabbitMQ: ["rabbitmq"],
	AWS: ["aws", "amazon web services"],
	Azure: ["azure"],
	GCP: ["gcp", "google cloud"],
	Docker: ["docker"],
	Kubernetes: ["kubernetes", "k8s"],
	Terraform: ["terraform"],
	Ansible: ["ansible"],
	Jenkins: ["jenkins"],
	"CI/CD": ["ci/cd", "cicd", "continuous integration", "github actions", "gitlab ci"],
	Linux: ["linux", "unix"],
	Git: ["git", "github", "gitlab", "bitbucket"],
	Prometheus: ["prometheus"],
	Grafana: ["grafana"],
	Jest: ["jest"],
	Cypress: ["cypress"],
	Playwright: ["playwright"],
	Selenium: ["selenium"],
	JUnit: ["junit"],
	Postman: ["postman"],
	"Unit Testing": ["unit testing", "unit tests", "tdd", "test driven"],
	"Test Automation": ["test automation", "automation testing"],
	Pandas: ["pandas"],
	NumPy: ["numpy"],
	"scikit-learn": ["scikit-learn", "sklearn", "scikit learn"],
	TensorFlow: ["tensorflow"],
	PyTorch: ["pytorch"],
	"Machine Learning": ["machine learning", "ml models"],
	"Deep Learning": ["deep learning"],
	NLP: ["nlp", "natural language processing"],
	LLMs: ["llm", "llms", "large language models", "generative ai", "genai"],
	"Computer Vision": ["computer vision", "opencv"],
	Spark: ["spark", "pyspark"],
	Airflow: ["airflow"],
	ETL: ["etl", "data pipelines", "data pipeline"],
	Snowflake: ["snowflake"],
	Tableau: ["tableau"],
	"Power BI": ["power bi", "powerbi"],
	Excel: ["ms excel", "microsoft excel", "advanced excel"],
	Figma: ["figma"],
	Agile: ["agile", "scrum", "kanban"],
	"System Design": ["system design", "distributed systems"],
	"Data Structures & Algorithms": ["data structures", "algorithms", "dsa"],
};

export interface RoleFamily {
	id: string;
	titles: string[];
	/** Words in a job title that point to this family. */
	titleHints: string[];
	/** Wellfound role slug (wellfound.com/role/l/<slug>/<location>). */
	wellfoundSlug: string;
	coreSkills: string[];
}

export const ROLE_FAMILIES: RoleFamily[] = [
	{
		id: "frontend",
		titles: ["Frontend Developer", "React Developer", "UI Engineer"],
		titleHints: ["frontend", "react", "angular", "vue", "ui", "web"],
		wellfoundSlug: "frontend-engineer",
		coreSkills: ["JavaScript", "TypeScript", "React", "HTML", "CSS", "Redux", "Next.js", "REST APIs", "Jest", "Git"],
	},
	{
		id: "backend",
		titles: ["Backend Developer", "Node.js Developer", "Java Developer"],
		titleHints: ["backend", "node", "java", "api", "server", "python", "golang"],
		wellfoundSlug: "backend-engineer",
		coreSkills: ["Node.js", "Java", "Python", "SQL", "PostgreSQL", "REST APIs", "Microservices", "Docker", "AWS", "Redis"],
	},
	{
		id: "fullstack",
		titles: ["Full Stack Developer", "Software Engineer"],
		titleHints: ["fullstack", "software", "sde", "mern", "mean"],
		wellfoundSlug: "full-stack-engineer",
		coreSkills: ["JavaScript", "TypeScript", "React", "Node.js", "SQL", "MongoDB", "REST APIs", "Docker", "AWS", "Git"],
	},
	{
		id: "mobile",
		titles: ["Mobile App Developer", "Android Developer", "React Native Developer"],
		titleHints: ["mobile", "android", "ios", "flutter", "native"],
		wellfoundSlug: "software-engineer",
		coreSkills: ["React Native", "Flutter", "Kotlin", "Swift", "Android", "iOS", "REST APIs", "Git"],
	},
	{
		id: "data",
		titles: ["Data Engineer", "Data Analyst"],
		titleHints: ["data", "analyst", "analytics", "bi", "etl"],
		wellfoundSlug: "data-engineer",
		coreSkills: ["SQL", "Python", "Spark", "Airflow", "ETL", "Snowflake", "Pandas", "Tableau", "Power BI", "AWS"],
	},
	{
		id: "ml",
		titles: ["Machine Learning Engineer", "Data Scientist", "AI Engineer"],
		titleHints: ["machine", "learning", "ml", "ai", "scientist", "nlp", "vision"],
		wellfoundSlug: "machine-learning-engineer",
		coreSkills: ["Python", "Machine Learning", "PyTorch", "TensorFlow", "scikit-learn", "Pandas", "NumPy", "Deep Learning", "NLP", "LLMs"],
	},
	{
		id: "devops",
		titles: ["DevOps Engineer", "Site Reliability Engineer", "Cloud Engineer"],
		titleHints: ["devops", "sre", "reliability", "cloud", "platform", "infrastructure"],
		wellfoundSlug: "devops-engineer",
		coreSkills: ["AWS", "Docker", "Kubernetes", "Terraform", "CI/CD", "Linux", "Jenkins", "Ansible", "Prometheus", "Python"],
	},
	{
		id: "qa",
		titles: ["QA Automation Engineer", "SDET"],
		titleHints: ["qa", "test", "testing", "sdet", "quality"],
		wellfoundSlug: "software-engineer",
		coreSkills: ["Test Automation", "Selenium", "Cypress", "Playwright", "Java", "Python", "Postman", "JUnit", "CI/CD", "Agile"],
	},
];

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const SKILL_MATCHERS: Array<{ skill: string; pattern: RegExp }> = Object.entries(SKILL_ALIASES).map(
	([skill, aliases]) => ({
		skill,
		pattern: new RegExp(
			`(?<![a-z0-9+#.])(?:${aliases
				.map(escapeRegExp)
				.sort((a, b) => b.length - a.length)
				.join("|")})(?![a-z0-9+#])`,
			"i",
		),
	}),
);

/** Canonical skills mentioned anywhere in the text. */
export function detectSkills(text: string): Set<string> {
	const found = new Set<string>();
	if (!text) return found;
	for (const { skill, pattern } of SKILL_MATCHERS) {
		if (pattern.test(text)) found.add(skill);
	}
	// "React Native" also matches "React"; only count React when it appears on its own.
	if (found.has("React Native") && found.has("React")) {
		const reactMatcher = SKILL_MATCHERS.find((m) => m.skill === "React");
		if (reactMatcher && !reactMatcher.pattern.test(text.replace(/react[\s-]native/gi, " "))) found.delete("React");
	}
	return found;
}

/** Map a free-form skill ("reactjs", "Node") to its canonical name, or tidy it up. */
export function canonicalSkill(skill: string): string {
	const trimmed = skill.trim();
	const lower = trimmed.toLowerCase();
	for (const [canonical, aliases] of Object.entries(SKILL_ALIASES)) {
		if (canonical.toLowerCase() === lower || aliases.includes(lower)) return canonical;
	}
	if (lower === "node") return "Node.js";
	return trimmed;
}

export const ACTION_VERBS = new Set(
	[
		"achieved", "accelerated", "added", "analyzed", "architected", "automated", "built", "championed", "collaborated",
		"configured", "consolidated", "contributed", "converted", "created", "cut", "debugged", "decreased", "defined",
		"delivered", "deployed", "designed", "developed", "devised", "directed", "drove", "enabled", "engineered",
		"enhanced", "established", "evaluated", "expanded", "facilitated", "founded", "generated", "grew", "guided",
		"identified", "implemented", "improved", "increased", "initiated", "integrated", "introduced", "launched", "led",
		"maintained", "managed", "mentored", "migrated", "modernized", "monitored", "negotiated", "optimized",
		"orchestrated", "organized", "overhauled", "owned", "partnered", "pioneered", "planned", "presented", "produced",
		"prototyped", "published", "rebuilt", "redesigned", "reduced", "refactored", "resolved", "restructured",
		"revamped", "saved", "scaled", "secured", "shipped", "simplified", "spearheaded", "standardized", "streamlined",
		"strengthened", "supervised", "tested", "trained", "transformed", "upgraded", "wrote",
	],
);

/**
 * Weak openings. When the words after them start with an action ("worked on
 * migrating X"), that action becomes the verb ("Migrated X"); otherwise the
 * replacement is used ("responsible for the API" -> "Owned the API").
 */
export const WEAK_PHRASES: Array<{ pattern: RegExp; replacement: string }> = [
	{ pattern: /^(i\s+)?(was\s+)?responsible\s+for\s+/i, replacement: "Owned " },
	{ pattern: /^(i\s+)?worked\s+on\s+/i, replacement: "Developed " },
	{ pattern: /^(i\s+)?(was\s+)?tasked\s+with\s+/i, replacement: "Owned " },
	{ pattern: /^(i\s+)?(helped|assisted)\s+(with|in)\s+/i, replacement: "Contributed to " },
	{ pattern: /^(i\s+)?(was\s+)?involved\s+in\s+/i, replacement: "Contributed to " },
	{ pattern: /^(i\s+)?(was\s+)?part\s+of\s+/i, replacement: "Contributed to " },
	{ pattern: /^(i\s+)?participated\s+in\s+/i, replacement: "Contributed to " },
	{ pattern: /^(i\s+)?handled\s+/i, replacement: "Managed " },
];

const IRREGULAR_PAST: Record<string, string> = {
	building: "built", rebuilding: "rebuilt", writing: "wrote", rewriting: "rewrote", leading: "led", running: "ran",
	setting: "set", driving: "drove", bringing: "brought", teaching: "taught", holding: "held", keeping: "kept",
	sending: "sent", winning: "won", selling: "sold", overseeing: "oversaw", making: "made", growing: "grew",
	cutting: "cut", shipping: "shipped", planning: "planned",
};

/** "migrating" -> "migrated", but only for verbs we know are actions, so nouns like "string" are left alone. */
export function gerundToPast(word: string): string | null {
	const lower = word.toLowerCase();
	if (!lower.endsWith("ing") || lower.length < 6) return null;
	const irregular = IRREGULAR_PAST[lower];
	if (irregular) return irregular;
	const stem = lower.slice(0, -3);
	const past = /[^aeiou]y$/.test(stem) ? `${stem.slice(0, -1)}ied` : `${stem}ed`;
	return ACTION_VERBS.has(past) ? past : null;
}

export const CLICHES = [
	"hard working", "hard-working", "hardworking", "team player", "go-getter", "go getter", "self-motivated",
	"self motivated", "detail-oriented", "detail oriented", "think outside the box", "results-driven", "results driven",
	"synergy", "dynamic individual", "highly motivated", "best of breed", "go-to person",
];

export const FIRST_PERSON = /(?<![a-z'])(i|me|my|mine|myself)(?![a-z'])/i;
