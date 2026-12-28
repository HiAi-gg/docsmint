import { describe, expect, test } from "bun:test";
import { nextAvailableFolderName } from "../lib/folder-name";

describe("nextAvailableFolderName", () => {
	test("keeps the requested name when it is available", () => {
		expect(nextAvailableFolderName("Plans", ["Other"])).toBe("Plans");
	});

	test("numbers duplicates from two and fills suffix gaps", () => {
		expect(
			nextAvailableFolderName("Plans", ["Plans", "Plans 2", "Plans 4"]),
		).toBe("Plans 3");
	});

	test("keeps generated names within the API length limit", () => {
		const base = "x".repeat(255);
		const result = nextAvailableFolderName(base, [base]);
		expect(result).toHaveLength(255);
		expect(result.endsWith(" 2")).toBe(true);
	});

	test("crosses from duplicate nine to ten at the length limit", () => {
		const base = "x".repeat(255);
		const generated = (sequence: number) => {
			const suffix = ` ${sequence}`;
			return `${base.slice(0, 255 - suffix.length)}${suffix}`;
		};
		const siblings = [
			base,
			...Array.from({ length: 8 }, (_, index) => generated(index + 2)),
		];

		const next = nextAvailableFolderName(base, siblings);
		expect(next.endsWith(" 10")).toBe(true);
		expect(next).toHaveLength(255);
		expect(siblings).not.toContain(next);
		expect(nextAvailableFolderName(base, [...siblings].reverse())).toBe(next);

		const freed = generated(4);
		const withGap = siblings.filter((name) => name !== freed);
		expect(nextAvailableFolderName(base, withGap)).toBe(freed);
	});
});
