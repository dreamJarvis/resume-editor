import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { HttpError } from "./http.ts";
import { normaliseResume, type Resume } from "./resume/schema.ts";

export type Db = Database.Database;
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

export function openDatabase(file: string): Db {
	if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
	const db = new Database(file);
	db.pragma("journal_mode = WAL");
	db.pragma("foreign_keys = ON");
	db.exec(SCHEMA);
	return db;
}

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
		createUser(input: Omit<User, "id" | "plan" | "createdAt"> & { passwordHash: string }): User {
			try {
				const info = db
					.prepare(
						`INSERT INTO users (email, password_hash, first_name, last_name, github_url, linkedin_url)
						 VALUES (?, ?, ?, ?, ?, ?)`,
					)
					.run(input.email, input.passwordHash, input.firstName, input.lastName, input.githubUrl, input.linkedinUrl);
				return this.findUserById(Number(info.lastInsertRowid))!;
			} catch (err) {
				if ((err as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") {
					throw new HttpError(409, "EMAIL_TAKEN", "An account with this email already exists.");
				}
				throw err;
			}
		},

		findUserById(id: number): User | undefined {
			const row = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
			return row && toUser(row);
		},

		findCredentials(email: string): { user: User; passwordHash: string } | undefined {
			const row = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
			return row && { user: toUser(row), passwordHash: row.password_hash };
		},

		setPlan(userId: number, plan: Plan) {
			db.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, userId);
		},

		getResume(userId: number): StoredResume | null {
			const row = db
				.prepare("SELECT data, created_at, updated_at FROM resumes WHERE user_id = ?")
				.get(userId) as { data: string; created_at: string; updated_at: string } | undefined;
			if (!row) return null;
			return {
				resume: normaliseResume(JSON.parse(row.data)),
				createdAt: row.created_at,
				updatedAt: row.updated_at,
			};
		},

		/** Save the user's resume, replacing the one stored before. Saving the same resume again changes nothing. */
		saveResume(user: User, resume: Resume): { stored: StoredResume; created: boolean; unchanged: boolean } {
			const data = JSON.stringify(resume);
			const save = db.transaction(() => {
				const existing = db.prepare("SELECT data FROM resumes WHERE user_id = ?").get(user.id) as { data: string } | undefined;
				if (!existing) {
					db.prepare("INSERT INTO resumes (user_id, data) VALUES (?, ?)").run(user.id, data);
					return { created: true, unchanged: false };
				}
				if (JSON.stringify(normaliseResume(JSON.parse(existing.data))) === data) return { created: false, unchanged: true };
				db.prepare("UPDATE resumes SET data = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = ?").run(
					data,
					user.id,
				);
				return { created: false, unchanged: false };
			});
			const result = save.immediate();
			return { ...result, stored: this.getResume(user.id)! };
		},

		aiUsesOn(userId: number, day: string): number {
			const row = db.prepare("SELECT count FROM ai_usage WHERE user_id = ? AND day = ?").get(userId, day) as
				| { count: number }
				| undefined;
			return row?.count ?? 0;
		},

		/**
		 * Take one AI use for the day, unless the limit (null: none) is reached.
		 * One transaction, so parallel requests cannot go over the limit.
		 */
		reserveAiUse(userId: number, day: string, limit: number | null): boolean {
			const reserve = db.transaction(() => {
				const used = this.aiUsesOn(userId, day);
				if (limit !== null && used >= limit) return false;
				db.prepare(
					`INSERT INTO ai_usage (user_id, day, count) VALUES (?, ?, 1)
					 ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1`,
				).run(userId, day);
				// Only today's row matters; drop old ones while here.
				db.prepare("DELETE FROM ai_usage WHERE user_id = ? AND day < ?").run(userId, day);
				return true;
			});
			return reserve.immediate();
		},

		/** Give back a reserved use when the model was not used after all. */
		refundAiUse(userId: number, day: string) {
			db.prepare("UPDATE ai_usage SET count = count - 1 WHERE user_id = ? AND day = ? AND count > 0").run(userId, day);
		},

		getCachedProfile<T>(userId: number, resumeHash: string): T | null {
			const row = db
				.prepare("SELECT data FROM career_profiles WHERE user_id = ? AND resume_hash = ?")
				.get(userId, resumeHash) as { data: string } | undefined;
			return row ? (JSON.parse(row.data) as T) : null;
		},

		cacheProfile(userId: number, resumeHash: string, profile: unknown) {
			db.prepare(
				`INSERT INTO career_profiles (user_id, resume_hash, data) VALUES (?, ?, ?)
				 ON CONFLICT(user_id) DO UPDATE SET resume_hash = excluded.resume_hash, data = excluded.data,
				 created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
			).run(userId, resumeHash, JSON.stringify(profile));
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
