const registry = "https://registry.modelcontextprotocol.io/v0.1";
const mode = Bun.argv[2];
if (mode !== "preflight" && mode !== "publish")
	throw new Error("Specify preflight or publish");
const credential = Bun.env.DOCSMINT_MCP_GITHUB_TOKEN_FILE;
if (!credential) throw new Error("MCP publisher credential file is required");

async function post(path: string, body: unknown, bearer?: string) {
	const response = await fetch(registry + path, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
		},
		body: JSON.stringify(body),
		redirect: "error",
		signal: AbortSignal.timeout(30_000),
	});
	if (!response.ok)
		throw new Error(`MCP Registry ${path} returned HTTP ${response.status}`);
	return response.json();
}

const manifest = await Bun.file("server.json").json();
const githubToken = (await Bun.file(credential).text()).trim();
const { registry_token: registryToken } = (await post("/auth/github-at", {
	github_token: githubToken,
})) as {
	registryToken?: string;
};
if (!registryToken) throw new Error("MCP Registry did not return a session");
const claims = JSON.parse(
	Buffer.from(registryToken.split(".")[1] ?? "", "base64url").toString(),
);
// This only catches missing namespace grants early. The Registry verifies the JWT on publish.
if (
	!(claims.permissions ?? []).some(
		(permission: { resource?: string; action?: string }) =>
			permission.action === "publish" &&
			["io.github.hiai-gg/*", "io.github.hiai-gg/docsmint"].includes(
				permission.resource?.toLowerCase() ?? "",
			),
	)
) {
	throw new Error(
		"MCP Registry session does not include the HiAi-gg namespace",
	);
}
if (mode === "preflight") {
	console.log("MCP Registry namespace authorized");
} else {
	const url = `${registry}/servers/${encodeURIComponent(manifest.name)}/versions/${manifest.version}`;
	const read = () => fetch(url, { signal: AbortSignal.timeout(15_000) });
	const before = await read();
	if (before.status === 404) await post("/publish", manifest, registryToken);
	else if (!before.ok)
		throw new Error(`MCP Registry lookup returned HTTP ${before.status}`);
	const after = await read();
	if (!after.ok)
		throw new Error(`MCP Registry verification returned HTTP ${after.status}`);
	const { server } = await after.json();
	if (
		server?.name !== manifest.name ||
		server?.version !== manifest.version ||
		!server?.packages?.some(
			(entry: { identifier: string; version: string }) =>
				entry.identifier === "@hiai-gg/docsmint" &&
				entry.version === manifest.version,
		)
	) {
		throw new Error("MCP Registry readback did not match the release");
	}
	console.log(`Verified MCP Registry ${manifest.name} ${manifest.version}`);
}
