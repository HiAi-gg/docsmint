const rasterTypes = new Set([
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/bmp",
]);

export function isAttachmentImage(type: string): boolean {
	return rasterTypes.has(type);
}

export const ATTACHMENT_CSP =
	"sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// A presigned object may have changed since confirmation. Decide whether to
// render the actual bytes at read time, including for pre-existing rows.
export function attachmentResponseHeaders(bytes: Uint8Array, type: string) {
	const inline = isAttachmentImage(type) && hasExpectedSignature(bytes, type);
	return {
		"Content-Type": inline ? type : "application/octet-stream",
		"Content-Disposition": inline ? "inline" : "attachment",
		"Content-Security-Policy": ATTACHMENT_CSP,
		"X-Content-Type-Options": "nosniff",
		"Cache-Control": inline
			? "private, max-age=3600, immutable"
			: "private, no-store",
	};
}

export function hasExpectedSignature(
	bytes: Uint8Array,
	contentType: string,
): boolean {
	if (contentType === "image/jpeg")
		return bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
	if (contentType === "image/png")
		return (
			bytes.byteLength >= 8 &&
			bytes
				.slice(0, 8)
				.every(
					(byte, index) =>
						byte === [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a][index],
				)
		);
	if (contentType === "image/gif") {
		if (bytes.byteLength < 6) return false;
		const signature = new TextDecoder().decode(bytes.slice(0, 6));
		return signature === "GIF87a" || signature === "GIF89a";
	}
	if (contentType === "image/bmp")
		return bytes.byteLength >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d;
	if (contentType === "image/webp")
		return (
			bytes.byteLength >= 12 &&
			Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "RIFF" &&
			Buffer.from(bytes.subarray(8, 12)).toString("latin1") === "WEBP"
		);
	return false;
}
