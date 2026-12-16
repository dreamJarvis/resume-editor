import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { createLlmClient, extractJson, LlmError } from "../src/llm/client.ts";
import { testConfig } from "./fixtures.ts";

const schema = z.object({ answer: z.number() });

/** Fake model server: replies from a queue and records requests. */
function fakeServer(replies: Array<{ status?: number; body: unknown }>) {
	const requests: Array<{ url: string; init: RequestInit }> = [];
	const fetchImpl = (async (url: string, init: RequestInit = {}) => {
		requests.push({ url, init });
		const reply = replies.shift() ?? { status: 500, body: "no more replies" };
		return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status ?? 200 });
	}) as unknown as typeof fetch;
	return { fetchImpl, requests };
}

describe("extractJson", () => {
	it("ignores fences, think blocks and chatter", () => {
		assert.deepEqual(extractJson('<think>hmm {"no": 1}</think>Sure! ```json\n{"answer": 42}\n```'), { answer: 42 });
	});
	it("fails clearly on non-JSON", () => {
		assert.throws(() => extractJson("I cannot help with that"), LlmError);
	});
});

describe("ollama client", () => {
	const config = { ...testConfig().llm, provider: "ollama" as const, ollamaBaseUrl: "http://ollama.test", model: "llama3.1:8b" };

	it("asks for JSON with a large context window and validates the answer", async () => {
		const { fetchImpl, requests } = fakeServer([{ body: { message: { content: '{"answer": 7}' } } }]);
		const llm = createLlmClient(config, fetchImpl);
		assert.deepEqual(await llm.json({ system: "s", prompt: "p", schema }), { answer: 7 });
		assert.equal(requests[0].url, "http://ollama.test/api/chat");
		const body = JSON.parse(String(requests[0].init.body));
		assert.equal(body.format, "json");
		assert.equal(body.stream, false);
		assert.equal(body.options.num_ctx, 8192);
	});

	it("retries once with the validation error, then gives up", async () => {
		const { fetchImpl, requests } = fakeServer([
			{ body: { message: { content: '{"answer": "seven"}' } } },
			{ body: { message: { content: '{"answer": 7}' } } },
		]);
		const llm = createLlmClient(config, fetchImpl);
		assert.deepEqual(await llm.json({ system: "s", prompt: "p", schema }), { answer: 7 });
		const retry = JSON.parse(String(requests[1].init.body));
		assert.match(retry.messages.at(-1).content, /answer/);

		const failing = fakeServer([
			{ body: { message: { content: "nope" } } },
			{ body: { message: { content: "still nope" } } },
		]);
		await assert.rejects(createLlmClient(config, failing.fetchImpl).json({ system: "s", prompt: "p", schema }), LlmError);
	});

	it("reports a model that has not been pulled", async () => {
		const { fetchImpl } = fakeServer([{ body: { models: [{ name: "mistral:latest" }] } }]);
		const status = await createLlmClient(config, fetchImpl).status();
		assert.equal(status.available, false);
		assert.match(status.reason!, /ollama pull llama3\.1:8b/);
	});

	it("says plainly when Ollama is not running", async () => {
		const fetchImpl = (async () => {
			const refused = Object.assign(new AggregateError([new Error("connect ECONNREFUSED ::1:11434")]), { code: "ECONNREFUSED" });
			throw Object.assign(new TypeError("fetch failed"), { cause: refused });
		}) as unknown as typeof fetch;
		const status = await createLlmClient(config, fetchImpl).status();
		assert.equal(status.reason, "Ollama is not running at http://ollama.test");
	});

	it("reports an unreachable server instead of throwing", async () => {
		const fetchImpl = (async () => {
			throw new TypeError("fetch failed");
		}) as unknown as typeof fetch;
		const status = await createLlmClient(config, fetchImpl).status();
		assert.equal(status.available, false);
		assert.match(status.reason!, /Could not reach/);
	});
});

describe("openai-compatible client", () => {
	it("sends the key and asks for a JSON object", async () => {
		const { fetchImpl, requests } = fakeServer([{ body: { choices: [{ message: { content: '{"answer": 1}' } }] } }]);
		const llm = createLlmClient(
			{ ...testConfig().llm, provider: "openai-compatible", baseUrl: "https://llm.test/v1", apiKey: "k-123", model: "llama-3.3-70b" },
			fetchImpl,
		);
		assert.deepEqual(await llm.json({ system: "s", prompt: "p", schema }), { answer: 1 });
		assert.equal(requests[0].url, "https://llm.test/v1/chat/completions");
		assert.equal((requests[0].init.headers as Record<string, string>).Authorization, "Bearer k-123");
		assert.deepEqual(JSON.parse(String(requests[0].init.body)).response_format, { type: "json_object" });
	});

	const openai = { ...testConfig().llm, provider: "openai-compatible" as const, baseUrl: "https://llm.test/v1", apiKey: "k-123", model: "m" };

	it("retries without JSON mode when the host does not support it", async () => {
		const { fetchImpl, requests } = fakeServer([
			{ status: 400, body: { error: { message: "response_format json_object is not supported for this model" } } },
			{ body: { choices: [{ message: { content: 'Here you go: {"answer": 2}' } }] } },
		]);
		const llm = createLlmClient(openai, fetchImpl);
		assert.deepEqual(await llm.json({ system: "s", prompt: "p", schema }), { answer: 2 });
		assert.equal(JSON.parse(String(requests[1].init.body)).response_format, undefined);
	});

	it("does not repeat a provider's key error, which can contain part of the key", async () => {
		const { fetchImpl } = fakeServer([{ status: 401, body: { error: { message: "Incorrect API key provided: k-12***" } } }]);
		const llm = createLlmClient(openai, fetchImpl);
		await assert.rejects(llm.json({ system: "s", prompt: "p", schema }), (err: Error) => {
			assert.equal(err.message, "The AI provider rejected the API key (401)");
			return true;
		});
	});

	it("refuses replies larger than the limit", async () => {
		const huge = JSON.stringify({ choices: [{ message: { content: "x".repeat(5000) } }] });
		const { fetchImpl } = fakeServer([{ body: huge }]);
		const llm = createLlmClient(openai, fetchImpl, { maxResponseBytes: 1000 });
		await assert.rejects(llm.json({ system: "s", prompt: "p", schema }), /larger than/);
	});

	it("explains why a server could not be reached", async () => {
		const fetchImpl = (async () => {
			throw Object.assign(new TypeError("fetch failed"), { cause: new Error("connect ECONNREFUSED 10.0.0.1:443") });
		}) as unknown as typeof fetch;
		await assert.rejects(createLlmClient(openai, fetchImpl).json({ system: "s", prompt: "p", schema }), /ECONNREFUSED/);
	});

	it("lists the models a key can use", async () => {
		const { fetchImpl, requests } = fakeServer([{ body: { data: [{ id: "b-model" }, { id: "a-model" }, { id: "a-model" }, { id: 5 }] } }]);
		const llm = createLlmClient(openai, fetchImpl);
		assert.deepEqual(await llm.listModels!(), ["a-model", "b-model"]);
		assert.equal(requests[0].url, "https://llm.test/v1/models");
	});

	it("is unavailable when disabled", async () => {
		const llm = createLlmClient(testConfig().llm);
		assert.equal((await llm.status()).available, false);
		await assert.rejects(llm.json({ system: "s", prompt: "p", schema }), LlmError);
	});
});
