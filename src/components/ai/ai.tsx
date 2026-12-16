/** @format */

import { Alert, Link } from "@mui/material";
import { useEffect, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { OWN_LLM_EVENT, ownLlmStore } from "../../api/client";
import { AiAllowance, AiMeta, OwnLlmSettings } from "../../api/types";

export const AI_SETTINGS_PATH = "/resume-editor/ai";

export interface ProviderPreset {
	id: string;
	name: string;
	baseUrl: string;
	/** Where to sign up and create a key, or download the app. */
	site?: string;
	/** A model on the user's computer, run by this browser: which API it speaks. */
	local?: "ollama" | "openai";
}

/** Models on the user's computer, and hosts that serve open-source models behind the OpenAI-compatible API. */
export const PROVIDERS: ProviderPreset[] = [
	{ id: "ollama-local", name: "Ollama on this computer", baseUrl: "http://localhost:11434", site: "https://ollama.com", local: "ollama" },
	{ id: "local-openai", name: "LM Studio or llama.cpp on this computer", baseUrl: "http://localhost:1234/v1", site: "https://lmstudio.ai", local: "openai" },
	{ id: "groq", name: "Groq", baseUrl: "https://api.groq.com/openai/v1", site: "https://console.groq.com" },
	{ id: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", site: "https://openrouter.ai" },
	{ id: "together", name: "Together AI", baseUrl: "https://api.together.ai/v1", site: "https://www.together.ai" },
	{ id: "deepinfra", name: "DeepInfra", baseUrl: "https://api.deepinfra.com/v1/openai", site: "https://deepinfra.com" },
	{ id: "custom", name: "Other (OpenAI-compatible)", baseUrl: "" },
];

export function providerName(settings: OwnLlmSettings): string {
	const preset = PROVIDERS.find((p) => p.id === settings.providerId && p.id !== "custom");
	if (preset) return preset.name;
	try {
		return new URL(settings.baseUrl).hostname;
	} catch {
		return "your provider";
	}
}

/** The user's own provider settings, following changes from any page or tab. */
export function useOwnLlm(): OwnLlmSettings | null {
	const [settings, setSettings] = useState(() => ownLlmStore.get());
	useEffect(() => {
		const update = () => setSettings(ownLlmStore.get());
		window.addEventListener(OWN_LLM_EVENT, update);
		window.addEventListener("storage", update);
		return () => {
			window.removeEventListener(OWN_LLM_EVENT, update);
			window.removeEventListener("storage", update);
		};
	}, []);
	return settings;
}

export function resetTime(allowance: AiAllowance): string {
	return new Date(allowance.resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Short status, e.g. for the top bar. */
export function aiUsesLabel(allowance: AiAllowance | undefined, own: OwnLlmSettings | null): string {
	if (own?.local) return "AI: on this computer";
	if (own) return "AI: your own key";
	if (!allowance) return "";
	if (allowance.serverModel === false) return "Add your AI model";
	if (allowance.limit === null) return "Unlimited AI";
	return `${allowance.remaining} of ${allowance.limit} AI uses left today`;
}

/** What pressing an AI button costs. */
export function aiCostLabel(allowance: AiAllowance | undefined, own: OwnLlmSettings | null): string {
	if (own?.local) return `Runs on ${own.model} on this computer, with no daily limit.`;
	if (own) return `Uses your own ${providerName(own)} key (${own.model}).`;
	if (!allowance || allowance.limit === null) return "";
	if (allowance.remaining === 0) return `No AI uses left today; they reset at ${resetTime(allowance)}.`;
	return `Uses 1 of your ${allowance.remaining} AI uses left today.`;
}

export function outOfAi(allowance: AiAllowance | undefined, own: OwnLlmSettings | null): boolean {
	return !own && allowance?.remaining === 0;
}

/**
 * Why a result came from rules instead of AI: allowance used up, the user's
 * own provider failed, or the server's model is down. Nothing when AI was used.
 */
export const AiNotice = ({
	ai,
	allowance,
	fallback,
}: {
	ai?: AiMeta;
	allowance?: AiAllowance;
	/** What happened instead, e.g. "these are rule-based suggestions". */
	fallback: string;
}) => {
	if (!ai || ai.used) return null;
	const settingsLink = (text: string) => (
		<Link component={RouterLink} to={AI_SETTINGS_PATH}>
			{text}
		</Link>
	);
	if (ai.limited) {
		return (
			<Alert severity='warning' sx={{ mb: 2 }}>
				You have used today's {allowance?.limit ?? ""} free AI uses, so {fallback}.
				{allowance ? ` They reset at ${resetTime(allowance)}.` : ""} {settingsLink("Use your own model")} to keep using AI.
			</Alert>
		);
	}
	if (ai.via === "local" && ai.error) {
		return (
			<Alert severity='warning' sx={{ mb: 2 }}>
				The model on this computer didn't answer ({ai.error}), so {fallback}. {settingsLink("Check its settings")}.
			</Alert>
		);
	}
	if (ai.via === "own-key" && ai.error) {
		return (
			<Alert severity='warning' sx={{ mb: 2 }}>
				Your AI provider returned an error ({ai.error}), so {fallback}. {settingsLink("Check your key")}.
			</Alert>
		);
	}
	if (ai.error) {
		return (
			<Alert severity='info' sx={{ mb: 2 }}>
				The AI model isn't available ({ai.error}), so {fallback}. {settingsLink("Use your own model")} to get AI anyway.
			</Alert>
		);
	}
	return null;
};
