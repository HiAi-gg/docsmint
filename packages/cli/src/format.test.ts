import { describe, expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { displayWidth, renderFolderTree, renderTable, truncate } from "./format.js";

describe("CLI table formatting with wide characters", () => {
	test("rows with Japanese and ASCII titles line up", () => {
		const table = renderTable(
			[
				{ title: "日本語", id: "1" },
				{ title: "abc", id: "2" },
			],
			[
				{ header: "T", width: 10, get: (r) => r.title },
				{ header: "ID", width: 3, get: (r) => r.id },
			],
		);
		const lines = table.split("\n");
		// The ID column must start at the same terminal column on both rows:
		// 日本語 is 6 columns wide, so it gets 4 padding spaces + 2 separator.
		expect(lines[2]).toBe(`日本語${" ".repeat(4)}  1  `);
		expect(lines[3]).toBe(`abc${" ".repeat(7)}  2  `);
		expect(displayWidth(lines[2]!)).toBe(displayWidth(lines[3]!));
	});

	test("truncating never exceeds the column width", () => {
		for (const max of [1, 2, 3, 4, 5, 7]) {
			expect(displayWidth(truncate("日本語abc日本語", max))).toBeLessThanOrEqual(max);
			expect(displayWidth(truncate("中文标题中文标题", max))).toBeLessThanOrEqual(max);
		}
		expect(truncate("日本語", 6)).toBe("日本語");
		expect(truncate("日本語a", 6)).toBe("日本…");
		expect(truncate("abcdef", 4)).toBe("abc…");
	});
});


describe("CLI table formatting", () => {
	test("empty tables and folder lists render no output", () => {
		expect(
			renderTable<string>([], [{ header: "Name", width: 4, get: (value) => value }]),
		).toBe("");
		expect(renderFolderTree([])).toBe("");
	});

	test("truncates and pads a long table value before the next column", () => {
		const table = renderTable(
			[{ name: "ab日本", id: "7" }],
			[
				{ header: "Name", width: 4, get: (row) => row.name },
				{ header: "ID", width: 2, get: (row) => row.id },
			],
		);
		expect(table.split("\n")[2]).toBe("ab…   7 ");
	});

	test("right-aligned values are padded on the left", () => {
		const table = renderTable(
			[{ count: "7" }, { count: "42" }],
			[{ header: "N", width: 4, align: "right", get: (row) => row.count }],
		);
		expect(table.split("\n").slice(2)).toEqual(["   7", "  42"]);
	});
});

describe("CLI folder tree formatting", () => {
	test("indents two nested child levels", () => {
		const folders = [
			{ id: "leaf", name: "Leaf", parentId: "child" },
			{ id: "root", name: "Root" },
			{ id: "child", name: "Child", parentId: "root" },
		];
		expect(stripVTControlCharacters(renderFolderTree(folders))).toBe(
			"▸ Root (root)\n  └─ Child (child)\n    └─ Leaf (leaf)",
		);
	});

	test("both omitted and null parent IDs render as roots", () => {
		const folders = [
			{ id: "missing", name: "Missing" },
			{ id: "null", name: "Null", parentId: null },
		];
		const expected = "▸ Missing (missing)\n▸ Null (null)";
		expect(stripVTControlCharacters(renderFolderTree(folders))).toBe(expected);
		expect(stripVTControlCharacters(renderFolderTree(folders, { parentId: null }))).toBe(expected);
	});
});
