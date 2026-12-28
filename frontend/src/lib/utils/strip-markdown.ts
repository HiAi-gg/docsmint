/**
 * Strip common markdown syntax from a string, returning plain text.
 * Intended for preview snippets — not a full markdown-to-text converter.
 */
export function stripMarkdown(markdown: string): string {
	let text = markdown;

	// Fenced code blocks → content (strip ``` fences)
	text = text.replace(/^```[\s\S]*?\n([\s\S]*?)^```/gm, "$1");

	// Inline code
	text = text.replace(/`([^`]+)`/g, "$1");

	// Images → drop entirely (alt text included); allow one level of nested parens in URLs
	text = text.replace(/!\[([^\]]*)\]\((?:[^()\s]|\([^()]*\))*\)/g, "");

	// Truncated image markdown (no closing paren)
	text = text.replace(/!\[[^\]]*\]\([^)]*$/g, "");

	// Links → link text; allow one level of nested parens in URLs (e.g. Wikipedia links)
	text = text.replace(/\[([^\]]*)\]\((?:[^()\s]|\([^()]*\))*\)/g, "$1");

	// Truncated link markdown (no closing paren)
	text = text.replace(/\[[^\]]*\]\([^)]*$/g, "");

	// Bold (both flavors); underscores only at word boundaries so snake_case stays intact
	text = text.replace(/\*\*(\S(?:[\s\S]*?\S)?)\*\*/g, "$1");
	text = text.replace(/(?<![\p{L}\p{N}_])__(\S(?:[\s\S]*?\S)?)__(?![\p{L}\p{N}_])/gu, "$1");

	// Italic (both flavors); avoid matching math like `2 * 3 * 4` or identifiers like `my_var_name`
	text = text.replace(/(?<!\*)\*(\S(?:[^*]*?\S)?)\*(?!\*)/g, "$1");
	text = text.replace(/(?<![\p{L}\p{N}_])_(\S(?:[^_]*?\S)?)_(?![\p{L}\p{N}_])/gu, "$1");

	// Strikethrough
	text = text.replace(/~~([^~]+)~~/g, "$1");

	// Headings: strip leading # + space
	text = text.replace(/^#{1,6}\s+/gm, "");

	// Blockquotes: strip one or more leading > markers (e.g. `> > nested`)
	text = text.replace(/^(?:>\s*)+/gm, "");

	// Horizontal rules
	text = text.replace(/^[-*_]{3,}\s*$/gm, "");

	// Markdown table separator rows (e.g. `| --- | :---: |`)
	text = text.replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*(?:\r?\n|$)/gm, "");

	// Markdown table rows → cell text separated by spaces
	text = text.replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_match, row: string) =>
		row
			.split("|")
			.map((cell) => cell.trim())
			.filter(Boolean)
			.join(" "),
	);

	// Unordered list markers + optional task checkboxes (`- [x] `, `- [ ] `)
	text = text.replace(/^[\s]*[-*+]\s+(?:\[[ xX]\]\s+)?/gm, "");

	// Ordered list markers at line start
	text = text.replace(/^[\s]*\d+\.\s+/gm, "");

	// Collapse multiple blank lines
	text = text.replace(/\n{3,}/g, "\n\n");

	// Collapse internal whitespace (but preserve newlines)
	text = text.replace(/[^\S\n]+/g, " ");

	return text.trim();
}
