/** @format */

import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { PageNotFound } from "./Errors/PageNotFound";
import { Provider } from "react-redux";
import { store } from "./store";
import App from "./App";
import "./index.css";
import { ConvertToPDF } from "./components/resume/view/ConvertToPDF";
import { AuthProvider } from "./auth/AuthContext";
import { Login } from "./pages/auth/Login";
import { Register } from "./pages/auth/Register";
import { Dashboard } from "./pages/Dashboard";
import { AtsReview } from "./pages/AtsReview";
import { Jobs } from "./pages/Jobs";
import { AiSettings } from "./pages/AiSettings";
import { theme } from "./theme";

/** The old one-page-per-section editor: those addresses now open the side panel. */
const editAt = (section: string) => <Navigate to={`/resume-editor/?edit=${section}`} replace />;

const root = ReactDOM.createRoot(
	document.getElementById("root") as HTMLElement
);

const appRouter = createBrowserRouter([
	{
		path: "/resume-editor/login",
		element: <Login />,
		errorElement: <PageNotFound />,
	},
	{
		path: "/resume-editor/register",
		element: <Register />,
		errorElement: <PageNotFound />,
	},
	{
		path: "/",
		element: <App />,
		errorElement: <PageNotFound />,
		children: [
			{
				index: true,
				element: <Navigate to='resume-editor/' replace />,
			},
			{
				path: "resume-editor/",
				element: <Dashboard />,
			},
			{
				path: "resume-editor/personal",
				element: editAt("personal"),
			},
			{
				path: "resume-editor/upload",
				element: <Navigate to='/resume-editor/' replace />,
			},
			{
				path: "resume-editor/review",
				element: <AtsReview />,
			},
			{
				path: "resume-editor/jobs",
				element: <Jobs />,
			},
			{
				path: "resume-editor/ai",
				element: <AiSettings />,
			},
			{
				path: "resume-editor/educational",
				element: editAt("education"),
			},
			{
				path: "resume-editor/employment",
				element: editAt("experience"),
			},
			{
				path: "resume-editor/projects",
				element: editAt("projects"),
			},
			{
				path: "resume-editor/skills",
				element: editAt("skills"),
			},
			{
				path: "resume-editor/convert_pdf",
				element: <ConvertToPDF />,
			},
		],
	},
]);

root.render(
	<React.StrictMode>
		<ThemeProvider theme={theme}>
			<Provider store={store}>
				<AuthProvider>
					<RouterProvider router={appRouter} />
				</AuthProvider>
			</Provider>
		</ThemeProvider>
	</React.StrictMode>
);
