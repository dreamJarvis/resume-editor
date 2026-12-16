import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { createRepository, isRemoteDatabase, openDatabase } from "../src/db.ts";
import { sampleResume } from "./fixtures.ts";

const account = {
	email: "asha@example.com",
	passwordHash: "hash",
	firstName: "Asha",
	lastName: "Verma",
	githubUrl: "https://github.com/asha",
	linkedinUrl: "https://www.linkedin.com/in/asha-verma",
};

describe("database", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-db-"));
	after(() => {
		try {
			fs.rmSync(dir, { recursive: true, force: true });
		} catch {
			// On Windows libSQL keeps a closed database's file locked until the process exits.
		}
	});

	it("tells a Turso address from a file on this machine", () => {
		assert.equal(isRemoteDatabase("libsql://resumes-me.aws-ap-south-1.turso.io"), true);
		assert.equal(isRemoteDatabase("https://resumes-me.turso.io"), true);
		assert.equal(isRemoteDatabase("./data/app.db"), false);
		assert.equal(isRemoteDatabase("C:\\data\\app.db"), false);
		assert.equal(isRemoteDatabase(":memory:"), false);
	});

	it("keeps a file database between openings, making its folder", async () => {
		const file = path.join(dir, "nested", "app.db");
		const first = await openDatabase(file);
		const user = await createRepository(first).createUser(account);
		first.close();

		const again = await openDatabase(file);
		const repo = createRepository(again);
		assert.deepEqual(await repo.findUserById(user.id), user);
		assert.equal((await repo.findCredentials("ASHA@example.com"))?.passwordHash, "hash", "emails match in any case");
		again.close();
	});

	it("refuses a second account with the same email", async () => {
		const repo = createRepository(await openDatabase(":memory:"));
		await repo.createUser(account);
		await assert.rejects(repo.createUser({ ...account, email: "Asha@Example.com" }), { status: 409, code: "EMAIL_TAKEN" });
	});

	it("reports whether a save created, replaced or left the resume", async () => {
		const repo = createRepository(await openDatabase(":memory:"));
		const user = await repo.createUser(account);
		const resume = sampleResume();

		const created = await repo.saveResume(user, resume);
		assert.deepEqual([created.created, created.unchanged], [true, false]);
		const same = await repo.saveResume(user, sampleResume());
		assert.deepEqual([same.created, same.unchanged], [false, true]);

		const edited = sampleResume();
		edited.personalDetails.about = "Frontend engineer.";
		const replaced = await repo.saveResume(user, edited);
		assert.deepEqual([replaced.created, replaced.unchanged], [false, false]);
		assert.equal((await repo.getResume(user.id))?.resume.personalDetails.about, "Frontend engineer.");
		assert.equal(replaced.stored.createdAt, created.stored.createdAt);
	});

	it("counts AI uses up to the limit, even in parallel, and gives them back", async () => {
		const db = await openDatabase(path.join(dir, "usage.db"));
		const repo = createRepository(db);
		const user = await repo.createUser(account);
		const day = "2026-12-16";

		const results = await Promise.all(Array.from({ length: 6 }, () => repo.reserveAiUse(user.id, day, 2)));
		assert.equal(results.filter(Boolean).length, 2);
		assert.equal(await repo.aiUsesOn(user.id, day), 2);

		await repo.refundAiUse(user.id, day);
		assert.equal(await repo.reserveAiUse(user.id, day, 2), true);
		assert.equal(await repo.reserveAiUse(user.id, day, 0), false, "a limit of 0 allows nothing");
		assert.equal(await repo.reserveAiUse(user.id, day, null), true, "no limit");

		// Yesterday's count is dropped once today's is taken.
		await repo.reserveAiUse(user.id, "2026-12-17", null);
		assert.equal(await repo.aiUsesOn(user.id, day), 0);
		db.close();
	});
});
