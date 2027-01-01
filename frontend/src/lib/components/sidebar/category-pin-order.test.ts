import { expect, test } from "bun:test";
import { pinnedFirst, sharedCategoryOrder } from "./category-pin-order";

const rows = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
const pins = new Set(["d", "removed", "b"]);
const ids = (list: typeof rows) => list.map((row) => row.id).join("");

test("pins only visible categories, using original rows in personal pin order", () => {
	const view = pinnedFirst(rows, pins);
	expect(ids(view)).toBe("dbace");
	expect(view[0]).toBe(rows[3]);
	expect(ids(rows)).toBe("abcde");
	expect(pinnedFirst(rows, new Set())).toBe(rows);
});

test("dragging a pinned row never reorders the shared list", () => {
	const [d, b, a, c, e] = pinnedFirst(rows, pins);
	expect(ids(sharedCategoryOrder(rows, [b, a, d, c, e], pins))).toBe("abcde");
});

test("only unpinned slots change after a drag, including across pins", () => {
	const [d, b, a, c, e] = pinnedFirst(rows, pins);
	const order = sharedCategoryOrder(rows, [e, d, b, a, c], pins);
	expect(ids(order)).toBe("ebadc");
	expect(ids(pinnedFirst(order, pins))).toBe("dbeac");
	expect(sharedCategoryOrder(rows, [e, e, a, b, c], pins)).toBe(rows);
	expect(sharedCategoryOrder(rows, [b, a, c], pins)).toBe(rows);
});

test("a workspace without pins retains its normal drag order", () => {
	const dropped = [...rows].reverse();
	expect(sharedCategoryOrder(rows, dropped, new Set())).toBe(dropped);
});
