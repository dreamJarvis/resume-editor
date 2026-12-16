/** @format */

import { AnyAction } from "@reduxjs/toolkit";
import { createContext, useContext } from "react";

export interface EditorTools {
	/** Run a delete action and offer to undo it. */
	removeWithUndo(label: string, action: AnyAction): void;
}

export const EditorToolsContext = createContext<EditorTools>({ removeWithUndo: () => undefined });

export const useEditorTools = () => useContext(EditorToolsContext);
