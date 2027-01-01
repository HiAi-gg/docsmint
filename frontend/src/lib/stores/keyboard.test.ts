import { describe, expect, test } from "bun:test";

// The store creates its state with the `$state` rune when it loads. Bun does
// not compile runes, so stand in for it while the module is imported.
const runes = globalThis as { $state?: unknown };
runes.$state = <T>(value: T): T => value;
const { normaliseKeys } = await import("./keyboard.svelte");
delete runes.$state;

describe("normaliseKeys", () => {
	test.each(["Cmd+K", "meta+k", "mod+k"])("maps %s to mod+k", (keys) => {
		expect(normaliseKeys(keys)).toBe("mod+k");
	});

	test.each([
		"Shift+Mod+E",
		"mod+shift+e",
	])("puts the modifiers of %s in a fixed order", (keys) => {
		expect(normaliseKeys(keys)).toBe("mod+shift+e");
	});

	test.each([
		["Esc", "escape"],
		["Slash", "/"],
		["Question", "?"],
	])("expands %s to %s", (keys, expected) => {
		expect(normaliseKeys(keys)).toBe(expected);
	});

	test("ignores spaces around +", () => {
		expect(normaliseKeys("  Cmd +  Shift + K ")).toBe("mod+shift+k");
	});
});
