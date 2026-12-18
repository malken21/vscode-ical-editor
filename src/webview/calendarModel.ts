/**
 * The iCalendar document model used by the webview.
 *
 * The parsed ical.js component tree is the single source of truth. Edits change
 * only the VEVENT they target and the document is serialized from the same
 * tree, so properties and components the calendar UI does not show (time
 * zones, recurrence rules, alarms, attendees, VTODO, X- properties and so on)
 * are kept as they are.
 *
 * This module must not touch the DOM so that it can be unit tested in Node.
 */
import ICAL from 'ical.js';
import { addDays } from './dateUtils';

type Component = InstanceType<typeof ICAL.Component>;
type Property = InstanceType<typeof ICAL.Property>;
type Time = InstanceType<typeof ICAL.Time>;
type Timezone = InstanceType<typeof ICAL.Timezone>;

/** PRODID written into calendars that this editor creates from an empty file. */
export const DEFAULT_PRODID = '-//iCalendar Editor//JP';

/** Upper bound on expanded occurrences per series, so an unbounded RRULE cannot hang the UI. */
export const MAX_OCCURRENCES_PER_SERIES = 10000;

/** Timed events without an end get this length when moved, matching what the calendar shows. */
export const DEFAULT_TIMED_DURATION_MINUTES = 60;

export class CalendarParseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'CalendarParseError';
	}
}

export interface EventFields {
	title: string;
	location: string;
	description: string;
}

/**
 * Start and end of an event as JavaScript dates.
 * For all-day events, `start` is local midnight of the first day and `end` is
 * local midnight of the day after the last day (exclusive), or null for a
 * single day.
 */
export interface EventTimes {
	allDay: boolean;
	start: Date;
	end: Date | null;
}

export interface EventDetails extends EventFields, EventTimes {
	key: string;
	/** True when the event belongs to a recurring series; its dates are then read only here. */
	recurring: boolean;
}

export interface Occurrence extends EventDetails {
	/** Unique per displayed occurrence. */
	id: string;
}

/**
 * Many feeds write date-only values without VALUE=DATE (e.g. "DTSTART:20260205"),
 * which ical.js rejects. Add the parameter where it is missing.
 * Handles CRLF and LF line endings, lower-case names and comma-separated lists.
 */
export function normalizeDateOnlyValues(text: string): string {
	return text.replace(
		/^(DTSTART|DTEND|DUE|RECURRENCE-ID|EXDATE|RDATE)((?:;[^:\r\n]*)?):(\d{8}(?:,\d{8})*)(\r?)$/gim,
		(line: string, name: string, params: string, value: string, cr: string) =>
			/;VALUE=/i.test(params) ? line : `${name}${params};VALUE=DATE:${value}${cr}`
	);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function textValue(component: Component, name: string): string {
	const value = component.getFirstPropertyValue(name);
	return typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
}

function timeValue(component: Component, name: string): Time | null {
	const value = component.getFirstPropertyValue(name);
	return value instanceof ICAL.Time ? value : null;
}

function setOrRemoveText(component: Component, name: string, value: string): void {
	if (value === '') {
		component.removeAllProperties(name);
	} else {
		component.updatePropertyWithValue(name, value);
	}
}

function dateOnly(date: Date): Time {
	return ICAL.Time.fromData({
		year: date.getFullYear(),
		month: date.getMonth() + 1,
		day: date.getDate(),
		isDate: true
	});
}

/** How the original DTSTART expressed its time, so edits can write times the same way. */
type ZoneMode =
	| { kind: 'utc' }
	| { kind: 'floating' }
	| { kind: 'zone'; zone: Timezone; tzid: string }
	/** TZID without a definition in the file: shown and written as local wall-clock time. */
	| { kind: 'unknownTzid'; tzid: string };

function zoneModeOf(property: Property | null): ZoneMode {
	if (!property) {
		return { kind: 'utc' };
	}
	const time = property.getFirstValue();
	if (!(time instanceof ICAL.Time) || time.isDate) {
		return { kind: 'utc' };
	}
	if (time.zone === ICAL.Timezone.utcTimezone) {
		return { kind: 'utc' };
	}
	const tzid = property.getParameter('tzid');
	if (typeof tzid === 'string' && tzid !== '') {
		if (time.zone && time.zone !== ICAL.Timezone.localTimezone && time.zone.tzid === tzid) {
			return { kind: 'zone', zone: time.zone, tzid };
		}
		return { kind: 'unknownTzid', tzid };
	}
	return { kind: 'floating' };
}

function toIcalTime(date: Date, allDay: boolean, mode: ZoneMode): Time {
	if (allDay) {
		return dateOnly(date);
	}
	switch (mode.kind) {
		case 'utc':
			return ICAL.Time.fromJSDate(date, true);
		case 'zone':
			return ICAL.Time.fromJSDate(date, true).convertToZone(mode.zone);
		case 'floating':
		case 'unknownTzid':
			return ICAL.Time.fromJSDate(date, false);
	}
}

function tzidOf(mode: ZoneMode, allDay: boolean): string | null {
	if (allDay) {
		return null;
	}
	return mode.kind === 'zone' || mode.kind === 'unknownTzid' ? mode.tzid : null;
}

function setTimeProperty(component: Component, name: string, time: Time, tzid: string | null): void {
	let property = component.getFirstProperty(name);
	if (!property) {
		property = new ICAL.Property(name);
		component.addProperty(property);
	}
	property.removeParameter('tzid');
	property.removeParameter('value');
	property.setValue(time);
	if (tzid) {
		property.setParameter('tzid', tzid);
	}
}

/** Web Crypto, present in webviews and in Node 19+. Typed here so the model needs no DOM types. */
const webCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;

function newUid(): string {
	const random = typeof webCrypto?.randomUUID === 'function'
		? webCrypto.randomUUID()
		: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
	return `${random}@vscode-ical-editor`;
}

interface Entry {
	key: string;
	component: Component;
	uid: string;
	isException: boolean;
}

export class CalendarModel {
	private constructor(private readonly root: Component) { }

	/** An empty calendar, used for empty documents. */
	static create(): CalendarModel {
		const root = new ICAL.Component('vcalendar');
		// VERSION first, as in RFC 5545's examples; some simple readers expect it there.
		root.updatePropertyWithValue('version', '2.0');
		root.updatePropertyWithValue('prodid', DEFAULT_PRODID);
		return new CalendarModel(root);
	}

	/**
	 * Parses a document. An empty or blank document gives an empty calendar.
	 * Throws CalendarParseError when the text is not a single valid VCALENDAR,
	 * so callers can refuse to write anything back over text they could not read.
	 */
	static parse(text: string): CalendarModel {
		if (text.trim() === '') {
			return CalendarModel.create();
		}
		let jcal: unknown;
		try {
			jcal = ICAL.parse(normalizeDateOnlyValues(text));
		} catch (error) {
			throw new CalendarParseError(errorMessage(error));
		}
		if (!Array.isArray(jcal) || typeof jcal[0] !== 'string') {
			throw new CalendarParseError('The file must contain exactly one VCALENDAR.');
		}
		const root = new ICAL.Component(jcal as unknown[]);
		if (root.name !== 'vcalendar') {
			throw new CalendarParseError(`Expected VCALENDAR but found ${root.name.toUpperCase()}.`);
		}
		const model = new CalendarModel(root);
		model.validate();
		return model;
	}

	/** Reads every value the UI uses once, so bad values fail at parse time and not mid-edit. */
	private validate(): void {
		this.entries().forEach((entry, index) => {
			try {
				const start = timeValue(entry.component, 'dtstart');
				if (!start) {
					return;
				}
				const event = new ICAL.Event(entry.component);
				event.endDate.toJSDate();
				start.toJSDate();
				timeValue(entry.component, 'recurrence-id');
				if (event.isRecurring()) {
					event.iterator().next();
				}
			} catch (error) {
				throw new CalendarParseError(`VEVENT #${index + 1}: ${errorMessage(error)}`);
			}
		});
	}

	toString(): string {
		return this.root.toString();
	}

	private entries(): Entry[] {
		return this.root.getAllSubcomponents('vevent').map((component, index) => {
			const uid = textValue(component, 'uid');
			return {
				// Index-based keys stay unique even when UIDs repeat or are missing.
				key: `${index}:${uid}`,
				component,
				uid,
				isException: component.hasProperty('recurrence-id')
			};
		});
	}

	private entry(key: string): Entry {
		const found = this.entries().find(e => e.key === key);
		if (!found) {
			throw new Error(`Event not found: ${key}`);
		}
		return found;
	}

	/** Recurring masters by UID. */
	private masters(entries: Entry[]): Map<string, Entry> {
		const masters = new Map<string, Entry>();
		for (const entry of entries) {
			if (!entry.isException && entry.uid !== '' && !masters.has(entry.uid)
				&& new ICAL.Event(entry.component).isRecurring()) {
				masters.set(entry.uid, entry);
			}
		}
		return masters;
	}

	private isRecurringEntry(entry: Entry, masters: Map<string, Entry>): boolean {
		if (entry.isException) {
			return masters.has(entry.uid);
		}
		return new ICAL.Event(entry.component).isRecurring();
	}

	has(key: string): boolean {
		return this.entries().some(e => e.key === key);
	}

	isRecurring(key: string): boolean {
		const entries = this.entries();
		const entry = entries.find(e => e.key === key);
		return entry ? this.isRecurringEntry(entry, this.masters(entries)) : false;
	}

	/** Occurrences that overlap [rangeStart, rangeEnd), with recurring series expanded. */
	occurrences(rangeStart: Date, rangeEnd: Date): Occurrence[] {
		const entries = this.entries();
		const masters = this.masters(entries);
		const exceptionsByUid = new Map<string, Entry[]>();
		for (const entry of entries) {
			if (entry.isException && masters.has(entry.uid)) {
				const list = exceptionsByUid.get(entry.uid) ?? [];
				list.push(entry);
				exceptionsByUid.set(entry.uid, list);
			}
		}

		const result: Occurrence[] = [];
		const overlaps = (start: Date, end: Date | null, allDay: boolean): boolean => {
			const effectiveEnd = end ?? (allDay ? addDays(start, 1) : start);
			return start < rangeEnd && (effectiveEnd > rangeStart || start.getTime() >= rangeStart.getTime());
		};
		const push = (entry: Entry, start: Time, end: Time | null, recurring: boolean, id: string): void => {
			const allDay = start.isDate;
			const startDate = start.toJSDate();
			const endDate = end ? end.toJSDate() : null;
			if (!overlaps(startDate, endDate, allDay)) {
				return;
			}
			result.push({
				id,
				key: entry.key,
				title: textValue(entry.component, 'summary'),
				location: textValue(entry.component, 'location'),
				description: textValue(entry.component, 'description'),
				allDay,
				start: startDate,
				end: endDate,
				recurring
			});
		};

		for (const entry of entries) {
			if (!entry.component.hasProperty('dtstart')) {
				continue; // Not displayable; kept in the file untouched.
			}
			if (entry.isException && masters.has(entry.uid)) {
				continue; // Shown through its master below.
			}
			const exceptions = exceptionsByUid.get(entry.uid) ?? [];
			const event = new ICAL.Event(entry.component, { exceptions: exceptions.map(e => e.component) });
			if (!event.isRecurring()) {
				push(entry, event.startDate, this.explicitEnd(entry.component, event), false, entry.key);
				continue;
			}

			const exceptionEntryByComponent = new Map(exceptions.map(e => [e.component, e] as const));
			const shown = new Set<Entry>();
			const iterator = event.iterator();
			for (let count = 0; count < MAX_OCCURRENCES_PER_SERIES; count++) {
				const next = iterator.next();
				if (!next) {
					break;
				}
				const details = event.getOccurrenceDetails(next);
				const exceptionEntry = exceptionEntryByComponent.get(details.item.component);
				if (next.toJSDate() >= rangeEnd && details.startDate.toJSDate() >= rangeEnd) {
					break;
				}
				const owner = exceptionEntry ?? entry;
				if (exceptionEntry) {
					shown.add(exceptionEntry);
				}
				push(owner, details.startDate, details.endDate, true, `${owner.key}@${next.toString()}`);
			}
			// Exceptions moved into the range from a recurrence date after it.
			for (const exception of exceptions) {
				if (shown.has(exception)) {
					continue;
				}
				const recurrenceId = timeValue(exception.component, 'recurrence-id');
				if (!recurrenceId || recurrenceId.toJSDate() < rangeEnd) {
					continue; // Either invalid or already passed by the iterator (e.g. excluded).
				}
				const exceptionEvent = new ICAL.Event(exception.component);
				push(exception, exceptionEvent.startDate, exceptionEvent.endDate, true,
					`${exception.key}@${recurrenceId.toString()}`);
			}
		}
		return result;
	}

	/** DTEND or DURATION as a time, or null when the event has neither (and is all-day). */
	private explicitEnd(component: Component, event: InstanceType<typeof ICAL.Event>): Time | null {
		if (!component.hasProperty('dtend') && !component.hasProperty('duration') && event.startDate.isDate) {
			return null;
		}
		return event.endDate;
	}

	getEvent(key: string): EventDetails {
		const entries = this.entries();
		const entry = entries.find(e => e.key === key);
		if (!entry) {
			throw new Error(`Event not found: ${key}`);
		}
		const event = new ICAL.Event(entry.component);
		const start = event.startDate;
		const end = this.explicitEnd(entry.component, event);
		return {
			key,
			title: textValue(entry.component, 'summary'),
			location: textValue(entry.component, 'location'),
			description: textValue(entry.component, 'description'),
			allDay: start.isDate,
			start: start.toJSDate(),
			end: end ? end.toJSDate() : null,
			recurring: this.isRecurringEntry(entry, this.masters(entries))
		};
	}

	updateFields(key: string, fields: EventFields): void {
		this.updateFieldsOf(this.entry(key).component, fields);
	}

	/**
	 * Changes start and end. Times are written in the zone the event already
	 * uses (UTC, a TZID or floating). Recurring events are refused because
	 * moving one occurrence would silently move the whole series.
	 */
	updateTimes(key: string, times: EventTimes): void {
		if (this.isRecurring(key)) {
			throw new Error('The dates of a recurring event cannot be changed here.');
		}
		const { component } = this.entry(key);
		this.writeTimes(component, times);
	}

	private writeTimes(component: Component, times: EventTimes): void {
		const { allDay, start } = times;
		let end = times.end;
		if (end && end < start) {
			throw new Error('The end is before the start.');
		}
		const hadEnd = component.hasProperty('dtend') || component.hasProperty('duration');
		const usesDuration = component.hasProperty('duration') && !component.hasProperty('dtend');
		const mode = zoneModeOf(component.getFirstProperty('dtstart'));
		const tzid = tzidOf(mode, allDay);

		const startTime = toIcalTime(start, allDay, mode);
		setTimeProperty(component, 'dtstart', startTime, tzid);

		if (allDay && end && end.getTime() <= addDays(start, 1).getTime() && !hadEnd) {
			end = null; // A single all-day event without an end stays without one.
		}
		if (!allDay && end && end.getTime() === start.getTime() && !hadEnd) {
			end = null; // An instant without an end stays an instant.
		}
		if (!end) {
			component.removeAllProperties('dtend');
			component.removeAllProperties('duration');
			return;
		}
		const endTime = toIcalTime(end, allDay, mode);
		if (usesDuration) {
			component.updatePropertyWithValue('duration', endTime.subtractDateTz(startTime));
		} else {
			setTimeProperty(component, 'dtend', endTime, tzid);
		}
	}

	/** Adds an event and returns its key. */
	addEvent(fields: EventFields, times: EventTimes): string {
		const component = new ICAL.Component('vevent');
		component.updatePropertyWithValue('uid', newUid());
		component.updatePropertyWithValue('dtstamp', ICAL.Time.fromJSDate(new Date(), true));
		this.writeTimes(component, times);
		this.root.addSubcomponent(component);
		this.updateFieldsOf(component, fields);
		const entries = this.entries();
		return entries[entries.length - 1].key;
	}

	private updateFieldsOf(component: Component, fields: EventFields): void {
		setOrRemoveText(component, 'summary', fields.title);
		setOrRemoveText(component, 'location', fields.location);
		setOrRemoveText(component, 'description', fields.description);
	}

	/**
	 * Deletes an event. Deleting any part of a recurring series deletes the
	 * whole series (master and all its exceptions), since one occurrence cannot
	 * be removed without an EXDATE that the UI does not offer.
	 */
	deleteEvent(key: string): void {
		const entries = this.entries();
		const target = entries.find(e => e.key === key);
		if (!target) {
			throw new Error(`Event not found: ${key}`);
		}
		const masters = this.masters(entries);
		const seriesUid = this.isRecurringEntry(target, masters) ? target.uid : null;
		for (const entry of entries) {
			if (entry === target || (seriesUid !== null && entry.uid === seriesUid)) {
				this.root.removeSubcomponent(entry.component);
			}
		}
	}
}
