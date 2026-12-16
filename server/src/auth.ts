import bcrypt from "bcryptjs";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { Repository, User } from "./db.ts";
import { HttpError } from "./http.ts";

const GITHUB = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})\/?(?:[?#].*)?$/i;
const LINKEDIN = /^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([A-Za-z0-9\-_%]{3,100})\/?(?:[?#].*)?$/i;

/** https://github.com/<user>, or null when the value is not a GitHub profile URL. */
export function normaliseGithubUrl(value: string): string | null {
	const m = value.trim().match(GITHUB);
	return m ? `https://github.com/${m[1]}` : null;
}

/** https://www.linkedin.com/in/<slug>, or null when the value is not a LinkedIn profile URL. */
export function normaliseLinkedinUrl(value: string): string | null {
	const m = value.trim().match(LINKEDIN);
	return m ? `https://www.linkedin.com/in/${m[1]}` : null;
}

const name = z.string().trim().min(1, "Required").max(60);

export const registerSchema = z.object({
	firstName: name,
	lastName: name,
	email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")).pipe(z.string().max(200)),
	password: z
		.string()
		.min(8, "Use at least 8 characters")
		.max(128)
		.refine((p) => /[a-zA-Z]/.test(p) && /\d/.test(p), "Use letters and at least one number"),
	githubUrl: z
		.string()
		.transform((v, ctx) => {
			const url = normaliseGithubUrl(v);
			if (!url) ctx.addIssue({ code: "custom", message: "Enter your GitHub profile URL, like https://github.com/username" });
			return url ?? "";
		}),
	linkedinUrl: z
		.string()
		.transform((v, ctx) => {
			const url = normaliseLinkedinUrl(v);
			if (!url) ctx.addIssue({ code: "custom", message: "Enter your LinkedIn profile URL, like https://www.linkedin.com/in/your-name" });
			return url ?? "";
		}),
});

export const loginSchema = z.object({
	email: z.string().trim().toLowerCase().max(200),
	password: z.string().min(1).max(128),
});

export interface AuthService {
	register(input: unknown): Promise<{ token: string; user: User }>;
	login(input: unknown): Promise<{ token: string; user: User }>;
	requireAuth(req: Request, res: Response, next: NextFunction): Promise<void>;
}

/** The authenticated user, set by requireAuth. */
export function currentUser(res: Response): User {
	const user = res.locals.user as User | undefined;
	if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Please log in.");
	return user;
}

export function createAuthService(repo: Repository, jwtSecret: string, bcryptRounds = 12): AuthService {
	// Compared against when the email is unknown, so both paths take the same time.
	const dummyHash = bcrypt.hashSync("not-a-real-password", bcryptRounds);

	const issue = (user: User) =>
		jwt.sign({}, jwtSecret, { subject: String(user.id), expiresIn: "7d", algorithm: "HS256" });

	return {
		async register(input) {
			const data = registerSchema.parse(input);
			const passwordHash = await bcrypt.hash(data.password, bcryptRounds);
			const user = await repo.createUser({
				email: data.email,
				passwordHash,
				firstName: data.firstName,
				lastName: data.lastName,
				githubUrl: data.githubUrl,
				linkedinUrl: data.linkedinUrl,
			});
			return { token: issue(user), user };
		},

		async login(input) {
			const { email, password } = loginSchema.parse(input);
			const found = await repo.findCredentials(email);
			const ok = await bcrypt.compare(password, found?.passwordHash ?? dummyHash);
			if (!found || !ok) throw new HttpError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
			return { token: issue(found.user), user: found.user };
		},

		async requireAuth(req, res, next) {
			const header = req.get("authorization") ?? "";
			const token = header.startsWith("Bearer ") ? header.slice(7) : "";
			if (!token) return next(new HttpError(401, "UNAUTHENTICATED", "Please log in."));
			let payload: jwt.JwtPayload;
			try {
				payload = jwt.verify(token, jwtSecret, { algorithms: ["HS256"] }) as jwt.JwtPayload;
			} catch {
				return next(new HttpError(401, "SESSION_EXPIRED", "Your session has expired. Please log in again."));
			}
			try {
				const user = await repo.findUserById(Number(payload.sub));
				if (!user) return next(new HttpError(401, "UNAUTHENTICATED", "Your account no longer exists."));
				res.locals.user = user;
				next();
			} catch (err) {
				next(err);
			}
		},
	};
}
