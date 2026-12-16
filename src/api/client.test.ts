/** @format */

import { api, ownLlmStore, tokenStore } from "./client";

const own = { providerId: "groq", baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk_secret", model: "llama-b" };

function headersOf(call: number): Record<string, string> {
	return (global.fetch as jest.Mock).mock.calls[call][1].headers;
}

beforeEach(() => {
	localStorage.clear();
	tokenStore.set("token");
	global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch;
});

test("the own API key is sent only with requests that can use AI", async () => {
	ownLlmStore.set(own);

	await api.analyze({ quick: false });
	await api.recommendations({});
	await api.uploadResume(new File(["cv"], "cv.txt", { type: "text/plain" }));
	for (const call of [0, 1, 2]) {
		expect(headersOf(call)).toMatchObject({
			"X-LLM-Base-URL": own.baseUrl,
			"X-LLM-API-Key": own.apiKey,
			"X-LLM-Model": own.model,
			Authorization: "Bearer token",
		});
	}

	await api.analyze({ quick: true });
	await api.me();
	await api.saveResume({} as never);
	for (const call of [3, 4, 5]) expect(Object.keys(headersOf(call))).not.toContain("X-LLM-API-Key");

	ownLlmStore.clear();
	await api.analyze({ quick: false });
	expect(Object.keys(headersOf(6))).not.toContain("X-LLM-API-Key");
});

test("a key test sends the settings being tried, not the saved ones", async () => {
	ownLlmStore.set(own);
	await api.testOwnKey({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-or-new" });
	expect(headersOf(0)).toMatchObject({ "X-LLM-Base-URL": "https://openrouter.ai/api/v1", "X-LLM-API-Key": "sk-or-new" });
	expect(Object.keys(headersOf(0))).not.toContain("X-LLM-Model");
});

test("unreadable stored settings are ignored", () => {
	localStorage.setItem("resume-editor.own-llm", "{not json");
	expect(ownLlmStore.get()).toBeNull();
});

describe("a model on this computer", () => {
	const local = { providerId: "ollama-local", baseUrl: "http://localhost:11434", apiKey: "", model: "llama3.1:8b", local: "ollama" as const };
	const call = { id: "a".repeat(32), messages: [{ role: "system", content: "Review" }, { role: "user", content: "RESUME" }], maxTokens: 3000 };
	const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
	const requests = () => (global.fetch as jest.Mock).mock.calls.map(([url, init]) => ({ url: String(url), init }));

	test("the browser runs the server's prompts on the local model and sends the answers back", async () => {
		ownLlmStore.set(local);
		global.fetch = jest.fn(async (url: string, init: RequestInit) => {
			if (url === "http://localhost:11434/api/chat") return reply({ message: { content: '{"suggestions": []}' } });
			const body = JSON.parse(String(init.body));
			return reply(body.modelAnswers ? { report: {}, suggestions: [], ai: { used: true, via: "local" } } : { modelCalls: [call] });
		}) as unknown as typeof fetch;

		const res = await api.analyze({ quick: false });
		expect(res.ai).toEqual({ used: true, via: "local" });
		const [ask, run, answer] = requests();
		expect(ask.url).toBe("/api/ats/analyze");
		expect(ask.init.headers).toMatchObject({ "X-LLM-Local": "llama3.1:8b", Authorization: "Bearer token" });
		// The model's address and settings never go to the server.
		expect(Object.keys(ask.init.headers)).not.toContain("X-LLM-Base-URL");
		expect(run.url).toBe("http://localhost:11434/api/chat");
		expect(JSON.parse(run.init.body)).toMatchObject({
			model: "llama3.1:8b",
			messages: call.messages,
			stream: false,
			format: "json",
			options: { num_ctx: 8192, num_predict: 3000 },
		});
		expect(JSON.parse(answer.init.body).modelAnswers).toEqual({ [call.id]: '{"suggestions": []}' });
	});

	test("when the local model can't be reached, the server is told why and answers with rules", async () => {
		ownLlmStore.set(local);
		global.fetch = jest.fn(async (url: string, init: RequestInit) => {
			if (url.startsWith("http://localhost:11434")) throw new TypeError("Failed to fetch");
			const headers = init.headers as Record<string, string>;
			return reply(headers["X-LLM-Local-Error"] ? { ai: { used: false, via: "local", error: headers["X-LLM-Local-Error"] } } : { modelCalls: [call] });
		}) as unknown as typeof fetch;

		const res = await api.recommendations({});
		expect(res.ai?.error).toMatch(/^Could not reach http:\/\/localhost:11434 from this page\..*OLLAMA_ORIGINS=http:\/\/localhost/);
		expect(requests().map((r) => r.url)).toEqual(["/api/jobs/recommendations", "http://localhost:11434/api/chat", "/api/jobs/recommendations"]);
	});

	test("an upload sends the answers as a form field", async () => {
		ownLlmStore.set(local);
		global.fetch = jest.fn(async (url: string, init: RequestInit) => {
			if (url === "http://localhost:11434/api/chat") return reply({ message: { content: "{}" } });
			const form = init.body as FormData;
			return reply(form.get("modelAnswers") ? { parser: "ai" } : { modelCalls: [call] });
		}) as unknown as typeof fetch;

		const res = await api.uploadResume(new File(["cv"], "cv.txt", { type: "text/plain" }));
		expect(res.parser).toBe("ai");
		const sent = requests()[2].init.body as FormData;
		expect(sent.get("file")).toBeInstanceOf(File);
		expect(JSON.parse(String(sent.get("modelAnswers")))).toEqual({ [call.id]: "{}" });
	});
});
