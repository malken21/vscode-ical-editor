import { randomBytes } from 'crypto';
import * as vscode from 'vscode';
import { escapeHtml, jsonForScript, withLineEndings } from './htmlUtils';
import {
	isFromWebviewMessage,
	type FromWebviewMessage,
	type ToWebviewMessage,
	type WebviewInitialData
} from './shared/protocol';
import { strings, webviewStrings } from './strings';

function createNonce(): string {
	return randomBytes(16).toString('base64');
}

export class ICalEditorProvider implements vscode.CustomTextEditorProvider {

	public static readonly viewType = 'marumasa.icalEditor';

	public static register(context: vscode.ExtensionContext): vscode.Disposable {
		return vscode.window.registerCustomEditorProvider(ICalEditorProvider.viewType, new ICalEditorProvider(context));
	}

	constructor(private readonly context: vscode.ExtensionContext) { }

	private get webviewRoot(): vscode.Uri {
		return vscode.Uri.joinPath(this.context.extensionUri, 'out', 'webview');
	}

	public async resolveCustomTextEditor(
		document: vscode.TextDocument,
		webviewPanel: vscode.WebviewPanel,
		_token: vscode.CancellationToken
	): Promise<void> {
		const webview = webviewPanel.webview;
		webview.options = {
			enableScripts: true,
			localResourceRoots: [this.webviewRoot]
		};
		webview.html = this.getHtmlForWebview(webview);

		const send = (message: ToWebviewMessage): void => {
			void webview.postMessage(message);
		};
		const sendDocument = (): void => {
			send({ type: 'update', text: document.getText(), version: document.version });
		};

		const disposables: vscode.Disposable[] = [];

		disposables.push(vscode.workspace.onDidChangeTextDocument(e => {
			// Saving or reverting fires an event with no content changes; nothing to send.
			if (e.document.uri.toString() === document.uri.toString() && e.contentChanges.length > 0) {
				sendDocument();
			}
		}));

		disposables.push(webview.onDidReceiveMessage((message: unknown) => {
			if (!isFromWebviewMessage(message)) {
				return;
			}
			this.handleMessage(document, message, send, sendDocument).catch((error: unknown) => {
				void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
				sendDocument();
			});
		}));

		webviewPanel.onDidDispose(() => {
			for (const disposable of disposables) {
				disposable.dispose();
			}
		});
	}

	private async handleMessage(
		document: vscode.TextDocument,
		message: FromWebviewMessage,
		send: (message: ToWebviewMessage) => void,
		sendDocument: () => void
	): Promise<void> {
		switch (message.type) {
			case 'ready':
				sendDocument();
				return;
			case 'edit': {
				// The webview edited an older version: refuse, and send the current text instead.
				if (message.baseVersion !== document.version) {
					sendDocument();
					return;
				}
				const text = withLineEndings(message.text, document.eol === vscode.EndOfLine.CRLF);
				if (text === document.getText() || !(await this.replaceDocument(document, text))) {
					// No change event will follow, so confirm the state explicitly.
					sendDocument();
				}
				return;
			}
			case 'deleteRequest': {
				const confirm = strings.delete();
				const question = message.recurring ? strings.deleteSeriesConfirm() : strings.deleteEventConfirm();
				const selection = await vscode.window.showWarningMessage(question, { modal: true }, confirm);
				if (selection === confirm) {
					send({ type: 'deleteConfirmed', eventKey: message.eventKey });
				}
				return;
			}
		}
	}

	private getHtmlForWebview(webview: vscode.Webview): string {
		const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.webviewRoot, 'main.js'));
		const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.webviewRoot, 'main.css'));
		const nonce = createNonce();
		const ws = webviewStrings();
		const initialData: WebviewInitialData = { locale: vscode.env.language, strings: ws };
		const t = (text: string): string => escapeHtml(text);

		// Libraries are bundled into main.js, so only this extension's own files load.
		// style-src keeps 'unsafe-inline' because FullCalendar injects its styles at run time.
		const csp = [
			`default-src 'none'`,
			`img-src ${webview.cspSource} data:`,
			`font-src ${webview.cspSource} data:`,
			`style-src ${webview.cspSource} 'unsafe-inline'`,
			`script-src 'nonce-${nonce}'`
		].join('; ');

		return `<!DOCTYPE html>
<html lang="${t(vscode.env.language)}">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="${t(csp)}">
	<link href="${t(styleUri.toString())}" rel="stylesheet">
	<title>${t(strings.displayName())}</title>
</head>
<body>
	<div class="app-container">
		<header class="app-header">
			<h1><i class="fa-solid fa-calendar-days"></i> ${t(strings.displayName())}</h1>
		</header>
		<div id="errorBanner" class="error-message" role="alert" hidden></div>
		<main class="calendar-container">
			<div id="calendar"></div>
		</main>
	</div>

	<div id="eventModal" class="modal">
		<div class="modal-content" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
			<div class="modal-header">
				<h2 id="modalTitle"></h2>
				<span id="closeModal" class="close" role="button" aria-label="${t(strings.close())}">&times;</span>
			</div>
			<div class="modal-body">
				<form id="eventForm">
					<p id="recurringNote" class="recurring-note" hidden>${t(ws.recurringNote)}</p>
					<div class="form-group">
						<label for="eventTitle">${t(strings.title())}</label>
						<input type="text" id="eventTitle" required placeholder="${t(strings.titlePlaceholder())}">
					</div>
					<div class="form-group-inline">
						<label class="checkbox-container">
							<input type="checkbox" id="allDayCheckbox">
							<span class="checkmark"></span>
							${t(strings.allDay())}
						</label>
					</div>
					<div class="form-group row">
						<div class="col">
							<label for="startDate">${t(strings.startDate())}</label>
							<input type="datetime-local" id="startDate" required>
						</div>
						<div class="col" id="endDateContainer">
							<label for="endDate">${t(strings.endDate())}</label>
							<input type="datetime-local" id="endDate" required>
						</div>
					</div>
					<div class="form-group">
						<label for="eventLocation">${t(strings.location())}</label>
						<div class="input-with-icon">
							<i class="fa-solid fa-location-dot"></i>
							<input type="text" id="eventLocation" placeholder="${t(strings.locationPlaceholder())}">
						</div>
					</div>
					<div class="form-group">
						<label for="eventDescription">${t(strings.description())}</label>
						<textarea id="eventDescription" rows="3" placeholder="${t(strings.descriptionPlaceholder())}"></textarea>
					</div>
					<div class="form-actions">
						<button type="button" id="deleteEventBtn" class="btn btn-danger" hidden>
							<i class="fa-solid fa-trash-can"></i> ${t(strings.delete())}
						</button>
						<div class="right-actions">
							<button type="button" id="cancelButton" class="btn btn-secondary cancel-btn">${t(strings.cancel())}</button>
							<button type="submit" class="btn btn-primary submit-btn">${t(strings.save())}</button>
						</div>
					</div>
				</form>
			</div>
		</div>
	</div>

	<script id="initial-data" type="application/json" nonce="${nonce}">${jsonForScript(initialData)}</script>
	<script src="${t(scriptUri.toString())}" nonce="${nonce}"></script>
</body>
</html>`;
	}

	private async replaceDocument(document: vscode.TextDocument, text: string): Promise<boolean> {
		const edit = new vscode.WorkspaceEdit();
		const fullRange = new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length));
		edit.replace(document.uri, fullRange, text);
		return vscode.workspace.applyEdit(edit);
	}
}
