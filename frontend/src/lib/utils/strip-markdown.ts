/**
 * Strip common markdown syntax from a string, returning plain text.
 * Intended for preview snippets — not a full markdown-to-text converter.
 */
export function stripMarkdown(markdown: string): string {
	let text = markdown.replace(/\r\n?/g, "\n");

	// Fenced code blocks → content (strip ``` fences)
	text = text.replace(/^```[\s\S]*?\n([\s\S]*?)^```/gm, "$1");

	// Inline code
	text = text.replace(/`([^`]+)`/g, "$1");

	// Images → drop entirely (alt text included); allow nested parens and optional titles
	text = text.replace(/!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "");

	// Truncated image markdown (no closing paren)
	text = text.replace(/!\[[^\]]*\]\([^)]*$/g, "");

	// Links → link text; allow nested parens and optional titles (e.g. Wikipedia links)
	text = text.replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1");

	// Truncated link markdown (no closing paren)
	text = text.replace(/\[[^\]]*\]\([^)]*$/g, "");

	// Strip rules before emphasis can turn a line of three markers into one.
	text = text.replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, "");

	// Bold (both flavors); underscores only at word boundaries so snake_case stays intact
	text = text.replace(/\*\*(\S(?:[\s\S]*?\S)?)\*\*/g, "$1");
	text = text.replace(
		/(?<![\p{L}\p{N}_])__(\S(?:[\s\S]*?\S)?)__(?![\p{L}\p{N}_])/gu,
		"$1",
	);

	// Italic (both flavors); avoid matching math like `2 * 3 * 4` or identifiers like `my_var_name`
	text = text.replace(/(?<!\*)\*(\S(?:[^*]*?\S)?)\*(?!\*)/g, "$1");
	text = text.replace(
		/(?<![\p{L}\p{N}_])_(\S(?:[^_]*?\S)?)_(?![\p{L}\p{N}_])/gu,
		"$1",
	);

	// Strikethrough
	text = text.replace(/~~([^~]+)~~/g, "$1");

	// Headings: strip leading # + space
	text = text.replace(/^#{1,6}\s+/gm, "");

	// Blockquotes: strip one or more leading > markers (e.g. `> > nested`)
	text = text.replace(/^(?:>\s*)+/gm, "");

	// Markdown tables → cell text (handles 1-column tables and outer-pipe-less tables)
	text = stripMarkdownTables(text);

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

const PIPED_TABLE_SEP = /^[ \t]*\|(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*$/;
const BARE_TABLE_SEP = /^[ \t]*:?-{3,}:?(?:[ \t]*\|[ \t]*:?-{3,}:?)+[ \t]*$/;

function isTableSeparator(line: string): boolean {
	return PIPED_TABLE_SEP.test(line) || BARE_TABLE_SEP.test(line);
}

function splitTableCells(line: string): string {
	return line
		.trim()
		.replace(/^\|/, "")
		.replace(/\|$/, "")
		.split("|")
		.map((cell) => cell.trim())
		.filter(Boolean)
		.join(" ");
}

function stripMarkdownTables(input: string): string {
	const lines = input.split("\n");
	const out: string[] = [];

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const next = lines[i + 1];
		if (next !== undefined && line.includes("|") && isTableSeparator(next)) {
			out.push(splitTableCells(line));
			i += 2;
			while (i < lines.length && lines[i].trim() !== "") {
				if (!lines[i].includes("|")) break;
				out.push(splitTableCells(lines[i]));
				i++;
			}
			i--;
			continue;
		}
		// Excerpts can start at the separator when the header is clipped.
		if (!PIPED_TABLE_SEP.test(line)) out.push(line);
	}

	return out.join("\n");
}
