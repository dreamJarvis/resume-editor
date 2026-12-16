/** @format */

import { createTheme } from "@mui/material";

/** Calm, readable defaults: sentence-case buttons, softer corners, one accent colour. */
export const theme = createTheme({
	palette: {
		primary: { main: "#4f46e5" },
		success: { main: "#15803d" },
		background: { default: "#f8fafc" },
	},
	shape: { borderRadius: 10 },
	typography: {
		fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
		button: { textTransform: "none", fontWeight: 600 },
	},
	components: {
		MuiButton: { defaultProps: { disableElevation: true } },
		MuiPaper: { styleOverrides: { outlined: { borderColor: "#e2e8f0" } } },
		MuiTab: { styleOverrides: { root: { textTransform: "none", fontWeight: 600, minHeight: 44 } } },
	},
});
