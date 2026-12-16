import { createClient, type Client, type InArgs } from "@libsql/client";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { HttpError } from "./http.ts";
import { normaliseResume, type Resume } from "./resume/schema.ts";

/** A SQLite database: a local file, in memory, or a Turso database over the network. */
export type Db = Client;
export type Plan = "free" | "pro";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	email TEXT NOT NULL UNIQUE COLLATE NOCASE,
	password_hash TEXT NOT NULL,
	first_name TEXT NOT NULL,
	last_name TEXT NOT NULL,
	github_url TEXT NOT NULL,
	linkedin_url TEXT NOT NULL,
	plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- The user's resume: one row each, replaced on every save (no history is kept).
CREATE TABLE IF NOT EXISTS resumes (
	user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	data TEXT NOT NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- AI uses per user per UTC day, for the free plan's daily allowance.
CREATE TABLE IF NOT EXISTS ai_usage (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	day TEXT NOT NULL,
	count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
	PRIMARY KEY (user_id, day)
);

-- Career profile cache, keyed by the resume content it was built from.
CREATE TABLE IF NOT EXISTS career_profiles (
	user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	resume_hash TEXT NOT NULL,
	data TEXT NOT NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
`;

/** Whether the location is a database server (Turso) rather than a file on this machine. */
export function isRemoteDatabase(location: string): boolean {
	return /^(libsql|https?|wss?):\/\//i.test(location);
}

/**
 * Open the database and create its tables. The location is a file path (made if missing),
 * ":memory:", or a Turso URL (libsql://…) with its auth token.
 */
export async function openDatabase(location: string, authToken = ""): Promise<Db> {
	const remote = isRemoteDatabase(location);
	let url = location;
	if (!remote && location !== ":memory:" && !location.startsWith("file:")) {
		fs.mkdirSync(path.dirname(path.resolve(location)), { recursive: true });
		url = `file:${location.replace(/\\/g, "/")}`;
	}
	const db = createClient({ url, authToken: authToken || undefined, timeout: 5000 });
	if (!remote && url !== ":memory:") await db.execute("PRAGMA journal_mode = WAL");
	await db.executeMultiple(SCHEMA);
	return db;
}

/** The first row of a query, or undefined. */
async function first<T>(db: Db, sql: string, args: InArgs = []): Promise<T | undefined> {
	const { rows } = await db.execute({ sql, args });
	return rows[0] as unknown as T | undefined;
}

const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

interface UserRow {
	id: number;
	email: string;
	password_hash: string;
	first_name: string;
	last_name: string;
	github_url: string;
	linkedin_url: string;
	plan: Plan;
	created_at: string;
}

export interface User {
	id: number;
	email: string;
	firstName: string;
	lastName: string;
	githubUrl: string;
	linkedinUrl: string;
	plan: Plan;
	createdAt: string;
}

export interface StoredResume {
	resume: Resume;
	createdAt: string;
	updatedAt: string;
}

function toUser(row: UserRow): User {
	return {
		id: row.id,
		email: row.email,
		firstName: row.first_name,
		lastName: row.last_name,
		githubUrl: row.github_url,
		linkedinUrl: row.linkedin_url,
		plan: row.plan,
		createdAt: row.created_at,
	};
}

export function hashResume(resume: Resume): string {
	return createHash("sha256").update(JSON.stringify(resume)).digest("hex");
}

export function createRepository(db: Db) {
	return {
		async createUser(input: Omit<User, "id" | "plan" | "createdAt"> & { passwordHash: string }): Promise<User> {
			// One statement: a taken email inserts nothing and returns no row.
			const row = await first<UserRow>(
				db,
				`INSERT INTO users (email, password_hash, first_name, last_name, github_url, linkedin_url)
				 VALUES (?, ?, ?, ?, ?, ?)
				 ON CONFLICT(email) DO NOTHING
				 RETURNING *`,
				[input.email, input.passwordHash, input.firstName, input.lastName, input.githubUrl, input.linkedinUrl],
			);
			if (!row) throw new HttpError(409, "EMAIL_TAKEN", "An account with this email already exists.");
			return toUser(row);
		},

		async findUserById(id: number): Promise<User | undefined> {
			const row = await first<UserRow>(db, "SELECT * FROM users WHERE id = ?", [id]);
			return row && toUser(row);
		},

		async findCredentials(email: string): Promise<{ user: User; passwordHash: string } | undefined> {
			const row = await first<UserRow>(db, "SELECT * FROM users WHERE email = ?", [email]);
			return row && { user: toUser(row), passwordHash: row.password_hash };
		},

		async setPlan(userId: number, plan: Plan) {
			await db.execute({ sql: "UPDATE users SET plan = ? WHERE id = ?", args: [plan, userId] });
		},

		async getResume(userId: number): Promise<StoredResume | null> {
			const row = await first<{ data: string; created_at: string; updated_at: string }>(
				db,
				"SELECT data, created_at, updated_at FROM resumes WHERE user_id = ?",
				[userId],
			);
			if (!row) return null;
			return {
				resume: normaliseResume(JSON.parse(row.data)),
				createdAt: row.created_at,
				updatedAt: row.updated_at,
			};
		},

		/**
		 * Save the user's resume (already normalised), replacing the one stored before.
		 * Saving the same resume again changes nothing.
		 */
		async saveResume(user: User, resume: Resume): Promise<{ stored: StoredResume; created: boolean; unchanged: boolean }> {
			const data = JSON.stringify(resume);
			const existing = await this.getResume(user.id);
			if (existing && JSON.stringify(existing.resume) === data) {
				return { stored: existing, created: false, unchanged: true };
			}
			// One statement, so parallel saves each replace the whole resume.
			const row = await first<{ created_at: string; updated_at: string }>(
				db,
				`INSERT INTO resumes (user_id, data) VALUES (?, ?)
				 ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = ${NOW_SQL}
				 RETURNING created_at, updated_at`,
				[user.id, data],
			);
			return {
				stored: { resume, createdAt: row!.created_at, updatedAt: row!.updated_at },
				created: !existing,
				unchanged: false,
			};
		},

		async aiUsesOn(userId: number, day: string): Promise<number> {
			const row = await first<{ count: number }>(db, "SELECT count FROM ai_usage WHERE user_id = ? AND day = ?", [userId, day]);
			return row?.count ?? 0;
		},

		/**
		 * Take one AI use for the day, unless the limit (null: none) is reached.
		 * The check and the count are one statement, so parallel requests cannot go over the limit.
		 */
		async reserveAiUse(userId: number, day: string, limit: number | null): Promise<boolean> {
			const args = { userId, day, limit };
			const [reserved] = await db.batch(
				[
					{
						sql: `INSERT INTO ai_usage (user_id, day, count)
							  SELECT :userId, :day, 1 WHERE :limit IS NULL OR :limit > 0
							  ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1
							  WHERE :limit IS NULL OR ai_usage.count < :limit`,
						args,
					},
					// Only today's row matters; drop old ones while here.
					{ sql: "DELETE FROM ai_usage WHERE user_id = :userId AND day < :day", args: { userId, day } },
				],
				"write",
			);
			return reserved.rowsAffected > 0;
		},

		/** Give back a reserved use when the model was not used after all. */
		async refundAiUse(userId: number, day: string) {
			await db.execute({
				sql: "UPDATE ai_usage SET count = count - 1 WHERE user_id = ? AND day = ? AND count > 0",
				args: [userId, day],
			});
		},

		async getCachedProfile<T>(userId: number, resumeHash: string): Promise<T | null> {
			const row = await first<{ data: string }>(db, "SELECT data FROM career_profiles WHERE user_id = ? AND resume_hash = ?", [
				userId,
				resumeHash,
			]);
			return row ? (JSON.parse(row.data) as T) : null;
		},

		async cacheProfile(userId: number, resumeHash: string, profile: unknown) {
			await db.execute({
				sql: `INSERT INTO career_profiles (user_id, resume_hash, data) VALUES (?, ?, ?)
					  ON CONFLICT(user_id) DO UPDATE SET resume_hash = excluded.resume_hash, data = excluded.data,
					  created_at = ${NOW_SQL}`,
				args: [userId, resumeHash, JSON.stringify(profile)],
			});
		},
	};
}

export type Repository = ReturnType<typeof createRepository>;

export interface Usage {
	plan: Plan;
	hasResume: boolean;
}

export function usageFor(user: User, stored: StoredResume | null): Usage {
	return { plan: user.plan, hasResume: Boolean(stored) };
}
