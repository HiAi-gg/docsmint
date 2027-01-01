import { describe, expect, test } from "bun:test";
import { createFrontendExtensions } from "./context";
import type { DocTabDefinition } from "./types";

describe("frontend extension manifest", () => {
	test("creates every extension category with isolated arrays", () => {
		const first = createFrontendExtensions();
		const second = createFrontendExtensions();

		expect(Object.keys(first)).toEqual([
			"sidebarTop",
			"sidebarFooterActions",
			"navigation",
			"dashboardWidgets",
			"searchWidgets",
			"documentTabs",
			"editorActions",
			"documentMenuActions",
			"settingsSections",
			"profileActions",
			"commandPaletteActions",
			"sharedDocumentHeaderActions",
			"sharedDocumentTabs",
			"sharedDocumentNotesModes",
			"sharedDocumentEditorModes",
		]);
		expect(first.navigation).not.toBe(second.navigation);
		expect(first.sidebarTop).toEqual([]);
		expect(first.documentTabs).not.toBe(second.documentTabs);
		expect(first.searchWidgets).not.toBe(second.searchWidgets);
		expect(first.sharedDocumentNotesModes).not.toBe(
			second.sharedDocumentNotesModes,
		);
	});

	test("only exposes personal category pins on the requesting host", () => {
		const categoryPins = {
			ids: () => ["a"],
			label: () => "Unpin category",
			disabled: () => false,
			toggle: () => {},
		};
		const host = createFrontendExtensions({ categoryPins });
		expect(host.categoryPins?.ids()).toEqual(["a"]);
		expect(host.categoryPins).not.toBe(categoryPins);
		expect(createFrontendExtensions().categoryPins).toBeUndefined();
	});

	test("preserves the existing document-tab contract", () => {
		const tab = {
			id: "html-preview",
			label: "HTML Preview",
			component: (() => null) as unknown as DocTabDefinition["component"],
		};
		const extensions = createFrontendExtensions({ documentTabs: [tab] });

		expect(extensions.documentTabs).toEqual([tab]);
	});

	test("copies supplied arrays so callers can safely reuse their input", () => {
		const navigation = [{ id: "templates", label: "Templates" }];
		const extensions = createFrontendExtensions({ navigation });

		navigation.push({ id: "billing", label: "Billing" });
		expect(extensions.navigation).toHaveLength(1);
	});
});
