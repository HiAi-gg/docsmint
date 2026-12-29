import { expect, test } from "bun:test";
import sharp from "sharp";
import {
	attachmentResponseHeaders,
	isAttachmentImage,
} from "./attachment-media";

test("the stored type and the current bytes must agree for inline display", async () => {
	const sample = sharp({
		create: { width: 2, height: 2, channels: 3, background: "#efefef" },
	});
	for (const format of ["png", "jpeg", "webp", "gif"] as const) {
		const type = `image/${format}`;
		const data = await sample.clone().toFormat(format).toBuffer();
		expect(isAttachmentImage(type)).toBe(true);
		const headers = attachmentResponseHeaders(data, type);
		expect(headers["Content-Type"]).toBe(type);
		expect(headers["Content-Disposition"]).toBe("inline");
		expect(headers["Content-Security-Policy"]).toContain("default-src 'none'");
		expect(
			attachmentResponseHeaders(
				data,
				format === "png" ? "image/jpeg" : "image/png",
			)["Content-Disposition"],
		).toBe("attachment");
	}
});

test("non-raster and malformed media metadata never becomes a response header", () => {
	for (const type of [
		"image/svg+xml",
		"image/svg+xml; charset=utf-8",
		"text/html",
		"image/png\r\n",
		"image/",
		"image/*",
	]) {
		expect(isAttachmentImage(type)).toBe(false);
		const headers = attachmentResponseHeaders(Buffer.from("sample"), type);
		expect(headers["Content-Type"]).toBe("application/octet-stream");
		expect(headers["Content-Disposition"]).toBe("attachment");
	}
});
