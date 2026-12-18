process.env.TZ = 'Asia/Tokyo';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CalendarModel, CalendarParseError, DEFAULT_PRODID, normalizeDateOnlyValues } from '../webview/calendarModel';

const CRLF = '\r\n';

function ics(...lines: string[]): string {
	return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//Test//EN', ...lines, 'END:VCALENDAR', ''].join(CRLF);
}

const WIDE_START = new Date(2000, 0, 1);
const WIDE_END = new Date(2100, 0, 1);

function only<T>(items: T[]): T {
	assert.equal(items.length, 1);
	return items[0];
}

const BERLIN = [
	'BEGIN:VTIMEZONE',
	'TZID:Europe/Berlin',
	'BEGIN:DAYLIGHT',
	'TZOFFSETFROM:+0100',
	'TZOFFSETTO:+0200',
	'TZNAME:CEST',
	'DTSTART:19700329T020000',
	'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
	'END:DAYLIGHT',
	'BEGIN:STANDARD',
	'TZOFFSETFROM:+0200',
	'TZOFFSETTO:+0100',
	'TZNAME:CET',
	'DTSTART:19701025T030000',
	'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
	'END:STANDARD',
	'END:VTIMEZONE'
];

describe('normalizeDateOnlyValues', () => {
	it('adds VALUE=DATE to bare 8-digit dates with CRLF line endings', () => {
		// Before: the pattern ended in "$" without "\r?", so CRLF files were never fixed.
		assert.equal(normalizeDateOnlyValues(`DTSTART:20260205${CRLF}`), `DTSTART;VALUE=DATE:20260205${CRLF}`);
	});

	it('handles LF, parameters, lower case and date lists', () => {
		assert.equal(normalizeDateOnlyValues('dtend;X-A=1:20260206\n'), 'dtend;X-A=1;VALUE=DATE:20260206\n');
		assert.equal(normalizeDateOnlyValues('EXDATE:20260101,20260102\n'), 'EXDATE;VALUE=DATE:20260101,20260102\n');
	});

	it('does not add a second VALUE parameter', () => {
		assert.equal(normalizeDateOnlyValues('DTSTART;VALUE=DATE:20260205\n'), 'DTSTART;VALUE=DATE:20260205\n');
	});

	it('leaves date-times and other properties alone', () => {
		const text = 'DTSTART:20260205T100000Z\nSUMMARY:20260205\n';
		assert.equal(normalizeDateOnlyValues(text), text);
	});
});

describe('CalendarModel.parse', () => {
	it('reads a feed whose all-day dates lack VALUE=DATE', () => {
		const model = CalendarModel.parse(ics('BEGIN:VEVENT', 'UID:a', 'DTSTART:20260205', 'DTEND:20260206', 'SUMMARY:Sunny', 'END:VEVENT'));
		const occurrence = only(model.occurrences(WIDE_START, WIDE_END));
		assert.equal(occurrence.allDay, true);
		assert.equal(occurrence.title, 'Sunny');
		assert.deepEqual(occurrence.start, new Date(2026, 1, 5));
		assert.deepEqual(occurrence.end, new Date(2026, 1, 6));
	});

	it('treats an empty document as an empty calendar', () => {
		const model = CalendarModel.parse('  \n');
		assert.deepEqual(model.occurrences(WIDE_START, WIDE_END), []);
		assert.match(model.toString(), new RegExp(`PRODID:${DEFAULT_PRODID.replace(/[/]/g, '\\/')}`));
	});

	it('rejects text that is not iCalendar', () => {
		assert.throws(() => CalendarModel.parse('hello'), CalendarParseError);
	});

	it('rejects a component other than VCALENDAR', () => {
		assert.throws(() => CalendarModel.parse('BEGIN:VEVENT\r\nUID:x\r\nEND:VEVENT\r\n'), CalendarParseError);
	});

	it('rejects invalid values at parse time instead of during an edit', () => {
		assert.throws(
			() => CalendarModel.parse(ics('BEGIN:VEVENT', 'UID:a', 'DTSTART:2026-99', 'END:VEVENT')),
			CalendarParseError
		);
	});

	it('skips events without DTSTART but keeps them in the file', () => {
		const model = CalendarModel.parse(ics('BEGIN:VEVENT', 'UID:no-start', 'SUMMARY:Draft', 'END:VEVENT'));
		assert.deepEqual(model.occurrences(WIDE_START, WIDE_END), []);
		assert.match(model.toString(), /UID:no-start/);
	});
});

describe('round trip', () => {
	const source = ics(
		'X-WR-CALNAME:Work',
		...BERLIN,
		'BEGIN:VEVENT',
		'UID:keep',
		'DTSTAMP:20260101T000000Z',
		'DTSTART;TZID=Europe/Berlin:20260310T090000',
		'DTEND;TZID=Europe/Berlin:20260310T100000',
		'SUMMARY:Standup',
		'ATTENDEE;CN=Ann:mailto:ann@example.com',
		'CATEGORIES:WORK',
		'X-CUSTOM:value',
		'BEGIN:VALARM',
		'ACTION:DISPLAY',
		'DESCRIPTION:Reminder',
		'TRIGGER:-PT15M',
		'END:VALARM',
		'END:VEVENT',
		'BEGIN:VTODO',
		'UID:todo',
		'SUMMARY:Task',
		'END:VTODO'
	);

	it('keeps everything the UI does not show when another event is edited', () => {
		// Before: the whole calendar was rebuilt from the visible events only.
		const model = CalendarModel.parse(source);
		model.addEvent({ title: 'New', location: '', description: '' },
			{ allDay: true, start: new Date(2026, 2, 1), end: null });
		const out = model.toString();
		for (const line of [
			'X-WR-CALNAME:Work', 'BEGIN:VTIMEZONE', 'TZID:Europe/Berlin', 'ATTENDEE;CN=Ann:mailto:ann@example.com',
			'CATEGORIES:WORK', 'X-CUSTOM:value', 'BEGIN:VALARM', 'TRIGGER:-PT15M', 'BEGIN:VTODO', 'UID:todo',
			'PRODID:-//Test//Test//EN', 'DTSTART;TZID=Europe/Berlin:20260310T090000'
		]) {
			assert.ok(out.includes(line), `missing ${line}`);
		}
	});

	it('changes only the fields of the edited event', () => {
		const model = CalendarModel.parse(source);
		const key = only(model.occurrences(WIDE_START, WIDE_END)).key;
		model.updateFields(key, { title: 'Daily', location: 'Room 1', description: '' });
		const out = model.toString();
		assert.match(out, /SUMMARY:Daily/);
		assert.match(out, /LOCATION:Room 1/);
		assert.doesNotMatch(out, /DESCRIPTION:\r\n/);
		assert.match(out, /DTSTART;TZID=Europe\/Berlin:20260310T090000/);
		assert.match(out, /ATTENDEE/);
	});
});

describe('time zones', () => {
	it('shows TZID times at the right instant using the VTIMEZONE in the file', () => {
		const model = CalendarModel.parse(ics(...BERLIN,
			'BEGIN:VEVENT', 'UID:a', 'DTSTART;TZID=Europe/Berlin:20260710T090000', 'DTEND;TZID=Europe/Berlin:20260710T100000', 'END:VEVENT'));
		const occurrence = only(model.occurrences(WIDE_START, WIDE_END));
		assert.equal(occurrence.start.toISOString(), '2026-07-10T07:00:00.000Z'); // CEST = UTC+2
	});

	it('writes a moved event back in its own time zone', () => {
		// Before: every timed event was rewritten in UTC and lost its TZID.
		const model = CalendarModel.parse(ics(...BERLIN,
			'BEGIN:VEVENT', 'UID:a', 'DTSTART;TZID=Europe/Berlin:20260710T090000', 'DTEND;TZID=Europe/Berlin:20260710T100000', 'END:VEVENT'));
		const key = only(model.occurrences(WIDE_START, WIDE_END)).key;
		model.updateTimes(key, {
			allDay: false,
			start: new Date('2026-07-11T08:00:00Z'),
			end: new Date('2026-07-11T09:30:00Z')
		});
		const out = model.toString();
		assert.match(out, /DTSTART;TZID=Europe\/Berlin:20260711T100000/);
		assert.match(out, /DTEND;TZID=Europe\/Berlin:20260711T113000/);
	});

	it('keeps UTC times in UTC and floating times floating', () => {
		const model = CalendarModel.parse(ics(
			'BEGIN:VEVENT', 'UID:utc', 'DTSTART:20260710T000000Z', 'DTEND:20260710T010000Z', 'END:VEVENT',
			'BEGIN:VEVENT', 'UID:floating', 'DTSTART:20260711T090000', 'DTEND:20260711T100000', 'END:VEVENT'));
		const [utc, floating] = model.occurrences(WIDE_START, WIDE_END);
		model.updateTimes(utc.key, { allDay: false, start: new Date('2026-07-12T00:00:00Z'), end: new Date('2026-07-12T01:00:00Z') });
		model.updateTimes(floating.key, { allDay: false, start: new Date(2026, 6, 13, 9), end: new Date(2026, 6, 13, 10) });
		const out = model.toString();
		assert.match(out, /DTSTART:20260712T000000Z/);
		assert.match(out, /DTSTART:20260713T090000\r\n/);
		assert.match(out, /DTEND:20260713T100000\r\n/);
	});

	it('keeps an unknown TZID and the wall-clock time shown', () => {
		const model = CalendarModel.parse(ics(
			'BEGIN:VEVENT', 'UID:a', 'DTSTART;TZID=Mars/Olympus:20260710T090000', 'DTEND;TZID=Mars/Olympus:20260710T100000', 'END:VEVENT'));
		const occurrence = only(model.occurrences(WIDE_START, WIDE_END));
		assert.deepEqual(occurrence.start, new Date(2026, 6, 10, 9));
		model.updateTimes(occurrence.key, { allDay: false, start: new Date(2026, 6, 10, 11), end: new Date(2026, 6, 10, 12) });
		assert.match(model.toString(), /DTSTART;TZID=Mars\/Olympus:20260710T110000/);
	});

	it('removes TZID when a timed event becomes all-day', () => {
		const model = CalendarModel.parse(ics(...BERLIN,
			'BEGIN:VEVENT', 'UID:a', 'DTSTART;TZID=Europe/Berlin:20260710T090000', 'DTEND;TZID=Europe/Berlin:20260710T100000', 'END:VEVENT'));
		const key = only(model.occurrences(WIDE_START, WIDE_END)).key;
		model.updateTimes(key, { allDay: true, start: new Date(2026, 6, 10), end: new Date(2026, 6, 12) });
		const out = model.toString();
		assert.match(out, /DTSTART;VALUE=DATE:20260710\r\n/);
		assert.match(out, /DTEND;VALUE=DATE:20260712\r\n/);
	});
});

describe('end of an event', () => {
	it('uses DURATION when there is no DTEND, and keeps using it', () => {
		// Before: DTEND was read directly, so events with DURATION had no end.
		const model = CalendarModel.parse(ics('BEGIN:VEVENT', 'UID:a', 'DTSTART:20260710T000000Z', 'DURATION:PT2H', 'END:VEVENT'));
		const occurrence = only(model.occurrences(WIDE_START, WIDE_END));
		assert.equal(occurrence.end?.toISOString(), '2026-07-10T02:00:00.000Z');
		model.updateTimes(occurrence.key, { allDay: false, start: new Date('2026-07-11T00:00:00Z'), end: new Date('2026-07-11T03:00:00Z') });
		const out = model.toString();
		assert.match(out, /DURATION:PT3H/);
		assert.doesNotMatch(out, /DTEND/);
	});

	it('keeps a single all-day event without DTEND', () => {
		const model = CalendarModel.parse(ics('BEGIN:VEVENT', 'UID:a', 'DTSTART;VALUE=DATE:20260710', 'END:VEVENT'));
		const occurrence = only(model.occurrences(WIDE_START, WIDE_END));
		assert.equal(occurrence.end, null);
		model.updateTimes(occurrence.key, { allDay: true, start: new Date(2026, 6, 11), end: new Date(2026, 6, 12) });
		const out = model.toString();
		assert.match(out, /DTSTART;VALUE=DATE:20260711/);
		assert.doesNotMatch(out, /DTEND/);
	});

	it('refuses an end before the start', () => {
		const model = CalendarModel.parse(ics('BEGIN:VEVENT', 'UID:a', 'DTSTART:20260710T000000Z', 'DTEND:20260710T010000Z', 'END:VEVENT'));
		const key = only(model.occurrences(WIDE_START, WIDE_END)).key;
		assert.throws(() => model.updateTimes(key, { allDay: false, start: new Date(2026, 6, 10, 12), end: new Date(2026, 6, 10, 11) }));
	});
});

describe('keys', () => {
	it('gives events with the same UID or no UID their own keys', () => {
		// Before: FullCalendar ids came from UID, so duplicates edited the wrong event.
		const model = CalendarModel.parse(ics(
			'BEGIN:VEVENT', 'UID:same', 'DTSTART:20260710T000000Z', 'SUMMARY:One', 'END:VEVENT',
			'BEGIN:VEVENT', 'UID:same', 'DTSTART:20260711T000000Z', 'SUMMARY:Two', 'END:VEVENT',
			'BEGIN:VEVENT', 'DTSTART:20260712T000000Z', 'SUMMARY:Three', 'END:VEVENT'));
		const occurrences = model.occurrences(WIDE_START, WIDE_END);
		assert.equal(new Set(occurrences.map(o => o.key)).size, 3);
		model.updateFields(occurrences[1].key, { title: 'Changed', location: '', description: '' });
		const out = model.toString();
		assert.match(out, /SUMMARY:One/);
		assert.match(out, /SUMMARY:Changed/);
		assert.doesNotMatch(out, /SUMMARY:Two/);
	});

	it('gives the same keys when the same text is parsed again', () => {
		const text = ics('BEGIN:VEVENT', 'UID:a', 'DTSTART:20260710T000000Z', 'END:VEVENT');
		assert.equal(
			only(CalendarModel.parse(text).occurrences(WIDE_START, WIDE_END)).key,
			only(CalendarModel.parse(text).occurrences(WIDE_START, WIDE_END)).key
		);
	});
});

describe('recurring events', () => {
	const series = ics(
		'BEGIN:VEVENT', 'UID:weekly', 'DTSTART:20260105T010000Z', 'DTEND:20260105T020000Z',
		'RRULE:FREQ=WEEKLY;COUNT=5', 'EXDATE:20260112T010000Z', 'SUMMARY:Weekly', 'END:VEVENT',
		'BEGIN:VEVENT', 'UID:weekly', 'RECURRENCE-ID:20260119T010000Z', 'DTSTART:20260119T050000Z',
		'DTEND:20260119T060000Z', 'SUMMARY:Moved', 'END:VEVENT');

	it('shows every occurrence, without excluded dates, with exceptions applied', () => {
		// Before: only the first date of a series was shown.
		const occurrences = CalendarModel.parse(series).occurrences(WIDE_START, WIDE_END);
		assert.deepEqual(occurrences.map(o => o.start.toISOString()), [
			'2026-01-05T01:00:00.000Z',
			'2026-01-19T05:00:00.000Z',
			'2026-01-26T01:00:00.000Z',
			'2026-02-02T01:00:00.000Z'
		]);
		assert.equal(occurrences[1].title, 'Moved');
		assert.ok(occurrences.every(o => o.recurring));
		assert.equal(new Set(occurrences.map(o => o.id)).size, occurrences.length);
	});

	it('limits occurrences to the requested range', () => {
		const occurrences = CalendarModel.parse(series).occurrences(new Date('2026-01-20T00:00:00Z'), new Date('2026-01-30T00:00:00Z'));
		assert.deepEqual(occurrences.map(o => o.start.toISOString()), ['2026-01-26T01:00:00.000Z']);
	});

	it('shows an exception moved into the range from a later date', () => {
		const model = CalendarModel.parse(ics(
			'BEGIN:VEVENT', 'UID:s', 'DTSTART:20260105T010000Z', 'RRULE:FREQ=WEEKLY;COUNT=10', 'END:VEVENT',
			'BEGIN:VEVENT', 'UID:s', 'RECURRENCE-ID:20260302T010000Z', 'DTSTART:20260110T010000Z', 'SUMMARY:Early', 'END:VEVENT'));
		const occurrences = model.occurrences(new Date('2026-01-09T00:00:00Z'), new Date('2026-01-11T00:00:00Z'));
		assert.deepEqual(occurrences.map(o => o.title), ['Early']);
	});

	it('expands an endless rule without hanging', () => {
		const model = CalendarModel.parse(ics('BEGIN:VEVENT', 'UID:d', 'DTSTART:20000101T000000Z', 'RRULE:FREQ=DAILY', 'END:VEVENT'));
		assert.equal(model.occurrences(new Date('2026-01-01T00:00:00Z'), new Date('2026-01-08T00:00:00Z')).length, 7);
	});

	it('refuses to move a recurring event, which would move the whole series', () => {
		const model = CalendarModel.parse(series);
		const key = model.occurrences(WIDE_START, WIDE_END)[0].key;
		assert.throws(() => model.updateTimes(key, { allDay: false, start: new Date(), end: null }));
		assert.match(model.toString(), /RRULE:FREQ=WEEKLY;COUNT=5/);
	});

	it('edits the fields of an exception without touching the series', () => {
		const model = CalendarModel.parse(series);
		const exception = model.occurrences(WIDE_START, WIDE_END)[1];
		model.updateFields(exception.key, { title: 'Renamed', location: '', description: '' });
		const out = model.toString();
		assert.match(out, /SUMMARY:Renamed/);
		assert.match(out, /SUMMARY:Weekly/);
	});

	it('deletes the master and its exceptions together', () => {
		const model = CalendarModel.parse(series + '');
		const key = model.occurrences(WIDE_START, WIDE_END)[0].key;
		model.deleteEvent(key);
		assert.doesNotMatch(model.toString(), /BEGIN:VEVENT/);
	});
});

describe('adding and deleting', () => {
	it('adds an event with a UID and DTSTAMP to an empty document', () => {
		const model = CalendarModel.parse('');
		const key = model.addEvent({ title: 'Lunch', location: 'Cafe', description: 'With Ann' },
			{ allDay: false, start: new Date('2026-07-10T03:00:00Z'), end: new Date('2026-07-10T04:00:00Z') });
		const out = model.toString();
		assert.match(out, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\nPRODID:/);
		assert.match(out, /UID:[^\r\n]+@vscode-ical-editor/);
		assert.match(out, /DTSTAMP:\d{8}T\d{6}Z/);
		assert.match(out, /DTSTART:20260710T030000Z/);
		assert.equal(model.getEvent(key).title, 'Lunch');
		// The text the model writes can be read back.
		assert.equal(CalendarModel.parse(out).occurrences(WIDE_START, WIDE_END).length, 1);
	});

	it('deletes only the chosen event', () => {
		const model = CalendarModel.parse(ics(
			'BEGIN:VEVENT', 'UID:a', 'DTSTART:20260710T000000Z', 'END:VEVENT',
			'BEGIN:VEVENT', 'UID:b', 'DTSTART:20260711T000000Z', 'END:VEVENT'));
		model.deleteEvent(model.occurrences(WIDE_START, WIDE_END)[0].key);
		const out = model.toString();
		assert.doesNotMatch(out, /UID:a/);
		assert.match(out, /UID:b/);
	});
});
