/** @format */

import { Alert, Button, Stack, TextField } from "@mui/material";
import { FormEvent, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../../api/client";
import { useAuth } from "../../auth/AuthContext";
import { AuthLayout } from "./AuthLayout";

export const Login = () => {
	const { status, login } = useAuth();
	const navigate = useNavigate();
	const location = useLocation();
	const from = (location.state as { from?: string } | null)?.from ?? "/resume-editor/";
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	if (status === "authenticated") return <Navigate to={from} replace />;

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await login(email, password);
			navigate(from, { replace: true });
		} catch (err) {
			setError(err instanceof ApiError ? err.message : "Could not log in.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<AuthLayout title='Log in' subtitle='Build, review and improve your resume, then find jobs that fit it.'>
			<form onSubmit={submit} noValidate>
				<Stack spacing={2}>
					{error && <Alert severity='error'>{error}</Alert>}
					<TextField
						label='Email'
						type='email'
						autoComplete='email'
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						required
						fullWidth
						autoFocus
					/>
					<TextField
						label='Password'
						type='password'
						autoComplete='current-password'
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						required
						fullWidth
					/>
					<Button type='submit' variant='contained' size='large' disabled={busy || !email || !password}>
						{busy ? "Logging in…" : "Log in"}
					</Button>
					<p className='text-sm text-slate-600'>
						New here?{" "}
						<Link className='text-blue-700 underline' to='/resume-editor/register'>
							Create an account
						</Link>
					</p>
				</Stack>
			</form>
		</AuthLayout>
	);
};
