<script lang="ts">
import Badge from "@hiai-gg/hiai-ui/components/ui/badge/badge.svelte";
import Card from "@hiai-gg/hiai-ui/components/ui/card/card.svelte";
import CardContent from "@hiai-gg/hiai-ui/components/ui/card/card-content.svelte";
import CardHeader from "@hiai-gg/hiai-ui/components/ui/card/card-header.svelte";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@hiai-gg/hiai-ui/components/ui/dropdown-menu/index";
import {
	ArrowUpRight,
	Check,
	Copy,
	Files,
	FileText,
	FolderInput,
	Loader2,
	MoreVertical,
	Share2,
	Trash2,
} from "lucide-svelte";
import { getDocument, updateDocument } from "#lib/api/documents.js";
import MoveDialog from "#lib/components/MoveDialog.svelte";
import {
	getDocsmintRequestAdapter,
	getDocsmintRouteAdapter,
	navigateDocsmintRoute,
} from "#lib/hosts/route-context.js";
import * as m from "#lib/paraglide/messages.js";
import type { Document } from "#lib/types.js";
import { copyToClipboard } from "#lib/utils/clipboard.js";
import { stripMarkdown } from "#lib/utils/strip-markdown.js";
import { cn, formatRelativeTime } from "#lib/utils.js";
import { invalidateAll } from "$app/navigation";
import {
	handleCardNavigationKeydown,
	stopCardMenuKeydown,
} from "./card-keyboard";

const {
	document: doc,
	onDelete,
	onDuplicate,
	onShare,
	duplicateBusy = false,
	tags = [],
}: {
	document: Document;
	onDelete?: (id: string) => void;
	onDuplicate?: (id: string) => void | Promise<void>;
	onShare?: (id: string, title: string) => void;
	duplicateBusy?: boolean;
	/** Workspace tags used to label the tag IDs stored on the document. */
	tags?: Array<{ id: string; name: string }>;
} = $props();
const tagNames = $derived(new Map(tags.map((tag) => [tag.id, tag.name])));
const route = getDocsmintRouteAdapter();
const request = getDocsmintRequestAdapter();

function navigateToDoc() {
	navigateDocsmintRoute(route, `/docs/${doc.id}`);
}

let showMoveDialog = $state(false);

async function handleMove(parentId: string | null, categoryId: string | null) {
	await updateDocument(
		doc.id,
		{ folderId: parentId, categoryId },
		request.fetch,
	);
	await invalidateAll();
}

let contentCopied = $state(false);
let contentCopying = $state(false);
let copyTimer: ReturnType<typeof setTimeout> | null = null;

async function handleCopyContent(e: Event) {
	e.stopPropagation();
	if (typeof window === "undefined") return;
	// Copy the document's full markdown source. The list endpoint returns
	// `content` truncated to 200 chars at the SQL level, so we fetch the
	// single-document endpoint first to get the complete text. If the
	// fetch fails we fall back to the card payload (excerpt, then
	// truncated content) so the menu item still does something.
	let text = "";
	contentCopying = true;
	try {
		const full = await getDocument(doc.id, request.fetch);
		text = full.content ?? "";
	} catch (err) {
		console.error("DocumentCard: failed to fetch full document for copy", err);
		text = doc.excerpt || doc.content || "";
	} finally {
		contentCopying = false;
	}
	if (!text) return;
	const ok = await copyToClipboard(text);
	if (!ok) return;
	contentCopied = true;
	if (copyTimer) clearTimeout(copyTimer);
	copyTimer = setTimeout(() => {
		contentCopied = false;
		copyTimer = null;
	}, 2000);
}

const preview = $derived(
	stripMarkdown(doc.excerpt || doc.content || "").slice(0, 100),
);
</script>

<Card
  class="group cursor-pointer transition-shadow duration-200 hover:shadow-md"
  onclick={navigateToDoc}
	onkeydown={(event: KeyboardEvent) =>
		handleCardNavigationKeydown(event, navigateToDoc)}
  role="button"
  tabindex={0}
>
  <CardHeader class="flex-row items-start justify-between space-y-0 pb-2">
    <div class="flex items-center gap-2 text-muted-foreground">
      <FileText class="size-4 shrink-0" />
      <span class="text-xs">{m.doc_updated({ time: formatRelativeTime(doc.updatedAt) })}</span>
    </div>
    <DropdownMenu>
      <DropdownMenuTrigger
        class="inline-flex size-8 items-center justify-center rounded-md opacity-100 transition-opacity hover:bg-accent sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
        onclick={(e: MouseEvent) => e.stopPropagation()}
		onkeydown={stopCardMenuKeydown}
      >
        <MoreVertical class="size-4" />
        <span class="sr-only">{m.doc_open_menu()}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onclick={() => navigateDocsmintRoute(route, `/docs/${doc.id}`)}>
          <ArrowUpRight class="size-4" />
          {m.doc_open()}
        </DropdownMenuItem>
        <DropdownMenuItem onclick={handleCopyContent} disabled={contentCopying}>
          {#if contentCopying}
            <Loader2 class="size-4 animate-spin" />
            {m.action_copy_content()}
          {:else if contentCopied}
            <Check class="size-4" />
            {m.share_copied()}
          {:else}
            <Copy class="size-4" />
            {m.action_copy_content()}
          {/if}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={duplicateBusy} onclick={(e: Event) => { e.stopPropagation(); onDuplicate?.(doc.id); }}>
          {#if duplicateBusy}
            <Loader2 class="size-4 animate-spin" />
            {m.action_loading()}
          {:else}
            <Files class="size-4" />
            {m.doc_duplicate()}
          {/if}
        </DropdownMenuItem>
        <DropdownMenuItem onclick={(e: Event) => { e.stopPropagation(); showMoveDialog = true; }}>
          <FolderInput class="size-4" />
          {m.doc_move_to_folder()}
        </DropdownMenuItem>
        <DropdownMenuItem onclick={(e: Event) => { e.stopPropagation(); onShare?.(doc.id, doc.title); }}>
          <Share2 class="size-4" />
          {m.doc_share()}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          class="text-destructive"
          onclick={(e: Event) => { e.stopPropagation(); onDelete?.(doc.id); }}
        >
          <Trash2 class="size-4" />
          {m.action_delete()}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </CardHeader>
  <CardContent>
    <h3 class="mb-1 truncate text-sm font-medium leading-snug">{doc.title}</h3>
    {#if preview}
      <p class="mb-3 line-clamp-2 text-xs text-muted-foreground">{preview}</p>
    {/if}
    {#if doc.tags.length > 0}
      <div class="flex flex-wrap gap-1">
        {#each doc.tags.slice(0, 3) as tag (tag)}
          <Badge variant="secondary" class="text-[10px]">{tagNames.get(tag) ?? tag}</Badge>
        {/each}
        {#if doc.tags.length > 3}
          <Badge variant="outline" class="text-[10px]">+{doc.tags.length - 3}</Badge>
        {/if}
      </div>
    {/if}
  </CardContent>
</Card>

<MoveDialog
  bind:open={showMoveDialog}
  itemId={doc.id}
  itemType="document"
  initialParentId={doc.folderId}
  initialCategoryId={doc.categoryId}
  onSave={handleMove}
/>
