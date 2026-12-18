/** Helpers for building the webview HTML. Free of the vscode module so they can be unit tested. */

/** Escapes text for HTML element content and quoted attributes. */
export function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/** JSON that is safe inside a <script> element (cannot close it or open a comment). */
export function jsonForScript(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

/** Converts text to LF, or to CRLF when `crlf` is true. */
export function withLineEndings(text: string, crlf: boolean): string {
	const lf = text.replace(/\r\n?/g, '\n');
	return crlf ? lf.replace(/\n/g, '\r\n') : lf;
}
