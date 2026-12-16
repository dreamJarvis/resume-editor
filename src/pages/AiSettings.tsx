/** @format */

import KeyIcon from "@mui/icons-material/Key";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import {
	Alert,
	Autocomplete,
	Box,
	Button,
	Chip,
	Container,
	IconButton,
	InputAdornment,
	LinearProgress,
	Link,
	MenuItem,
	Paper,
	Stack,
	TextField,
	Typography,
} from "@mui/material";
import { FormEvent, useEffect, useState } from "react";
import { api, ApiError, ownLlmStore } from "../api/client";
import { listLocalModels, testLocalModel } from "../api/localModel";
import { Health, OwnLlmSettings } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { PROVIDERS, ProviderPreset, providerName, resetTime, useOwnLlm } from "../components/ai/ai";

type Message = { severity: "success" | "error" | "warning" | "info"; text: string };

function maskKey(key: string): string {
	return key ? `•••• ${key.slice(-4)}` : "no key";
}

const DEFAULT_PROVIDER = PROVIDERS.find((p) => p.id === "groq")!;

/** How to get a model on this computer ready for this page. */
const LocalSetup = ({ preset }: { preset: ProviderPreset }) => {
	const origin = window.location.origin;
	const onLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin);
	return (
		<Alert severity='info' sx={{ mt: 2 }}>
			{preset.local === "ollama" ? (
				<ol className='list-decimal ml-5 space-y-1'>
					<li>
						Install Ollama from{" "}
						<Link href='https://ollama.com/download' target='_blank' rel='noopener noreferrer'>
							ollama.com
						</Link>{" "}
						and download a model, e.g. <code>ollama pull llama3.1:8b</code>.
					</li>
					{!onLocalhost && (
						<li>
							Let this site use it: set <code>OLLAMA_ORIGINS={origin}</code> as an environment variable, then restart Ollama.
						</li>
					)}
					<li>If your browser asks whether this site may access devices on your local network, allow it.</li>
				</ol>
			) : (
				<ol className='list-decimal ml-5 space-y-1'>
					<li>
						In LM Studio, load a model, open the Developer tab, start the server and turn on <strong>Enable CORS</strong>. For a
						llama.cpp server, start it with <code>--port 1234</code>.
					</li>
					<li>If your browser asks whether this site may access devices on your local network, allow it.</li>
				</ol>
			)}
			<Typography variant='body2' sx={{ mt: 1 }}>
				This browser runs the model: our server writes the prompts and checks the answers, and never connects to your
				computer. There is no daily limit.
			</Typography>
		</Alert>
	);
};

export const AiSettings = () => {
	const { usage } = useAuth();
	const own = useOwnLlm();
	const allowance = usage?.ai;
	const [health, setHealth] = useState<Health | null>(null);

	const [editing, setEditing] = useState(!own);
	const [providerId, setProviderId] = useState(own?.providerId ?? DEFAULT_PROVIDER.id);
	const [baseUrl, setBaseUrl] = useState(own?.baseUrl ?? DEFAULT_PROVIDER.baseUrl);
	const [apiKey, setApiKey] = useState(own?.apiKey ?? "");
	const [model, setModel] = useState(own?.model ?? "");
	const [models, setModels] = useState<string[]>([]);
	const [showKey, setShowKey] = useState(false);
	const [busy, setBusy] = useState<"models" | "save" | null>(null);
	const [message, setMessage] = useState<Message | null>(null);

	useEffect(() => {
		api.health().then(setHealth).catch(() => setHealth(null));
	}, []);

	const preset = PROVIDERS.find((p) => p.id === providerId) ?? PROVIDERS[PROVIDERS.length - 1];
	const local = preset.local;
	const ownKeyEnabled = health?.ownKey?.enabled !== false;
	// A model on this computer needs no key (LM Studio and llama.cpp can have one).
	const needsKey = !local;

	const chooseProvider = (id: string) => {
		const next = PROVIDERS.find((p) => p.id === id)!;
		setProviderId(id);
		setBaseUrl(next.baseUrl);
		// A key never follows the user to another provider (or to a server on this computer).
		setApiKey("");
		setModels([]);
		setModel("");
		setMessage(null);
	};

	const loadModels = async () => {
		setBusy("models");
		setMessage(null);
		if (local) {
			try {
				const found = await listLocalModels({ local, baseUrl, apiKey: apiKey.trim() });
				setModels(found);
				setMessage(
					found.length
						? { severity: "success", text: `Found ${found.length} model${found.length === 1 ? "" : "s"} on this computer.` }
						: { severity: "warning", text: "The model server answered, but has no models yet. Download one first." }
				);
			} catch (err) {
				setMessage({ severity: "error", text: err instanceof Error ? err.message : "Could not reach the model server." });
			} finally {
				setBusy(null);
			}
			return;
		}
		try {
			const res = await api.testOwnKey({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim() });
			setModels(res.models);
			if (!res.ok) setMessage({ severity: "error", text: res.error ?? "The provider did not answer." });
			else if (!res.models.length) setMessage({ severity: "info", text: "The key works, but the provider did not list its models. Type the model id." });
			else setMessage({ severity: "success", text: `The key works. Choose one of ${res.models.length} models.` });
		} catch (err) {
			setMessage({ severity: "error", text: err instanceof ApiError ? err.message : "Could not check the key." });
		} finally {
			setBusy(null);
		}
	};

	const testAndSave = async (e: FormEvent) => {
		e.preventDefault();
		const settings: OwnLlmSettings = {
			providerId,
			baseUrl: baseUrl.trim(),
			apiKey: apiKey.trim(),
			model: model.trim(),
			...(local ? { local } : {}),
		};
		setBusy("save");
		setMessage(null);
		try {
			const res = local ? await testLocalModel(settings) : await api.testOwnKey(settings);
			if (res.models.length) setModels(res.models);
			if (!res.ok) {
				setMessage({ severity: "error", text: `Not saved: ${res.error ?? "the model did not answer."}` });
				return;
			}
			ownLlmStore.set(settings);
			setEditing(false);
			const seconds = res.latencyMs !== undefined ? ` in ${(res.latencyMs / 1000).toFixed(1)} s` : "";
			setMessage({
				severity: "success",
				text: local
					? `Connected: ${settings.model} answered${seconds}. AI reviews, CV reading and job profiles now run on this computer, with no daily limit.`
					: `Connected: ${settings.model} answered${seconds}. AI reviews, CV reading and job profiles now use your key.`,
			});
		} catch (err) {
			setMessage({ severity: "error", text: err instanceof ApiError ? err.message : "Could not check the key." });
		} finally {
			setBusy(null);
		}
	};

	const remove = () => {
		ownLlmStore.clear();
		setApiKey("");
		setModels([]);
		setEditing(true);
		setMessage({
			severity: "info",
			text: own?.local
				? "AI no longer uses the model on this computer. AI features use the free daily allowance again."
				: "Your key was removed from this browser. AI features use the free daily allowance again.",
		});
	};

	return (
		<Container maxWidth='md' className='py-8 text-left'>
			<Typography variant='h4' component='h1' fontWeight={700}>
				AI settings
			</Typography>
			<Typography color='text.secondary' sx={{ mb: 3 }}>
				AI reviews your resume, reads uploaded CVs and summarises your profile for job matching.
			</Typography>

			<Paper elevation={1} sx={{ p: 3, mb: 3 }}>
				<Typography variant='h6'>{allowance?.limit === null ? "AI uses" : "Free AI uses"}</Typography>
				{!allowance ? (
					<LinearProgress sx={{ mt: 2 }} />
				) : allowance.limit === null ? (
					<Typography sx={{ mt: 1 }}>
						{health?.llm.provider === "none"
							? "This server has no AI model, so AI runs only on a model you add below, with no limit. Without one, reviews and CV reading use rules."
							: health?.freeDailyAiLimit === null
							? "Unlimited. This server runs its own open-source model, so AI uses are not counted."
							: "Your plan has unlimited AI uses."}
					</Typography>
				) : (
					<>
						<Typography sx={{ mt: 1 }}>
							<strong>
								{allowance.remaining} of {allowance.limit}
							</strong>{" "}
							left today · resets at {resetTime(allowance)}
						</Typography>
						<LinearProgress
							variant='determinate'
							value={allowance.limit ? ((allowance.remaining ?? 0) / allowance.limit) * 100 : 0}
							color={allowance.remaining === 0 ? "error" : "primary"}
							sx={{ mt: 1, height: 6, borderRadius: 3 }}
						/>
					</>
				)}
				{allowance?.limit !== null && (
					<Typography variant='body2' color='text.secondary' sx={{ mt: 1.5 }}>
						Each AI review, each CV read by AI and each new job profile uses one. A job profile is only rebuilt when your resume
						has changed. When they run out you still get rule-based results.
						{own ? " They are not used while your own model is on." : ""}
					</Typography>
				)}
				{health && !health.llm.available && health.llm.provider !== "none" && !own && (
					<Alert severity='info' sx={{ mt: 2 }}>
						The server's AI model is not available right now ({health.llm.reason}). Use your own model to use AI anyway.
					</Alert>
				)}
			</Paper>

			<Paper elevation={1} sx={{ p: 3 }}>
				<Stack direction='row' spacing={1} alignItems='center'>
					<KeyIcon color='action' />
					<Typography variant='h6'>Use your own AI model</Typography>
					{own && <Chip size='small' color='success' label='On' />}
				</Stack>
				<Typography variant='body2' sx={{ mt: 1 }}>
					For unlimited AI, either run a free open-source model on this computer with{" "}
					<strong>Ollama</strong> or <strong>LM Studio</strong>, or add a key from a provider that serves open-source models,
					such as Groq, OpenRouter, Together AI or DeepInfra (you pay the provider; a resume review is a few thousand tokens).
				</Typography>
				<Typography variant='body2' color='text.secondary' sx={{ mt: 1 }}>
					These settings are kept only in this browser and removed when you log out. A key is sent with AI requests, used for
					that request and never saved on our server. Never enter the password of your AI account here, only an API key.
				</Typography>

				{message && (
					<Alert severity={message.severity} sx={{ mt: 2 }} onClose={() => setMessage(null)}>
						{message.text}
					</Alert>
				)}

				{!ownKeyEnabled ? (
					<Alert severity='info' sx={{ mt: 2 }}>
						Using your own key is turned off on this server.
					</Alert>
				) : own && !editing ? (
					<Box sx={{ mt: 2 }}>
						<Typography>
							<strong>{providerName(own)}</strong> · {own.model} ·{" "}
							{own.local ? `${own.baseUrl} · no daily limit` : `key ${maskKey(own.apiKey)}`}
						</Typography>
						<Stack direction='row' spacing={1.5} sx={{ mt: 2 }}>
							<Button variant='outlined' onClick={() => setEditing(true)}>
								Change
							</Button>
							<Button color='error' onClick={remove}>
								{own.local ? "Stop using it" : "Remove key"}
							</Button>
						</Stack>
					</Box>
				) : (
					<Box component='form' onSubmit={testAndSave} sx={{ mt: 2 }}>
						<Stack spacing={2}>
							<TextField select label='Provider' value={providerId} onChange={(e) => chooseProvider(e.target.value)}>
								{PROVIDERS.map((p) => (
									<MenuItem key={p.id} value={p.id}>
										{p.name}
									</MenuItem>
								))}
							</TextField>
							<TextField
								label={local ? "Address on this computer" : "API base URL"}
								value={baseUrl}
								onChange={(e) => setBaseUrl(e.target.value)}
								placeholder={local ? preset.baseUrl : "https://api.example.com/v1"}
								helperText={
									local === "ollama"
										? "Where Ollama listens; 11434 unless you changed it."
										: "The OpenAI-compatible address, ending before /chat/completions."
								}
								required
							/>
							{local !== "ollama" && (
								<TextField
									label={needsKey ? "API key" : "API key (if your server has one)"}
									type={showKey ? "text" : "password"}
									value={apiKey}
									onChange={(e) => setApiKey(e.target.value)}
									autoComplete='off'
									required={needsKey}
									helperText={
										preset.site && needsKey ? (
											<>
												Create one at{" "}
												<Link href={preset.site} target='_blank' rel='noopener noreferrer'>
													{new URL(preset.site).hostname}
												</Link>
											</>
										) : undefined
									}
									InputProps={{
										endAdornment: (
											<InputAdornment position='end'>
												<IconButton aria-label={showKey ? "Hide key" : "Show key"} onClick={() => setShowKey(!showKey)} edge='end'>
													{showKey ? <VisibilityOff /> : <Visibility />}
												</IconButton>
											</InputAdornment>
										),
									}}
								/>
							)}
							<Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "flex-start" }}>
								<Autocomplete
									freeSolo
									options={models}
									inputValue={model}
									onInputChange={(_e, value) => setModel(value)}
									sx={{ flex: 1 }}
									renderInput={(params) => (
										<TextField
											{...params}
											label='Model'
											required
											helperText={
												local ? "Load the models on this computer, or type a model name." : "Load the models your key can use, or type a model id."
											}
										/>
									)}
								/>
								<Button
									variant='outlined'
									onClick={loadModels}
									disabled={!baseUrl.trim() || (needsKey && !apiKey.trim()) || busy !== null}
									sx={{ mt: { sm: 1 } }}>
									{busy === "models" ? "Loading…" : "Load models"}
								</Button>
							</Stack>
						</Stack>
						{local && <LocalSetup preset={preset} />}
						<Stack direction='row' spacing={1.5} sx={{ mt: 3 }}>
							<Button
								type='submit'
								variant='contained'
								disabled={!baseUrl.trim() || (needsKey && !apiKey.trim()) || !model.trim() || busy !== null}>
								{busy === "save" ? "Testing…" : "Test and save"}
							</Button>
							{own && (
								<Button
									onClick={() => {
										setEditing(false);
										setMessage(null);
									}}>
									Cancel
								</Button>
							)}
						</Stack>
					</Box>
				)}
			</Paper>
		</Container>
	);
};
