import * as vscode from 'vscode';
import { ICalEditorProvider } from './iCalEditorProvider';
import { strings } from './strings';

function isIcsUri(uri: vscode.Uri): boolean {
	return uri.path.toLowerCase().endsWith('.ics');
}

export function activate(context: vscode.ExtensionContext): void {
	context.subscriptions.push(ICalEditorProvider.register(context));

	// Reopen the current calendar with the default text editor.
	context.subscriptions.push(vscode.commands.registerCommand('marumasa.icalEditor.toggleText', (uri?: unknown) => {
		let resource = uri instanceof vscode.Uri ? uri : undefined;
		const activeInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
		if (!resource && activeInput instanceof vscode.TabInputCustom) {
			resource = activeInput.uri;
		}
		if (resource && isIcsUri(resource)) {
			return vscode.commands.executeCommand('vscode.openWith', resource, 'default', vscode.ViewColumn.Active);
		}
		return vscode.window.showInformationMessage(strings.openIcalFileMessage());
	}));
}

export function deactivate(): void { }
