// Must be the first import: it patches navigator before the libraries load.
import './serviceWorkerGuard';
import '@fortawesome/fontawesome-free/css/fontawesome.css';
import '@fortawesome/fontawesome-free/css/solid.css';
import './style.css';

import { Calendar } from '@fullcalendar/core';
import type { DateSelectArg, EventApi, EventClickArg, EventDropArg, EventInput, EventSourceFuncArg } from '@fullcalendar/core';
import allLocales from '@fullcalendar/core/locales-all';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import type { EventResizeDoneArg } from '@fullcalendar/interaction';
import timeGridPlugin from '@fullcalendar/timegrid';

import { isToWebviewMessage, type FromWebviewMessage, type WebviewInitialData } from '../shared/protocol';
import { CalendarModel, DEFAULT_TIMED_DURATION_MINUTES, type EventTimes } from './calendarModel';
import {
	exclusiveEndToInclusive,
	inclusiveEndToExclusive,
	parseDateInputValue,
	parseDateTimeInputValue,
	toDateInputValue,
	toDateTimeInputValue
} from './dateUtils';
import { DocumentSync } from './documentSync';

interface PersistedState {
	viewType?: string;
	date?: string;
}

const vscode = acquireVsCodeApi<PersistedState>();

function element<T extends HTMLElement>(id: string, type: new () => T): T {
	const found = document.getElementById(id);
	if (!(found instanceof type)) {
		throw new Error(`Missing element #${id}`);
	}
	return found;
}

function readInitialData(): WebviewInitialData {
	const json = document.getElementById('initial-data')?.textContent;
	if (!json) {
		throw new Error('Missing initial data');
	}
	return JSON.parse(json) as WebviewInitialData;
}

function post(message: FromWebviewMessage): void {
	vscode.postMessage(message);
}

function main(): void {
	const { locale, strings } = readInitialData();

	const errorBanner = element('errorBanner', HTMLDivElement);
	const modal = element('eventModal', HTMLDivElement);
	const modalTitle = element('modalTitle', HTMLHeadingElement);
	const closeButton = element('closeModal', HTMLSpanElement);
	const cancelButton = element('cancelButton', HTMLButtonElement);
	const deleteButton = element('deleteEventBtn', HTMLButtonElement);
	const form = element('eventForm', HTMLFormElement);
	const titleInput = element('eventTitle', HTMLInputElement);
	const allDayCheckbox = element('allDayCheckbox', HTMLInputElement);
	const startInput = element('startDate', HTMLInputElement);
	const endInput = element('endDate', HTMLInputElement);
	const locationInput = element('eventLocation', HTMLInputElement);
	const descriptionInput = element('eventDescription', HTMLTextAreaElement);
	const recurringNote = element('recurringNote', HTMLParagraphElement);

	function showError(message: string | null): void {
		errorBanner.textContent = message ?? '';
		errorBanner.hidden = message === null;
	}

	window.addEventListener('error', event => {
		showError(`${strings.unexpectedError} ${event.message}`);
	});
	window.addEventListener('unhandledrejection', event => {
		showError(`${strings.unexpectedError} ${String(event.reason)}`);
	});

	/** null while the document cannot be parsed; the calendar is then read only. */
	let model: CalendarModel | null = null;
	/** Key of the event open in the form, or null for a new event. */
	let editingKey: string | null = null;
	/** Date inputs as the form opened them; unchanged dates are not rewritten. */
	let initialDateInputs = '';

	const sync = new DocumentSync((text, baseVersion) => post({ type: 'edit', text, baseVersion }));

	const state = vscode.getState();
	const calendar = new Calendar(element('calendar', HTMLDivElement), {
		plugins: [dayGridPlugin, timeGridPlugin, interactionPlugin],
		locales: allLocales,
		locale,
		initialView: state?.viewType ?? 'dayGridMonth',
		initialDate: state?.date,
		headerToolbar: {
			left: 'prev,next today',
			center: 'title',
			right: 'dayGridMonth,timeGridWeek,timeGridDay'
		},
		buttonText: { prev: '‹', next: '›' },
		height: '100%',
		editable: false,
		selectable: false,
		selectMirror: true,
		dayMaxEvents: true,
		defaultTimedEventDuration: { minutes: DEFAULT_TIMED_DURATION_MINUTES },
		events: (info: EventSourceFuncArg, success: (events: EventInput[]) => void) => {
			success(model ? toEventInputs(model, info.start, info.end) : []);
		},
		datesSet: info => {
			vscode.setState({ viewType: info.view.type, date: info.view.currentStart.toISOString() });
		},
		eventClick: (info: EventClickArg) => {
			const key = info.event.extendedProps.key;
			if (typeof key === 'string') {
				openEditForm(key);
			}
		},
		select: (info: DateSelectArg) => {
			openNewForm(info.start, info.end, info.allDay);
			calendar.unselect();
		},
		eventDrop: (info: EventDropArg) => moveEvent(info.event, info.revert),
		eventResize: (info: EventResizeDoneArg) => moveEvent(info.event, info.revert)
	});

	function toEventInputs(current: CalendarModel, start: Date, end: Date): EventInput[] {
		return current.occurrences(start, end).map(occurrence => ({
			id: occurrence.id,
			title: occurrence.title === '' ? strings.untitled : occurrence.title,
			start: occurrence.start,
			end: occurrence.end ?? undefined,
			allDay: occurrence.allDay,
			// A drag would move a whole series; series dates are edited as text.
			editable: !occurrence.recurring,
			extendedProps: { key: occurrence.key }
		}));
	}

	function setEditable(editable: boolean): void {
		calendar.setOption('editable', editable);
		calendar.setOption('selectable', editable);
	}

	function loadDocument(text: string): void {
		try {
			model = CalendarModel.parse(text);
			showError(null);
			setEditable(true);
		} catch (error) {
			// Never write back over text that could not be read.
			model = null;
			setEditable(false);
			closeForm();
			const detail = error instanceof Error ? error.message : String(error);
			showError(`${strings.parseError} ${detail} ${strings.readOnlyNote}`);
		}
		if (model && editingKey !== null && !model.has(editingKey)) {
			closeForm();
		}
		calendar.refetchEvents();
	}

	function commit(): void {
		if (!model) {
			return;
		}
		sync.submit(model.toString());
		calendar.refetchEvents();
	}

	function moveEvent(event: EventApi, revert: () => void): void {
		const key = event.extendedProps.key;
		if (!model || typeof key !== 'string' || !event.start || model.isRecurring(key)) {
			revert();
			return;
		}
		let end = event.end;
		if (!end && !event.allDay) {
			// Shown with the default length; write that length rather than an instant.
			end = new Date(event.start.getTime() + DEFAULT_TIMED_DURATION_MINUTES * 60000);
		}
		try {
			model.updateTimes(key, { allDay: event.allDay, start: event.start, end });
		} catch (error) {
			revert();
			showError(error instanceof Error ? error.message : String(error));
			return;
		}
		commit();
	}

	// ---- Form ----

	function setDateInputs(allDay: boolean, start: Date, end: Date | null): void {
		startInput.type = allDay ? 'date' : 'datetime-local';
		endInput.type = allDay ? 'date' : 'datetime-local';
		if (allDay) {
			startInput.value = toDateInputValue(start);
			endInput.value = toDateInputValue(exclusiveEndToInclusive(start, end));
		} else {
			startInput.value = toDateTimeInputValue(start);
			endInput.value = toDateTimeInputValue(end ?? start);
		}
	}

	function dateInputsSnapshot(): string {
		return `${allDayCheckbox.checked}|${startInput.value}|${endInput.value}`;
	}

	function openForm(title: string, recurring: boolean): void {
		initialDateInputs = dateInputsSnapshot();
		modalTitle.textContent = title;
		recurringNote.hidden = !recurring;
		for (const input of [allDayCheckbox, startInput, endInput]) {
			input.disabled = recurring;
		}
		endInput.setCustomValidity('');
		modal.classList.add('show');
		document.body.classList.add('modal-active');
		titleInput.focus();
	}

	function openEditForm(key: string): void {
		if (!model || !model.has(key)) {
			return;
		}
		const details = model.getEvent(key);
		editingKey = key;
		deleteButton.hidden = false;
		titleInput.value = details.title;
		locationInput.value = details.location;
		descriptionInput.value = details.description;
		allDayCheckbox.checked = details.allDay;
		setDateInputs(details.allDay, details.start, details.end);
		openForm(strings.editEvent, details.recurring);
	}

	function openNewForm(start: Date, end: Date, allDay: boolean): void {
		if (!model) {
			return;
		}
		editingKey = null;
		deleteButton.hidden = true;
		form.reset();
		allDayCheckbox.checked = allDay;
		setDateInputs(allDay, start, end);
		openForm(strings.newEvent, false);
	}

	function closeForm(): void {
		modal.classList.remove('show');
		document.body.classList.remove('modal-active');
		form.reset();
		editingKey = null;
	}

	/** Reads the dates from the form, or returns null after reporting what is wrong. */
	function readTimes(): EventTimes | null {
		const allDay = allDayCheckbox.checked;
		const start = allDay ? parseDateInputValue(startInput.value) : parseDateTimeInputValue(startInput.value);
		const end = allDay ? parseDateInputValue(endInput.value) : parseDateTimeInputValue(endInput.value);
		if (!start || !end) {
			form.reportValidity();
			return null;
		}
		if (end < start) {
			endInput.setCustomValidity(strings.endBeforeStart);
			endInput.reportValidity();
			return null;
		}
		return { allDay, start, end: allDay ? inclusiveEndToExclusive(end) : end };
	}

	allDayCheckbox.addEventListener('change', () => {
		const allDay = allDayCheckbox.checked;
		const start = allDay ? parseDateTimeInputValue(startInput.value) : parseDateInputValue(startInput.value);
		const end = allDay ? parseDateTimeInputValue(endInput.value) : parseDateInputValue(endInput.value);
		startInput.type = allDay ? 'date' : 'datetime-local';
		endInput.type = allDay ? 'date' : 'datetime-local';
		if (allDay) {
			startInput.value = start ? toDateInputValue(start) : '';
			endInput.value = end ? toDateInputValue(end) : '';
		} else {
			startInput.value = start ? `${toDateInputValue(start)}T09:00` : '';
			endInput.value = end ? `${toDateInputValue(end)}T10:00` : '';
		}
		endInput.setCustomValidity('');
	});
	for (const input of [startInput, endInput]) {
		input.addEventListener('input', () => endInput.setCustomValidity(''));
	}

	form.addEventListener('submit', event => {
		event.preventDefault();
		if (!model) {
			return;
		}
		const fields = {
			title: titleInput.value,
			location: locationInput.value,
			description: descriptionInput.value
		};
		try {
			if (editingKey !== null) {
				if (!model.has(editingKey)) {
					closeForm();
					return;
				}
				// Unchanged dates are left as written (the form drops seconds and zones).
				if (!model.isRecurring(editingKey) && dateInputsSnapshot() !== initialDateInputs) {
					const times = readTimes();
					if (!times) {
						return;
					}
					model.updateTimes(editingKey, times);
				}
				model.updateFields(editingKey, fields);
			} else {
				const times = readTimes();
				if (!times) {
					return;
				}
				model.addEvent(fields, times);
			}
		} catch (error) {
			showError(error instanceof Error ? error.message : String(error));
			return;
		}
		commit();
		closeForm();
	});

	closeButton.addEventListener('click', closeForm);
	cancelButton.addEventListener('click', closeForm);
	modal.addEventListener('click', event => {
		if (event.target === modal) {
			closeForm();
		}
	});
	document.addEventListener('keydown', event => {
		if (event.key === 'Escape' && modal.classList.contains('show')) {
			closeForm();
		}
	});

	deleteButton.addEventListener('click', () => {
		if (model && editingKey !== null) {
			post({ type: 'deleteRequest', eventKey: editingKey, recurring: model.isRecurring(editingKey) });
		}
	});

	function deleteEvent(key: string): void {
		if (!model || !model.has(key)) {
			return;
		}
		model.deleteEvent(key);
		commit();
		if (editingKey === key) {
			closeForm();
		}
	}

	// ---- Messages ----

	window.addEventListener('message', (event: MessageEvent<unknown>) => {
		const message = event.data;
		if (!isToWebviewMessage(message)) {
			return;
		}
		switch (message.type) {
			case 'update':
				if (sync.receive(message.text, message.version)) {
					loadDocument(message.text);
				}
				return;
			case 'deleteConfirmed':
				deleteEvent(message.eventKey);
				return;
		}
	});

	calendar.render();
	post({ type: 'ready' });
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', main);
} else {
	main();
}
