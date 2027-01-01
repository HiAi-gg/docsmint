/** Project personal pins onto the visible tree without duplicating rows. */
export function pinnedFirst<T extends { id: string }>(
	rows: T[],
	pins: ReadonlySet<string>,
): T[] {
	if (!pins.size) return rows;
	const remaining = new Map(rows.map((row) => [row.id, row]));
	const result: T[] = [];
	for (const id of pins) {
		const row = remaining.get(id);
		if (row) result.push(row);
		remaining.delete(id);
	}
	return result.concat([...remaining.values()]);
}

/**
 * A drag changes the relative order of unpinned categories only. Keep each
 * pinned row in its original shared slot, even when dragging across the pins.
 */
export function sharedCategoryOrder<T extends { id: string }>(
	original: T[],
	dropped: T[],
	pins: ReadonlySet<string>,
): T[] {
	if (!pins.size) return dropped;
	const ids = new Set(original.map((row) => row.id));
	if (
		original.length !== dropped.length ||
		dropped.some((row) => !ids.delete(row.id))
	) {
		return original;
	}
	const movable = dropped.filter((row) => !pins.has(row.id));
	let index = 0;
	return original.map((row) => (pins.has(row.id) ? row : movable[index++]));
}
