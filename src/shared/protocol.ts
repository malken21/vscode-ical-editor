/**
 * Messages exchanged between the extension host and the calendar webview.
 *
 * Both sides import these types so that a change to the protocol is a compile
 * error on the side that was not updated. Messages are also validated at
 * runtime with the guards below, because postMessage carries untyped data.
 */

/** Strings the webview shows. The extension fills them with vscode.l10n. */
export interface WebviewStrings {
	editEvent: string;
	newEvent: string;
	untitled: string;
	endBeforeStart: string;
	recurringNote: string;
	parseError: string;
	readOnlyNote: string;
	unexpectedError: string;
}

/** Data the extension embeds in the webview HTML before any script runs. */
export interface WebviewInitialData {
	/** VS Code display language, e.g. "ja" or "zh-cn". */
	locale: string;
	strings: WebviewStrings;
}

/** Extension → webview */
export type ToWebviewMessage =
	| {
		/** The full document text and the document version it belongs to. */
		type: 'update';
		text: string;
		version: number;
	}
	| {
		/** The user confirmed deleting the event with this key. */
		type: 'deleteConfirmed';
		eventKey: string;
	};

/** Webview → extension */
export type FromWebviewMessage =
	| { type: 'ready' }
	| {
		/** Replace the document with `text`, but only if it is still at `baseVersion`. */
		type: 'edit';
		text: string;
		baseVersion: number;
	}
	| {
		/** Ask the user to confirm deleting an event. */
		type: 'deleteRequest';
		eventKey: string;
		recurring: boolean;
	};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

export function isFromWebviewMessage(value: unknown): value is FromWebviewMessage {
	if (!isRecord(value)) {
		return false;
	}
	switch (value.type) {
		case 'ready':
			return true;
		case 'edit':
			return typeof value.text === 'string' && Number.isInteger(value.baseVersion);
		case 'deleteRequest':
			return typeof value.eventKey === 'string' && typeof value.recurring === 'boolean';
		default:
			return false;
	}
}

export function isToWebviewMessage(value: unknown): value is ToWebviewMessage {
	if (!isRecord(value)) {
		return false;
	}
	switch (value.type) {
		case 'update':
			return typeof value.text === 'string' && Number.isInteger(value.version);
		case 'deleteConfirmed':
			return typeof value.eventKey === 'string';
		default:
			return false;
	}
}

/** Line endings differ between the document and ical.js output; compare without them. */
export function normalizeEol(text: string): string {
	return text.replace(/\r\n?/g, '\n');
}
