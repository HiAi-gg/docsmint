/**
 * Database time limit for search channels that only supplement lexical
 * matches (vector and graph).
 */
export const OPTIONAL_SEARCH_STATEMENT_TIMEOUT_MS = 1_500;

// SHOW returns a duration with an integer value in its largest exact
// unit. Preserve stricter operator settings and leave unknown forms alone.
export function shouldCapStatement(value: unknown): boolean {
	if (value === "0") return true;
	if (typeof value !== "string") return false;
	const match = /^(\d+)(ms|s|min|h|d)$/.exec(value);
	if (!match) return false;
	const n = Number(match[1]);
	if (n === 0) return true;
	if (match[2] === "ms") return n > OPTIONAL_SEARCH_STATEMENT_TIMEOUT_MS;
	if (match[2] === "s") return n * 1_000 > OPTIONAL_SEARCH_STATEMENT_TIMEOUT_MS;
	return true;
}
