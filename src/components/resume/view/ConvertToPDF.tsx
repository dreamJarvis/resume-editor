/** @format */

/**
 * Preview & download. The preview is a sheet of paper the size of the chosen page;
 * "Download PDF" prints the same document through the browser, whose PDF keeps
 * real, selectable text and clickable links (an image PDF would be unreadable to ATS).
 */
import DownloadIcon from "@mui/icons-material/Download";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import { Alert, Box, Button, Chip, Container, Paper, Stack, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link as RouterLink } from "react-router-dom";
import { useResumeData } from "../../../resume/useResumeData";
import { IResumeData } from "../../../services/types";
import { useResumeEditor } from "../../editor/ResumeEditor";
import { isBlankResume, ResumeDocument } from "./ResumeDocument";

type PageSize = "a4" | "letter";

const INCH = 96;
const PAGES: Record<PageSize, { label: string; css: string; width: number; height: number }> = {
	a4: { label: "A4", css: "A4", width: 8.27 * INCH, height: 11.69 * INCH },
	letter: { label: "US Letter", css: "letter", width: 8.5 * INCH, height: 11 * INCH },
};
/** Page margins, in inches: the same on screen and in the PDF. */
const MARGIN = { y: 0.6, x: 0.75 };
const PAGE_SIZE_KEY = "resume-editor.page-size";

function initialPageSize(): PageSize {
	const saved = localStorage.getItem(PAGE_SIZE_KEY);
	if (saved === "a4" || saved === "letter") return saved;
	return /^en-(US|CA)$|^es-(US|MX)$/i.test(navigator.language) ? "letter" : "a4";
}

/** "Asha_Verma_Resume": the name the browser suggests for the PDF. */
export function pdfFileName(resume: IResumeData): string {
	const name = [resume.personalDetails.firstName, resume.personalDetails.lastName]
		.map((s) => (s ?? "").trim().replace(/[^\p{L}\p{N}-]+/gu, "_"))
		.filter(Boolean)
		.join("_");
	return name ? `${name}_Resume` : "Resume";
}

/** Width of the preview area, and the height of the printed content, as they change. */
function useMeasure(pageSize: PageSize, blank: boolean) {
	const areaRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const [areaWidth, setAreaWidth] = useState<number | null>(null);
	const [contentHeight, setContentHeight] = useState<number | null>(null);

	useLayoutEffect(() => {
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			if (areaRef.current) setAreaWidth(areaRef.current.clientWidth);
			if (contentRef.current) setContentHeight(contentRef.current.offsetHeight);
		});
		if (areaRef.current) observer.observe(areaRef.current);
		if (contentRef.current) observer.observe(contentRef.current);
		return () => observer.disconnect();
	}, [pageSize, blank]);

	return { areaRef, contentRef, areaWidth, contentHeight };
}

export const ConvertToPDF = () => {
	const resume = useResumeData();
	const editor = useResumeEditor();
	const [size, setSize] = useState<PageSize>(initialPageSize);
	const page = PAGES[size];
	const blank = isBlankResume(resume);
	const { areaRef, contentRef, areaWidth, contentHeight } = useMeasure(size, blank);

	useEffect(() => localStorage.setItem(PAGE_SIZE_KEY, size), [size]);

	const perPage = page.height - 2 * MARGIN.y * INCH;
	const pages = contentHeight ? Math.max(1, Math.ceil((contentHeight - 1) / perPage)) : null;
	// Shrink the sheet to fit narrow screens; the PDF is unaffected.
	const scale = areaWidth ? Math.min(1, areaWidth / page.width) : 1;
	const sheetHeight = Math.max(page.height, (contentHeight ?? 0) + 2 * MARGIN.y * INCH);

	const download = () => {
		const previous = document.title;
		document.title = pdfFileName(resume);
		window.addEventListener("afterprint", () => (document.title = previous), { once: true });
		window.print();
	};

	return (
		<>
			{/* Print only the resume, on the chosen paper, with the same margins as the preview. */}
			<style>{`
				@page { size: ${page.css}; margin: ${MARGIN.y}in ${MARGIN.x}in; }
				@media print {
					html, body { background: #fff !important; }
					body > *:not(.rd-print-root) { display: none !important; }
					body > .rd-print-root { display: block !important; }
				}
			`}</style>
			{createPortal(
				<div className='rd-print-root' aria-hidden='true'>
					<ResumeDocument resume={resume} />
				</div>,
				document.body
			)}
			<Container maxWidth='lg' className='py-8 text-left'>
				<Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ md: "center" }}>
					<Box sx={{ flex: 1 }}>
						<Typography variant='h4' component='h1' fontWeight={700}>
							Preview & download
						</Typography>
						<Typography color='text.secondary'>This is your current draft, exactly as the PDF will look.</Typography>
					</Box>
					<Stack direction='row' spacing={1.5} alignItems='center' flexWrap='wrap' useFlexGap>
						<ToggleButtonGroup
							size='small'
							exclusive
							value={size}
							onChange={(_, value: PageSize | null) => value && setSize(value)}
							aria-label='Paper size'>
							{(Object.keys(PAGES) as PageSize[]).map((key) => (
								<ToggleButton key={key} value={key} sx={{ px: 1.5 }}>
									{PAGES[key].label}
								</ToggleButton>
							))}
						</ToggleButtonGroup>
						<Button variant='outlined' startIcon={<EditOutlinedIcon />} onClick={() => editor.open()}>
							Edit resume
						</Button>
						<Button variant='contained' startIcon={<DownloadIcon />} onClick={download} disabled={blank}>
							Download PDF
						</Button>
					</Stack>
				</Stack>

				{blank ? (
					<Paper sx={{ mt: 4, p: { xs: 3, sm: 5 }, textAlign: "center" }}>
						<Typography variant='h6' component='h2'>
							Nothing to preview yet
						</Typography>
						<Typography color='text.secondary' sx={{ mt: 1, mb: 3 }}>
							Fill in your details or upload the CV you have, and it will appear here as a print-ready page.
						</Typography>
						<Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} justifyContent='center'>
							<Button variant='contained' startIcon={<EditOutlinedIcon />} onClick={() => editor.open("personal")}>
								Start building
							</Button>
							<Button variant='outlined' startIcon={<UploadFileOutlinedIcon />} component={RouterLink} to='/resume-editor/'>
								Upload a CV
							</Button>
						</Stack>
					</Paper>
				) : (
					<>
						<Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }} sx={{ mt: 3, mb: 2 }}>
							{pages !== null && (
								<Chip
									size='small'
									color={pages === 1 ? "success" : pages === 2 ? "default" : "warning"}
									variant='outlined'
									label={pages === 1 ? "Fits on 1 page" : `${pages} pages`}
								/>
							)}
							<Typography variant='body2' color='text.secondary'>
								Download opens your browser’s print window: choose <strong>Save as PDF</strong>. The PDF keeps real text and
								clickable links, so applicant tracking systems can read it.
							</Typography>
						</Stack>
						{pages !== null && pages > 2 && (
							<Alert severity='warning' sx={{ mb: 2 }}>
								Most recruiters expect one or two pages. Trim older jobs to their strongest two or three points.
							</Alert>
						)}

						<Box sx={{ bgcolor: "#e2e8f0", borderRadius: 3, p: { xs: 1.5, sm: 4 }, overflow: "hidden" }}>
							<Box ref={areaRef}>
								<Box sx={{ width: page.width * scale, height: sheetHeight * scale, mx: "auto" }}>
									<Box
										component='section'
										aria-label='Resume preview'
										className='rd-sheet'
										sx={{
											width: page.width,
											minHeight: page.height,
											px: `${MARGIN.x}in`,
											py: `${MARGIN.y}in`,
											transform: scale < 1 ? `scale(${scale})` : undefined,
											transformOrigin: "top left",
										}}>
										<div ref={contentRef}>
											<ResumeDocument resume={resume} />
										</div>
										{pages !== null &&
											Array.from({ length: pages - 1 }, (_, i) => (
												<div key={i} className='rd-page-break' style={{ top: MARGIN.y * INCH + (i + 1) * perPage }}>
													<span>Page {i + 2}</span>
												</div>
											))}
									</Box>
								</Box>
							</Box>
						</Box>
					</>
				)}
			</Container>
		</>
	);
};
