import { basename, dirname, join, resolve } from "node:path";
import { DocsClient } from "../packages/sdk/src/client";

// Fills an empty installation with the synthetic documents from
// examples/demo-workspace. See the README there for usage.
const root = resolve(import.meta.dir, "../examples/demo-workspace");
const apiKey = Bun.env.HIAI_DOCS_API_KEY;
if (!apiKey) throw new Error("Set HIAI_DOCS_API_KEY to a global API key");

const docs = new DocsClient({
	baseUrl: Bun.env.HIAI_DOCS_URL ?? "http://localhost:50700",
	apiKey,
});

const workspaceFolder = "Fernway";
const versionedDocument = "Release checklist";
const tagColors = [
	"#0d9488",
	"#2563eb",
	"#d97706",
	"#7c3aed",
	"#dc2626",
	"#16a34a",
	"#db2777",
];

function parse(source: string): { tags: string[]; content: string } {
	const match = source.match(/^---\ntags: (.+)\n---\n([\s\S]*)$/);
	if (!match?.[1] || match[2] === undefined)
		throw new Error("Demo document has no tags header");
	return {
		tags: match[1].split(",").map((tag) => tag.trim()),
		content: match[2].trim(),
	};
}

if ((await docs.listFolders()).some((f) => f.name === workspaceFolder))
	throw new Error(`Folder "${workspaceFolder}" already exists, nothing changed`);

const paths = (
	await Array.fromAsync(new Bun.Glob("*/*.md").scan({ cwd: root }))
).sort();
const parent = await docs.createFolder({ name: workspaceFolder });
const folders = new Map<string, string>();
const tags = new Map(
	(await docs.listTags()).map((tag) => [tag.name, tag.id] as const),
);

for (const path of paths) {
	const { tags: names, content } = parse(await Bun.file(join(root, path)).text());
	const folderName = dirname(path);
	let folderId = folders.get(folderName);
	if (!folderId) {
		folderId = (
			await docs.createFolder({ name: folderName, parentId: parent.id })
		).id;
		folders.set(folderName, folderId);
	}

	const title = basename(path, ".md");
	const document = await docs.createDoc({ title, content, folderId });
	for (const name of names) {
		let tagId = tags.get(name);
		if (!tagId) {
			const color = tagColors[tags.size % tagColors.length];
			tagId = (await docs.createTag({ name, color })).id;
			tags.set(name, tagId);
		}
		await docs.addTagToDoc(document.id, tagId);
	}

	if (title === versionedDocument) {
		const second = content.replace(
			"- [ ] Database migrations tested on a copy of production",
			"- [ ] Database migrations tested on a copy of production\n- [ ] Rollback runbook opened and read by the release owner",
		);
		const third = second.replace(
			"Release to 10% of users and wait 24 hours before continuing.",
			"1. Release to 5% of users and wait 24 hours.\n2. Continue to 25% if the crash rate stays below 0.5%.\n3. Release to everyone after a second quiet day.",
		);
		await docs.updateDoc(document.id, { content: second });
		await docs.updateDoc(document.id, { content: third });
	}
	console.log(`Created ${folderName} / ${title}`);
}

console.log(`Created ${paths.length} documents. Indexing continues in the background.`);
