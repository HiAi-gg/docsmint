import { createHash } from "node:crypto";

// A budget belongs to the credential. A busy deployment or a model-specific
// denial must not disable a healthy alternative on the same origin.
export class EmbeddingCooldown extends Error {
	constructor(
		readonly retryAfterMs: number,
		readonly suppressed: boolean,
		readonly status: number,
	) {
		super(`Embedding provider HTTP ${status}, retry in ${retryAfterMs}ms`);
	}
}
const pauses = new Map<string, { until: number; status: number }>();
export function providerGuard(url: string, key: string, model: string) {
	const credential = createHash("sha256")
		.update(new URL(url).origin)
		.update("\0")
		.update(key)
		.digest("hex");
	const slot = `${credential}:${model}`;
	const now = Date.now();
	for (const target of [credential, slot]) {
		const pause = pauses.get(target);
		if (pause && pause.until > now)
			throw new EmbeddingCooldown(pause.until - now, true, pause.status);
		if (pause) pauses.delete(target);
	}
	return (status: number, body: string, retry: string | null): never => {
		const quota =
			status === 402 ||
			(status === 403 &&
				/api key limit|quota exceeded|spending limit|insufficient credits/i.test(
					body,
				));
		if (!quota && status !== 429 && status !== 503)
			throw new Error(`OpenAI-compatible embedding failed: ${status}`);
		const delay =
			retry && /^\d+$/.test(retry)
				? Number(retry) * 1000
				: Date.parse(retry ?? "") - Date.now();
		const ms = quota
			? 600000
			: Math.max(
					1000,
					Math.min(300000, Number.isFinite(delay) ? delay : 15000),
				);
		const target = quota ? credential : slot;
		const until = Date.now() + ms;
		const previous = pauses.get(target);
		if (!previous || previous.until < until)
			pauses.set(target, { until, status });
		throw new EmbeddingCooldown(
			ms,
			Boolean(previous && previous.until > Date.now()),
			status,
		);
	};
}
