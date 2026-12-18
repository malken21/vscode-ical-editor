import * as vscode from 'vscode';
import type { WebviewStrings } from './shared/protocol';

/**
 * Every user-visible string of the extension.
 *
 * vscode.l10n.t() must be called with the English text itself: VS Code returns
 * the argument unchanged when the UI language is English or has no bundle, and
 * uses it as the lookup key in l10n/bundle.l10n.<language>.json otherwise.
 * The l10n test checks that every string here is in every bundle.
 */
export const strings = {
	displayName: () => vscode.l10n.t('iCalendar Editor'),
	openIcalFileMessage: () => vscode.l10n.t('Open an iCalendar file to use this command.'),
	deleteEventConfirm: () => vscode.l10n.t('Are you sure you want to delete this event?'),
	deleteSeriesConfirm: () => vscode.l10n.t('This event repeats. Delete every occurrence of it?'),
	delete: () => vscode.l10n.t('Delete'),
	title: () => vscode.l10n.t('Title'),
	titlePlaceholder: () => vscode.l10n.t('Enter event title'),
	allDay: () => vscode.l10n.t('All Day'),
	startDate: () => vscode.l10n.t('Start Date'),
	endDate: () => vscode.l10n.t('End Date'),
	location: () => vscode.l10n.t('Location'),
	locationPlaceholder: () => vscode.l10n.t('Add location'),
	description: () => vscode.l10n.t('Description'),
	descriptionPlaceholder: () => vscode.l10n.t('Add description'),
	cancel: () => vscode.l10n.t('Cancel'),
	save: () => vscode.l10n.t('Save'),
	close: () => vscode.l10n.t('Close')
};

export function webviewStrings(): WebviewStrings {
	return {
		editEvent: vscode.l10n.t('Edit Event'),
		newEvent: vscode.l10n.t('New Event'),
		untitled: vscode.l10n.t('(No Title)'),
		endBeforeStart: vscode.l10n.t('The end must not be before the start.'),
		recurringNote: vscode.l10n.t('This event repeats. Its dates can be changed in the text editor.'),
		parseError: vscode.l10n.t('This file could not be read as iCalendar:'),
		readOnlyNote: vscode.l10n.t('The calendar is read-only until the file is fixed.'),
		unexpectedError: vscode.l10n.t('Unexpected error:')
	};
}
