import { normalizeEol } from '../shared/protocol';

/**
 * Keeps the webview's copy of the document in step with the real document.
 *
 * - Every edit names the document version it was made from, so the extension
 *   can refuse an edit made on text that has since changed (no lost updates).
 * - Only one edit is in flight at a time. Edits made meanwhile are merged into
 *   one follow-up edit, which is sent once the first one has landed.
 * - The update that echoes an edit back does not reload the calendar.
 */
export class DocumentSync {
	private version: number | null = null;
	private documentText: string | null = null;
	private inFlightText: string | null = null;
	private pendingText: string | null = null;

	constructor(private readonly sendEdit: (text: string, baseVersion: number) => void) { }

	/** True once the first document update has arrived. */
	get ready(): boolean {
		return this.version !== null;
	}

	/**
	 * Handles a document update. Returns true when the webview must rebuild its
	 * model from `text`, i.e. when the text is not what the webview itself wrote.
	 */
	receive(text: string, version: number): boolean {
		const normalized = normalizeEol(text);
		if (this.inFlightText !== null && normalized === this.inFlightText) {
			// Our edit landed.
			this.version = version;
			this.documentText = normalized;
			this.inFlightText = null;
			const pending = this.pendingText;
			this.pendingText = null;
			if (pending !== null) {
				this.submit(pending);
			}
			return false;
		}
		if (this.inFlightText === null && this.pendingText === null && normalized === this.documentText) {
			// Same text again (e.g. a repeated update); only the version may have moved.
			this.version = version;
			return false;
		}
		// The document changed elsewhere, or our edit was refused because of
		// such a change. The document wins; edits not yet applied are dropped.
		this.version = version;
		this.documentText = normalized;
		this.inFlightText = null;
		this.pendingText = null;
		return true;
	}

	/** Sends `text` as the new document content. */
	submit(text: string): void {
		if (this.version === null) {
			throw new Error('Cannot edit before the document has loaded.');
		}
		if (this.inFlightText !== null) {
			this.pendingText = text;
			return;
		}
		const normalized = normalizeEol(text);
		if (normalized === this.documentText) {
			return;
		}
		this.inFlightText = normalized;
		this.sendEdit(text, this.version);
	}
}
