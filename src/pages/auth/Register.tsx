/** @format */

import GitHubIcon from "@mui/icons-material/GitHub";
import LinkedInIcon from "@mui/icons-material/LinkedIn";
import { Alert, Button, InputAdornment, Stack, TextField } from "@mui/material";
import { ChangeEvent, FormEvent, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "../../api/client";
import { RegisterInput } from "../../api/types";
import { useAuth } from "../../auth/AuthContext";
import { AuthLayout } from "./AuthLayout";

type Field = keyof RegisterInput;

const GITHUB = /^(https?:\/\/)?(www\.)?github\.com\/[A-Za-z0-9-]+\/?$/i;
const LINKEDIN = /^(https?:\/\/)?([a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]{3,}\/?(\?.*)?$/i;

/** Checks run before submitting; the server validates again. */
function localErrors(form: RegisterInput): Partial<Record<Field, string>> {
	const errors: Partial<Record<Field, string>> = {};
	if (!form.firstName.trim()) errors.firstName = "Required";
	if (!form.lastName.trim()) errors.lastName = "Required";
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errors.email = "Enter a valid email address";
	if (form.password.length < 8 || !/[a-zA-Z]/.test(form.password) || !/\d/.test(form.password))
		errors.password = "At least 8 characters, with letters and a number";
	if (!GITHUB.test(form.githubUrl.trim())) errors.githubUrl = "Your GitHub profile, like https://github.com/username";
	if (!LINKEDIN.test(form.linkedinUrl.trim()))
		errors.linkedinUrl = "Your LinkedIn profile, like https://www.linkedin.com/in/your-name";
	return errors;
}

export const Register = () => {
	const { status, register } = useAuth();
	const navigate = useNavigate();
	const [form, setForm] = useState<RegisterInput>({
		firstName: "",
		lastName: "",
		email: "",
		password: "",
		githubUrl: "",
		linkedinUrl: "",
	});
	const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
	const [serverErrors, setServerErrors] = useState<Partial<Record<Field, string>>>({});
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	if (status === "authenticated") return <Navigate to='/resume-editor/' replace />;

	// Server messages win, but only where the server actually reported one.
	const errors: Partial<Record<Field, string>> = { ...localErrors(form) };
	(Object.keys(serverErrors) as Field[]).forEach((key) => {
		if (serverErrors[key]) errors[key] = serverErrors[key];
	});
	const show = (field: Field) => (touched[field] ? errors[field] : undefined);

	const field = (name: Field) => ({
		value: form[name],
		onChange: (e: ChangeEvent<HTMLInputElement>) => {
			setForm({ ...form, [name]: e.target.value });
			setServerErrors({ ...serverErrors, [name]: undefined });
		},
		onBlur: () => setTouched({ ...touched, [name]: true }),
		error: Boolean(show(name)),
		helperText: show(name),
		fullWidth: true,
		required: true,
	});

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setTouched({ firstName: true, lastName: true, email: true, password: true, githubUrl: true, linkedinUrl: true });
		if (Object.keys(localErrors(form)).length) return;
		setBusy(true);
		setError(null);
		try {
			await register(form);
			navigate("/resume-editor/", { replace: true });
		} catch (err) {
			if (err instanceof ApiError && err.details?.length) {
				const byField: Partial<Record<Field, string>> = {};
				err.details.forEach((d) => (byField[d.path as Field] = d.message));
				setServerErrors(byField);
			}
			setError(err instanceof ApiError ? err.message : "Could not create your account.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<AuthLayout
			title='Create your account'
			subtitle='Your GitHub and LinkedIn profiles go on your resume and help recruiters verify your work.'>
			<form onSubmit={submit} noValidate>
				<Stack spacing={2}>
					{error && <Alert severity='error'>{error}</Alert>}
					<Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
						<TextField label='First name' autoComplete='given-name' {...field("firstName")} />
						<TextField label='Last name' autoComplete='family-name' {...field("lastName")} />
					</Stack>
					<TextField label='Email' type='email' autoComplete='email' {...field("email")} />
					<TextField label='Password' type='password' autoComplete='new-password' {...field("password")} />
					<TextField
						label='GitHub profile'
						placeholder='https://github.com/username'
						{...field("githubUrl")}
						InputProps={{
							startAdornment: (
								<InputAdornment position='start'>
									<GitHubIcon fontSize='small' />
								</InputAdornment>
							),
						}}
					/>
					<TextField
						label='LinkedIn profile'
						placeholder='https://www.linkedin.com/in/your-name'
						{...field("linkedinUrl")}
						InputProps={{
							startAdornment: (
								<InputAdornment position='start'>
									<LinkedInIcon fontSize='small' />
								</InputAdornment>
							),
						}}
					/>
					<Button type='submit' variant='contained' size='large' disabled={busy}>
						{busy ? "Creating account…" : "Create account"}
					</Button>
					<p className='text-sm text-slate-600'>
						Already have an account?{" "}
						<Link className='text-blue-700 underline' to='/resume-editor/login'>
							Log in
						</Link>
					</p>
				</Stack>
			</form>
		</AuthLayout>
	);
};
