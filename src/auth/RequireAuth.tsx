/** @format */

import { CircularProgress } from "@mui/material";
import { ReactElement } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";

export const FullPageSpinner = () => (
	<div className='flex h-screen items-center justify-center'>
		<CircularProgress />
	</div>
);

export const RequireAuth = ({ children }: { children: ReactElement }) => {
	const { status } = useAuth();
	const location = useLocation();
	if (status === "loading") return <FullPageSpinner />;
	if (status === "anonymous") {
		return (
			<Navigate
				to='/resume-editor/login'
				replace
				state={{ from: location.pathname }}
			/>
		);
	}
	return children;
};
