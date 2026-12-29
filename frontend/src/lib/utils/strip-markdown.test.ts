import { describe, expect, test } from "bun:test";
import { stripMarkdown } from "./strip-markdown";

describe("stripMarkdown", () => {
	test("preserves underscores in identifiers and spaced asterisks in math (#187)", () => {
		expect(stripMarkdown("set my_var_name and HIAI_DOCS_URL")).toBe(
			"set my_var_name and HIAI_DOCS_URL",
		);
		expect(stripMarkdown("2 * 3 * 4")).toBe("2 * 3 * 4");
		expect(stripMarkdown("_really_ good")).toBe("really good");
		expect(stripMarkdown("**bold** and *italic* and __strong__")).toBe(
			"bold and italic and strong",
		);
	});

	test("strips task checkboxes, nested blockquotes, nested-paren links, and tables (#188)", () => {
		expect(stripMarkdown("- [x] done task\n- [ ] open task")).toBe(
			"done task\nopen task",
		);
		expect(stripMarkdown("> > nested")).toBe("nested");
		expect(stripMarkdown("[wiki](https://en.wikipedia.org/wiki/A_(b))")).toBe(
			"wiki",
		);
		expect(
			stripMarkdown(
				"| Name | Role |\n| --- | :---: |\n| Alice | Admin |\n| Bob | User |",
			),
		).toBe("Name Role\nAlice Admin\nBob User");
		expect(stripMarkdown("![alt](https://example.com/img_(1).png)")).toBe("");
		expect(stripMarkdown('[docs](https://example.com "Title")')).toBe("docs");
		expect(stripMarkdown('![logo](https://example.com/logo.png "Title")')).toBe(
			"",
		);
		expect(stripMarkdown("| Name |\n| --- |\n| Alice |")).toBe("Name\nAlice");
		expect(stripMarkdown("Name | Role\n--- | ---\nAlice | Admin")).toBe(
			"Name Role\nAlice Admin",
		);
		expect(stripMarkdown("| --- |")).toBe("");
		expect(stripMarkdown("a | b")).toBe("a | b");
	});

	test("recognizes tables pasted with Windows line endings", () => {
		expect(
			stripMarkdown("Name | Role\r\n--- | ---\r\nAlice | Admin\r\n\r\nNext"),
		).toBe("Name Role\nAlice Admin\n\nNext");
		expect(stripMarkdown("| Name |\r\n| --- |\r\n| Alice |")).toBe(
			"Name\nAlice",
		);
	});

	test("preserves literal pipes outside tables and strips horizontal rules before emphasis", () => {
		expect(stripMarkdown("|x| + |y|")).toBe("|x| + |y|");
		expect(stripMarkdown("|x|\n\n| Name |\n| --- |\n| Alice |\n\na | b")).toBe(
			"|x|\n\nName\nAlice\n\na | b",
		);
		expect(stripMarkdown("***")).toBe("");
		expect(stripMarkdown("___")).toBe("");
	});
});
