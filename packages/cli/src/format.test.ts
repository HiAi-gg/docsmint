import { describe, expect, test } from "bun:test";
import { displayWidth, renderTable, truncate } from "./format.js";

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
