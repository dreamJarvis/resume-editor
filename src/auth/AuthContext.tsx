/** @format */

import {
	createContext,
	ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import { api, onUnauthorized, ownLlmStore, tokenStore } from "../api/client";
import { AiAllowance, RegisterInput, Usage, User } from "../api/types";
import { aiReviewCache } from "../components/ai/reviewCache";

type Status = "loading" | "authenticated" | "anonymous";

interface AuthValue {
	status: Status;
	user: User | null;
	usage: Usage | null;
	login(email: string, password: string): Promise<void>;
	register(input: RegisterInput): Promise<void>;
	logout(): void;
	setUsage(usage: Usage): void;
	/** Update today's AI allowance after an AI request. */
	setAiAllowance(ai: AiAllowance | undefined): void;
}

const AuthContext = createContext<AuthValue | null>(null);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
	const [status, setStatus] = useState<Status>(
		tokenStore.get() ? "loading" : "anonymous"
	);
	const [user, setUser] = useState<User | null>(null);
	const [usage, setUsage] = useState<Usage | null>(null);

	const signOut = useCallback(() => {
		tokenStore.clear();
		// The user's own API key and last AI review never outlive their session on this device.
		ownLlmStore.clear();
		aiReviewCache.clear();
		setUser(null);
		setUsage(null);
		setStatus("anonymous");
	}, []);

	useEffect(() => onUnauthorized(signOut), [signOut]);

	const setAiAllowance = useCallback((ai: AiAllowance | undefined) => {
		if (ai) setUsage((current) => (current ? { ...current, ai } : current));
	}, []);

	useEffect(() => {
		if (!tokenStore.get()) return;
		api
			.me()
			.then(({ user, usage }) => {
				setUser(user);
				setUsage(usage);
				setStatus("authenticated");
			})
			.catch(() => signOut());
	}, [signOut]);

	const value = useMemo<AuthValue>(
		() => ({
			status,
			user,
			usage,
			async login(email, password) {
				const res = await api.login(email, password);
				tokenStore.set(res.token);
				setUser(res.user);
				setUsage(res.usage);
				setStatus("authenticated");
			},
			async register(input) {
				const res = await api.register(input);
				tokenStore.set(res.token);
				setUser(res.user);
				setUsage(res.usage);
				setStatus("authenticated");
			},
			logout: signOut,
			setUsage,
			setAiAllowance,
		}),
		[status, user, usage, signOut, setAiAllowance]
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthValue {
	const value = useContext(AuthContext);
	if (!value) throw new Error("useAuth must be used inside AuthProvider");
	return value;
}
