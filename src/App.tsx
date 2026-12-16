/** @format */

import { Outlet } from "react-router-dom";
import "./App.css";
import { RequireAuth } from "./auth/RequireAuth";
import { ResumeEditorProvider } from "./components/editor/ResumeEditor";
import { TopBar } from "./components/TopBar";
import { ResumeSyncProvider } from "./resume/ResumeSync";

function App() {
	return (
		<div className='App min-h-screen bg-slate-50'>
			<RequireAuth>
				<ResumeSyncProvider>
					<ResumeEditorProvider>
						<TopBar />
						<main>
							<Outlet />
						</main>
					</ResumeEditorProvider>
				</ResumeSyncProvider>
			</RequireAuth>
		</div>
	);
}

export default App;
