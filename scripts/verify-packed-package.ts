import { randomUUID } from 'node:crypto';
import { cp, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const manifest = JSON.parse(await readFile(join(root, 'package.public.json'), 'utf8')) as {
  name: string;
  version: string;
  files: string[];
  exports: Record<string, unknown>;
};
const runRoot = join(root, 'build', `packed-package-${Date.now()}`);
const stage = join(runRoot, 'stage');
const tarballs = join(runRoot, 'tarballs');
const extracted = join(runRoot, 'extract');
const temporaryDirectory = join(runRoot, 'tmp');
await mkdir(stage, { recursive: true });
await mkdir(tarballs, { recursive: true });
await mkdir(extracted, { recursive: true });
await mkdir(temporaryDirectory, { recursive: true });

async function copyEntry(entry: string): Promise<void> {
  const source = entry === 'dist' ? join(root, 'packages/sdk/dist') : join(root, entry);
  const destination = join(stage, entry);
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true });
}

await writeFile(join(stage, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
for (const entry of manifest.files) await copyEntry(entry);

async function run(
  command: string[],
  cwd: string,
  expectSuccess = true
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const process = Bun.spawn(command, {
    cwd,
    env: { ...Bun.env, TMPDIR: temporaryDirectory },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);
  if (expectSuccess && exitCode !== 0) {
    throw new Error(`Command failed (${command.join(' ')}):\n${stdout}\n${stderr}`);
  }
  return { stdout, stderr, exitCode };
}

// Validate with the actual publisher before Bun packaging/consumer checks.
// npm rejects conflicting direct/peer override specs even when Bun accepts them.
// npm also checks version availability during a dry run. Use a throwaway
// prerelease identity for that check, then restore the exact release manifest
// before packing. No package is published and all other metadata stays intact.
const stageManifest = join(stage, 'package.json');
await writeFile(stageManifest, `${JSON.stringify({
  ...manifest,
  version: `${manifest.version}-packcheck.r${randomUUID().replaceAll('-', '')}`,
}, null, 2)}\n`);
try {
  await run(['npm', 'publish', '--dry-run', '--ignore-scripts', '--access', 'public', '--tag', 'packcheck', '--json'], stage);
} finally {
  await writeFile(stageManifest, `${JSON.stringify(manifest, null, 2)}\n`);
}

const packed = await run(
  ['bun', 'pm', 'pack', '--ignore-scripts', '--destination', tarballs, '--quiet'],
  stage
);
const tarballName = packed.stdout.trim().split('\n').at(-1);
if (!tarballName) throw new Error('bun pm pack did not report a tarball filename');
const tarball = isAbsolute(tarballName) ? tarballName : join(tarballs, tarballName);
const listing = (await run(['tar', '-tzf', tarball], root)).stdout.split('\n').filter(Boolean);
await run(['tar', '-xzf', tarball, '-C', extracted], root);
const packageRoot = join(extracted, 'package');
const packedManifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8')) as { name: string; version: string };
if (packedManifest.name !== manifest.name || packedManifest.version !== manifest.version) {
  throw new Error('Packed package identity differs from the exact public release manifest');
}

const frontendSubpaths = [
  'app-shell',
  'dashboard',
  'search',
  'shared-document',
  'extension',
  'api/categories',
  'api/documents',
  'api/folders',
  'api/tags',
  'api/settings',
  'api/attachments',
  'api/share',
  'collaboration',
  'components/create-snapshot-dialog',
  'components/delete-dialog',
  'components/category-dialog',
  'components/folder-node',
  'document-drop-coordinator',
  'offline/identity',
  'doc-tabs',
  'types',
  'keyboard',
  'folder-refresh',
  'utils',
  'utils/clipboard',
  'utils/dndzone',
  'components/editor/document-editor',
  'components/folder-tree-selector',
  'components/save-as-dialog',
  'components/share-dialog',
  'components/tag-create-dialog',
  'components/version-history',
  'components/editor/document-title',
  'components/editor/markdown-toggle',
  'components/editor/extensions',
  'components/editor/markdown',
  'components/editor/docx-serializer',
  'components/sidebar',
  'components/settings',
  'theme',
  'i18n',
] as const;

// Component facades are compiled twice. The node condition must select the
// SSR compiler output; using the browser artifact during SvelteKit SSR causes
// `document is not defined` before the extension provider can establish
// request-scoped context.
const ssrComponentSubpaths = [
  'app-shell',
  'dashboard',
  'search',
  'shared-document',
  'extension',
  'components/create-snapshot-dialog',
  'components/delete-dialog',
  'components/category-dialog',
  'components/folder-node',
  'components/editor/document-editor',
  'components/folder-tree-selector',
  'components/save-as-dialog',
  'components/share-dialog',
  'components/tag-create-dialog',
  'components/version-history',
  'components/editor/document-title',
  'components/editor/markdown-toggle',
  'components/editor/extensions',
  'components/editor/markdown',
  'components/editor/docx-serializer',
  'components/sidebar',
  'components/settings',
] as const;

const requiredTarEntries = [
  'package/server.json',
  'package/packages/cli/src/index.ts',
  'package/skills/docsmint/SKILL.md',
  'package/skills/docsmint-self-host/SKILL.md',
  'package/skills/docsmint-agent-memory/SKILL.md',
  'package/skills/docsmint-doc-upkeep/SKILL.md',
  'package/dist/index.js',
  'package/dist/index.d.ts',
  'package/dist/mcp-server.js',
  'package/dist/mcp-server.d.ts',
  'package/dist/mcp-cli.js',
  'package/dist/lifecycle.js',
  'package/dist/lifecycle.d.ts',
  'package/dist/lifecycle-persistent.js',
  'package/dist/lifecycle-persistent.d.ts',
  'package/dist/server-only-browser-entry.js',
  'package/dist/workspace.js',
  'package/dist/workspace.d.ts',
  'package/dist/backend-launcher.js',
  'package/dist/backend-launcher.d.ts',
  'package/dist/backend/index.js',
  'package/dist/storage-quota.js',
  'package/dist/storage-quota.d.ts',
  'package/dist/backend-account-runtime-cleanup.js',
  'package/dist/backend-account-runtime-cleanup.d.ts',
  'package/dist/backend-api-key-facade.js',
  'package/dist/frontend/frontend.css',
  ...frontendSubpaths.flatMap((path) => [
    `package/dist/frontend/${path}.js`,
    `package/dist/frontend/${path}.d.ts`,
  ]),
  ...ssrComponentSubpaths.map((path) => `package/dist/frontend-ssr/${path}.js`),
];
for (const entry of requiredTarEntries) {
  if (!listing.includes(entry)) throw new Error(`Packed artifact is missing ${entry}`);
}
const packagedFrontendStyles = await readFile(
  join(packageRoot, 'dist', 'frontend', 'frontend.css'),
  'utf8'
);
const packagedBackend = await readFile(join(packageRoot, 'dist', 'backend', 'index.js'), 'utf8');
if (
  !packagedBackend.includes('import pino from "pino";') ||
  packagedBackend.includes('thread-stream@')
) {
  throw new Error(
    'Packed backend must keep Pino external and must not embed thread-stream build paths'
  );
}
for (const layer of ['--layer-chrome', '--layer-panel', '--layer-popover', '--layer-modal']) {
  if (!packagedFrontendStyles.includes(layer)) {
    throw new Error(`Packed frontend stylesheet is missing DocsMint layer contract: ${layer}`);
  }
}
for (const [subpath, conditionMap] of Object.entries(manifest.exports)) {
  if (typeof conditionMap !== 'object' || conditionMap === null) continue;
  for (const target of Object.values(conditionMap as Record<string, unknown>)) {
    if (typeof target !== 'string' || !target.startsWith('./')) continue;
    if (!listing.includes(`package/${target.slice(2)}`)) {
      throw new Error(`Export target is missing for ${subpath}: ${target}`);
    }
  }
}
for (const subpath of ssrComponentSubpaths) {
  const exportPath = `./frontend/${subpath}`;
  const conditions = manifest.exports[exportPath] as Record<string, unknown> | undefined;
  if (
    conditions?.node !== `./dist/frontend-ssr/${subpath}.js` ||
    conditions.import !== `./dist/frontend/${subpath}.js`
  ) {
    throw new Error(
      `Component facade ${exportPath} must publish matching node and browser artifacts`
    );
  }
}
if (listing.some((entry) => entry.includes('frontend/src/') || entry.includes('node_modules/'))) {
  throw new Error('Packed artifact contains private frontend source or node_modules');
}

async function walk(directory: string): Promise<string[]> {
  const output: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...(await walk(path)));
    else output.push(path);
  }
  return output;
}

const packedRuntimeSources: Array<{ file: string; source: string }> = [];
for (const file of await walk(join(packageRoot, 'dist'))) {
  if (!file.endsWith('.js') && !file.endsWith('.d.ts')) continue;
  const source = await readFile(file, 'utf8');
  if (file.endsWith('.js')) packedRuntimeSources.push({ file, source });
  const importSpecifiers = [...source.matchAll(/(?:from\s*|import\s*\()(["'])(.*?)\1/g)].map(
    (match) => match[2] ?? ''
  );
  for (const specifier of importSpecifiers) {
    if (
      specifier === '#lib' || specifier.startsWith('#lib/') ||
      specifier === '$lib' ||
      specifier.startsWith('$lib/') ||
      specifier === '@hiai-docs/sdk' ||
      specifier.includes('frontend/src/') ||
      specifier.includes('packages/sdk/frontend-entries') ||
      specifier.includes('src/lib/paraglide')
    ) {
      throw new Error(`Private runtime import ${specifier} in ${relative(packageRoot, file)}`);
    }
  }
}
if (listing.some((entry) => entry.includes('packages/mcp-server/src/'))) {
  throw new Error('Packed MCP export contains raw private TypeScript source');
}

const packagedFrontendFiles = packedRuntimeSources.filter(({ file }) =>
  file.startsWith(join(packageRoot, 'dist', 'frontend'))
);
const packageLocalSvelteRuntimeChunks = packagedFrontendFiles
  .filter(
    ({ file, source }) => /\/client-[^/]+\.js$/.test(file) && source.includes('svelte/internal/')
  )
  .map(({ file }) => file);
if (packageLocalSvelteRuntimeChunks.length > 0) {
  throw new Error('Packed frontend facade bundles a package-local client runtime chunk');
}
if (!packagedFrontendFiles.some(({ source }) => source.includes('from "svelte/internal/client"'))) {
  throw new Error('Packed frontend facades do not retain the consumer Svelte runtime import');
}

await writeFile(
  join(packageRoot, 'server-import-smoke.ts'),
  `import { DocsClient, createDocsmintWorkspaceAssertion, verifyDocsmintWorkspaceAssertion } from "${manifest.name}";
import { encodeUserDataExportNdjson } from "${manifest.name}/lifecycle";
import { createPersistentLifecycleRuntime } from "${manifest.name}/lifecycle/persistent";
import { capabilityCatalog, createDocsmintMcpServer, registerDocsmintMcpCapabilities } from "${manifest.name}/mcp";
import { createPersistentLifecycleRuntime as createDurableLifecycleRuntime } from "${manifest.name}/lifecycle/runtime";
import { createDocsmintWorkspaceAssertion as createWorkspaceAssertion, verifyDocsmintWorkspaceAssertion as verifyWorkspaceAssertion } from "${manifest.name}/workspace";
import { launchDocsmintBackend, launchDocsMintApi, resolveDocsmintBackendEntrypoint } from "${manifest.name}/backend/launcher";
import { createStorageQuotaService, StorageQuotaExceededError, requireAttachmentStorageQuotaAdmission } from "${manifest.name}/storage-quota";
import { createAccountRuntimeCleanup } from "${manifest.name}/backend/account-runtime-cleanup";
import { issueApiKey, verifyApiKey } from "${manifest.name}/backend/lib/api-key-facade";
const docsClient = new DocsClient({ baseUrl: "https://docs.example.test" });
if (!DocsClient || !createDocsmintWorkspaceAssertion || !verifyDocsmintWorkspaceAssertion || !createWorkspaceAssertion || !verifyWorkspaceAssertion || !docsClient.getDocumentIndexStatus || !docsClient.refreshDocumentIndex || !encodeUserDataExportNdjson || !createPersistentLifecycleRuntime || !createDurableLifecycleRuntime || !launchDocsmintBackend || !launchDocsMintApi || !resolveDocsmintBackendEntrypoint || !createStorageQuotaService || !StorageQuotaExceededError || !requireAttachmentStorageQuotaAdmission || !createAccountRuntimeCleanup || !issueApiKey || !verifyApiKey || !createDocsmintMcpServer || !registerDocsmintMcpCapabilities || !capabilityCatalog.tools.length) throw new Error("missing server export");
console.log("server imports: pass");
`
);
await run(['bun', 'server-import-smoke.ts'], packageRoot);

const mcpClientLink = join(packageRoot, 'node_modules', '@modelcontextprotocol', 'client');
await mkdir(dirname(mcpClientLink), { recursive: true });
await symlink(
  join(root, 'packages/mcp-server/node_modules/@modelcontextprotocol/client'),
  mcpClientLink,
  'dir'
);
await writeFile(
  join(packageRoot, 'mcp-public-error-smoke.ts'),
  `import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { DocsApiError, DocsClient } from "${manifest.name}";
import { capabilityCatalog, createDocsmintMcpServer } from "${manifest.name}/mcp";
const docsClient = new DocsClient({
  baseUrl: "https://docs.example.test",
  retries: 1,
  fetch: (async () => Response.json(
    { error: "Forbidden category", code: "workspace_forbidden" },
    { status: 403 }
  )) as unknown as typeof fetch,
});
const publicIdentity = new DocsApiError(403, { error: "probe" }, "probe");
if (!(publicIdentity instanceof DocsApiError)) throw new Error("public DocsApiError identity failed");
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
const server = createDocsmintMcpServer({ docsClient });
const client = new Client({ name: "packed-error-contract", version: "1.0.0" });
await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
try {
  const listed = await client.listTools();
  if (JSON.stringify(listed.tools.map((tool) => tool.name)) !== JSON.stringify(capabilityCatalog.tools)) {
    throw new Error("packed MCP runtime does not match the exported canonical capability catalog");
  }
  const result = await client.callTool({ name: "list_workspace_structure", arguments: { kind: "categories" } });
  const body = JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? "");
  const expected = {
    type: "DocsApiError",
    status: 403,
    code: "workspace_forbidden",
    message: "Forbidden category",
    body: { error: "Forbidden category", code: "workspace_forbidden" },
  };
  if (!result.isError || JSON.stringify(body) !== JSON.stringify(expected)) {
    throw new Error(\`packed MCP error contract mismatch: \${JSON.stringify(body)}\`);
  }
} finally {
  await client.close();
  await server.close();
}
console.log("packed MCP public error identity: pass");
`
);
await run(['bun', 'mcp-public-error-smoke.ts'], packageRoot);

await writeFile(
  join(packageRoot, 'kit.config.js'),
  `import adapter from "@sveltejs/adapter-node";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
export default { preprocess: vitePreprocess(), adapter: adapter(), alias: { "$lib": "src/lib" } };
`
);
for (const dependency of [
  '@sveltejs/kit',
  '@sveltejs/adapter-node',
  '@sveltejs/vite-plugin-svelte',
  'svelte',
  'vite',
  'yjs',
  'y-websocket',
  'svelte-dnd-action',
  'clsx',
  'tailwind-merge',
  'tailwind-variants',
  'lucide-svelte',
  'bits-ui',
  'zod',
  'nanostores',
  'dexie',
  '@hiai-gg/hiai-ui',
  '@better-auth/core',
  '@tiptap/core',
  '@tiptap/extension-code-block',
  '@tiptap/extension-code-block-lowlight',
  '@tiptap/extension-collaboration',
  '@tiptap/extension-collaboration-caret',
  '@tiptap/extension-highlight',
  '@tiptap/extension-image',
  '@tiptap/extension-link',
  '@tiptap/extension-list',
  '@tiptap/extension-table',
  '@tiptap/extension-text-align',
  '@tiptap/extension-underline',
  '@tiptap/markdown',
  '@tiptap/html',
  '@tiptap/pm',
  '@tiptap/starter-kit',
  'highlight.js',
  'lowlight',
  'svelte-tiptap',
  'y-prosemirror',
]) {
  const link = join(packageRoot, 'node_modules', dependency);
  await mkdir(dirname(link), { recursive: true });
  await symlink(join(root, 'frontend/node_modules', dependency), link, 'dir');
}
// Keep the fixture aligned with the complete frontend dependency surface. A
// facade can legally retain a peer import that is not exercised by the small
// smoke page above; the consumer must still be able to resolve it from its
// own installed framework graph.
const frontendPackage = JSON.parse(await readFile(join(root, 'frontend/package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
for (const dependency of new Set([
  ...Object.keys(frontendPackage.dependencies ?? {}),
  ...Object.keys(frontendPackage.devDependencies ?? {}),
])) {
  const link = join(packageRoot, 'node_modules', dependency);
  try {
    await mkdir(dirname(link), { recursive: true });
    await symlink(join(root, 'frontend/node_modules', dependency), link, 'dir');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}
await writeFile(
  join(packageRoot, 'declaration-smoke.ts'),
  `import { DocsApiError, DocsClient, type DocsCategory, type DocsCategoryApiMode, type DocsCategoryListItem, type DocsRequestContext } from "${manifest.name}";
import { createDocsmintMcpServer, registerDocsmintMcpCapabilities, type CreateDocsmintMcpServerOptions, type HiaiDocsClient } from "${manifest.name}/mcp";
import type { PurgeUserDataContext, UserDataExportRecord } from "${manifest.name}/lifecycle";
import type { LifecycleRuntimeAdapters } from "${manifest.name}/lifecycle/persistent";
import type { LifecycleRuntimeAdapters as DurableLifecycleRuntimeAdapters, LifecycleScopedDatabaseExecutor as DurableLifecycleDatabaseExecutor } from "${manifest.name}/lifecycle/runtime";
import type { WorkspaceRole, WorkspaceResourcePermission, WorkspaceResourceScope, WorkspaceAssertionPayload, DocsmintWorkspaceContext, WorkspaceAssertionOptions } from "${manifest.name}";
import type { WorkspaceRole as WorkspaceRoleFromWorkspace, WorkspaceResourcePermission as WorkspaceResourcePermissionFromWorkspace, WorkspaceResourceScope as WorkspaceResourceScopeFromWorkspace, WorkspaceAssertionPayload as WorkspaceAssertionPayloadFromWorkspace, DocsmintWorkspaceContext as DocsmintWorkspaceContextFromWorkspace, WorkspaceAssertionOptions as WorkspaceAssertionOptionsFromWorkspace } from "${manifest.name}/workspace";
import { launchDocsmintBackend, launchDocsMintApi, type DocsmintBackendHandle, type DocsMintRuntimeOptions } from "${manifest.name}/backend/launcher";
import { createStorageQuotaService, StorageQuotaExceededError, type AttachmentStorageQuotaAdmission, type AttachmentStorageQuotaContext, type AttachmentStorageQuotaFinalization, type StorageQuotaAdapter, type StorageQuotaReservation } from "${manifest.name}/storage-quota";
import { createAccountRuntimeCleanup, type AccountRuntimeCleanup } from "${manifest.name}/backend/account-runtime-cleanup";
import { DocsmintDashboardHost } from "${manifest.name}/frontend/dashboard";
import { DocsmintSearchHost } from "${manifest.name}/frontend/search";
import { DocsmintSharedDocumentHost } from "${manifest.name}/frontend/shared-document";
import { DocsmintExtensionProvider, type DashboardWidgetProps, type DocTabPanelProps, type FrontendExtensions, type SharedDocumentExtensionContext } from "${manifest.name}/frontend/extension";
import { listCategories, type CategoryDto, type CreateCategoryInput } from "${manifest.name}/frontend/api/categories";
import { listDocuments, type DocumentDto, type UpdateDocumentInput } from "${manifest.name}/frontend/api/documents";
import { listFolders, type FolderDto, type CreateFolderData } from "${manifest.name}/frontend/api/folders";
import { listTags, type TagDto, type CreateTagInput } from "${manifest.name}/frontend/api/tags";
import { getProfile, type EmbeddingConfigDto, type ProfileDto } from "${manifest.name}/frontend/api/settings";
import { uploadAttachment, type Attachment } from "${manifest.name}/frontend/api/attachments";
import { createShareLink, type CreateShareLinkInput, type ShareLink } from "${manifest.name}/frontend/api/share";
import { startCollaboration, type CollaborationSession } from "${manifest.name}/frontend/collaboration";
import { CreateSnapshotDialog } from "${manifest.name}/frontend/components/create-snapshot-dialog";
import { DeleteDialog } from "${manifest.name}/frontend/components/delete-dialog";
import { CategoryDialog } from "${manifest.name}/frontend/components/category-dialog";
import { FolderNode, type FolderNodeItem } from "${manifest.name}/frontend/components/folder-node";
import { createDocumentDropCoordinator, type SidebarDocumentPlacement } from "${manifest.name}/frontend/document-drop-coordinator";
import { resolveOfflineIdentity, type OfflineIdentity } from "${manifest.name}/frontend/offline/identity";
import { createDocTabRegistry, type DocTabDefinition as PublicDocTabDefinition } from "${manifest.name}/frontend/doc-tabs";
import { type Document as FrontendDocument, type Folder as FrontendFolder, type Tag as FrontendTag } from "${manifest.name}/frontend/types";
import { registerShortcut, type Shortcut } from "${manifest.name}/frontend/keyboard";
import { refreshFolders } from "${manifest.name}/frontend/folder-refresh";
import { cn, formatRelativeTime } from "${manifest.name}/frontend/utils";
import { copyToClipboard } from "${manifest.name}/frontend/utils/clipboard";
import { dndzone, type Item } from "${manifest.name}/frontend/utils/dndzone";
import { Sidebar } from "${manifest.name}/frontend/components/sidebar";
import { SettingsDialog } from "${manifest.name}/frontend/components/settings";
import { theme, setTheme, toggleTheme, type ThemeMode } from "${manifest.name}/frontend/theme";
import { messages, getMessage, setLocale, supportedLocales, type Locale } from "${manifest.name}/frontend/i18n";
const mcpOptions: CreateDocsmintMcpServerOptions = { docsClient: new DocsClient({ baseUrl: "https://docs.example.test" }) };
const mcpServer = createDocsmintMcpServer(mcpOptions);
declare const capabilityClient: HiaiDocsClient;
registerDocsmintMcpCapabilities(mcpServer, capabilityClient);
const publicError = new DocsApiError(403, { error: "forbidden" }, "Forbidden");
async function assertCategoryResponseTypes(client: DocsClient) {
  const categories = await client.listCategories();
  const category: DocsCategoryListItem | undefined = categories[0];
  if (category) {
    // @ts-expect-error list results may omit API access metadata for API-key principals
    category.apiMode;
  }
  const created: DocsCategory = await client.createCategory({ name: "typecheck" });
  const mode: DocsCategoryApiMode = created.apiMode;
  void mode;
}
void assertCategoryResponseTypes;
void [DocsClient, DocsApiError, publicError, mcpServer, launchDocsmintBackend, launchDocsMintApi, createStorageQuotaService, StorageQuotaExceededError, createAccountRuntimeCleanup, DocsmintDashboardHost, DocsmintSearchHost, DocsmintSharedDocumentHost, DocsmintExtensionProvider, listCategories, listDocuments, listFolders, listTags, getProfile, uploadAttachment, createShareLink, startCollaboration, CreateSnapshotDialog, DeleteDialog, CategoryDialog, FolderNode, createDocumentDropCoordinator, resolveOfflineIdentity, createDocTabRegistry, registerShortcut, refreshFolders, cn, formatRelativeTime, copyToClipboard, dndzone, Sidebar, SettingsDialog, theme, setTheme, toggleTheme, messages, getMessage, setLocale, supportedLocales];
type PublicTypes = DocsRequestContext | PurgeUserDataContext | UserDataExportRecord | LifecycleRuntimeAdapters | WorkspaceRole | WorkspaceResourcePermission | WorkspaceResourceScope | WorkspaceAssertionPayload | DocsmintWorkspaceContext | WorkspaceAssertionOptions | WorkspaceRoleFromWorkspace | WorkspaceResourcePermissionFromWorkspace | WorkspaceResourceScopeFromWorkspace | WorkspaceAssertionPayloadFromWorkspace | DocsmintWorkspaceContextFromWorkspace | WorkspaceAssertionOptionsFromWorkspace | DocsmintBackendHandle | DocsMintRuntimeOptions | StorageQuotaAdapter | StorageQuotaReservation | AttachmentStorageQuotaAdmission | AttachmentStorageQuotaContext | AttachmentStorageQuotaFinalization | AccountRuntimeCleanup | ThemeMode | Locale | CategoryDto | CreateCategoryInput | DocumentDto | UpdateDocumentInput | FolderDto | CreateFolderData | TagDto | CreateTagInput | ProfileDto | EmbeddingConfigDto | Attachment | CreateShareLinkInput | ShareLink | CollaborationSession | FolderNodeItem | SidebarDocumentPlacement | OfflineIdentity | PublicDocTabDefinition | FrontendDocument | FrontendFolder | FrontendTag | Shortcut | Item | DashboardWidgetProps | DocTabPanelProps | SharedDocumentExtensionContext | FrontendExtensions | CreateDocsmintMcpServerOptions | HiaiDocsClient;
declare const publicTypes: PublicTypes;
void publicTypes;
`
);
await run(
  [
    'bun',
    join(root, 'frontend/node_modules/typescript/bin/tsc'),
    '--ignoreConfig',
    '--noEmit',
    '--skipLibCheck',
    '--target',
    'ESNext',
    '--module',
    'ESNext',
    '--moduleResolution',
    'Bundler',
    'declaration-smoke.ts',
  ],
  packageRoot
);
await writeFile(
  join(packageRoot, 'vite.config.ts'),
  `import kitConfig from "./kit.config.js";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";
export default defineConfig({ plugins: [sveltekit(kitConfig)] });
`
);
await mkdir(join(packageRoot, 'src/routes'), { recursive: true });
await mkdir(join(packageRoot, 'src/lib'), { recursive: true });
await writeFile(
  join(packageRoot, 'src/app.html'),
  `<!doctype html><html lang="en"><head><meta charset="utf-8" />%sveltekit.head%</head><body><div style="display: contents">%sveltekit.body%</div></body></html>`
);
await writeFile(
  join(packageRoot, 'src/lib/FixtureWidget.svelte'),
  `<script lang="ts">let { userId }: { userId?: string } = $props();</script><p data-fixture-widget>{userId ?? "anonymous"}</p>`
);
await writeFile(
  join(packageRoot, 'src/routes/+page.svelte'),
  `<script lang="ts">
import { DocsmintDashboardHost } from "${manifest.name}/frontend/dashboard";
import { DocsmintSearchHost } from "${manifest.name}/frontend/search";
import { DocsmintSharedDocumentHost } from "${manifest.name}/frontend/shared-document";
import { DocsmintExtensionProvider } from "${manifest.name}/frontend/extension";
import * as categories from "${manifest.name}/frontend/api/categories";
import * as documents from "${manifest.name}/frontend/api/documents";
import * as folders from "${manifest.name}/frontend/api/folders";
import * as tags from "${manifest.name}/frontend/api/tags";
import * as settings from "${manifest.name}/frontend/api/settings";
import * as attachments from "${manifest.name}/frontend/api/attachments";
import * as share from "${manifest.name}/frontend/api/share";
import * as collaboration from "${manifest.name}/frontend/collaboration";
import { CreateSnapshotDialog } from "${manifest.name}/frontend/components/create-snapshot-dialog";
import { DeleteDialog } from "${manifest.name}/frontend/components/delete-dialog";
import { CategoryDialog } from "${manifest.name}/frontend/components/category-dialog";
import { FolderNode } from "${manifest.name}/frontend/components/folder-node";
import { DocsmintDocumentEditorHost } from "${manifest.name}/frontend/components/editor/document-editor";
import * as documentDrop from "${manifest.name}/frontend/document-drop-coordinator";
import * as offlineIdentity from "${manifest.name}/frontend/offline/identity";
import * as docTabs from "${manifest.name}/frontend/doc-tabs";
import * as types from "${manifest.name}/frontend/types";
import * as keyboard from "${manifest.name}/frontend/keyboard";
import * as folderRefresh from "${manifest.name}/frontend/folder-refresh";
import * as utils from "${manifest.name}/frontend/utils";
import * as clipboard from "${manifest.name}/frontend/utils/clipboard";
import * as dnd from "${manifest.name}/frontend/utils/dndzone";
import { Sidebar } from "${manifest.name}/frontend/components/sidebar";
import { SettingsDialog } from "${manifest.name}/frontend/components/settings";
import { theme, setTheme, toggleTheme } from "${manifest.name}/frontend/theme";
import { messages, getMessage, setLocale, supportedLocales } from "${manifest.name}/frontend/i18n";
import FixtureWidget from "$lib/FixtureWidget.svelte";
const exportsExist = Boolean(DocsmintDashboardHost && DocsmintSearchHost && DocsmintSharedDocumentHost && DocsmintExtensionProvider && Sidebar && SettingsDialog && theme && setTheme && toggleTheme && messages && getMessage && setLocale && supportedLocales && categories && documents && folders && tags && settings && attachments && share && collaboration && CreateSnapshotDialog && DeleteDialog && CategoryDialog && FolderNode && documentDrop && offlineIdentity && docTabs && types && keyboard && folderRefresh && utils && clipboard && dnd);
const extensions = { dashboardWidgets: [{ id: "fixture-widget", component: FixtureWidget }] };
const dashboardData = { categories: [], tags: [], activeFolder: null, breadcrumb: [], rootFolders: [], recentDocs: [] };
</script>
<p data-exports={exportsExist}>packed frontend fixture</p>
<DocsmintExtensionProvider {extensions}>
  <DocsmintDashboardHost data={dashboardData} extensionContext={{ pathname: "/fixture" }} />
  <Sidebar />
  <SettingsDialog open={false} />
  <CreateSnapshotDialog open={false} documentId="fixture-document" />
  <DeleteDialog open={false} targetName="fixture" title="Delete" description="fixture" successTitle="Deleted" successDescription="fixture" />
  <DocsmintDocumentEditorHost content="" documentId="fixture-document" />
</DocsmintExtensionProvider>
`
);
// Building a SvelteKit route proves that the consumer can compile the facade
// through its SSR pipeline. The fixture deliberately remains request-bound:
// several editor components read the current URL and therefore cannot be
// prerendered without inventing a product route context.
await writeFile(join(packageRoot, 'src/routes/+page.ts'), 'export const prerender = false;\n');
await writeFile(
  join(packageRoot, 'src/hooks.server.ts'),
  `export function handleError({ error }: { error: unknown }) {
  console.error("packed-frontend-ssr-error", error instanceof Error ? error.stack ?? error.message : String(error));
}
`
);
const viteBinary = join(root, 'frontend/node_modules/vite/bin/vite.js');
await run(['bun', viteBinary, 'build', '--configLoader', 'runner'], packageRoot);

const browserConsumer = join(runRoot, 'browser-consumer');
const packageLink = join(browserConsumer, 'node_modules', '@hiai-gg', 'docsmint');
await mkdir(dirname(packageLink), { recursive: true });
await symlink(packageRoot, packageLink, 'dir');
const serverOnlyBrowserChecks = [
  {
    id: 'workspace',
    subpath: 'workspace',
    symbol: 'verifyDocsmintWorkspaceAssertion',
  },
  {
    id: 'lifecycle-persistent',
    subpath: 'lifecycle/persistent',
    symbol: 'createPersistentLifecycleRuntime',
  },
  {
    id: 'lifecycle-runtime',
    subpath: 'lifecycle/runtime',
    symbol: 'createPersistentLifecycleRuntime',
  },
  {
    id: 'backend-launcher',
    subpath: 'backend/launcher',
    symbol: 'launchDocsmintBackend',
  },
  {
    id: 'storage-quota',
    subpath: 'storage-quota',
    symbol: 'createStorageQuotaService',
  },
  {
    id: 'account-runtime-cleanup',
    subpath: 'backend/account-runtime-cleanup',
    symbol: 'createAccountRuntimeCleanup',
  },
] as const;
for (const check of serverOnlyBrowserChecks) {
  const entry = `${check.id}-browser-entry.ts`;
  const config = `${check.id}-browser.vite.config.ts`;
  await writeFile(
    join(browserConsumer, entry),
    `import { ${check.symbol} } from "${manifest.name}/${check.subpath}";
console.log(${check.symbol});
`
  );
  await writeFile(
    join(browserConsumer, config),
    `export default { resolve: { conditions: ["browser"] }, build: { lib: { entry: "${entry}", formats: ["es"] } } };
`
  );
  const browserBuild = await run(
    ['bun', viteBinary, 'build', '--config', config, '--configLoader', 'runner'],
    browserConsumer,
    false
  );
  if (browserBuild.exitCode === 0) {
    throw new Error(`Server-only ${check.subpath} export unexpectedly entered a browser bundle`);
  }
}

const sha256 = new Bun.CryptoHasher('sha256')
  .update(await Bun.file(tarball).arrayBuffer())
  .digest('hex');
await writeFile(
  join(runRoot, 'package-report.json'),
  `${JSON.stringify(
    {
      package: `${manifest.name}@${manifest.version}`,
      tarball,
      sha256,
      entries: listing,
      checks: {
        npmPublishDryRun: 'passed',
        serverImports: 'passed',
        mcpPublicErrorIdentity: 'passed',
        declarations: 'passed',
        frontendSsrAndBrowserBuild: 'passed',
        frontendProviderConsumerBuild: 'passed',
        serverOnlyBrowserRejection: 'passed',
        privateRuntimeImports: 'passed',
      },
    },
    null,
    2
  )}\n`
);
console.log(`packed package fixture: pass (${tarball}, sha256=${sha256})`);
