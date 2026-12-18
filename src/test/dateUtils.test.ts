// A zone with daylight saving time, so day arithmetic is tested across the change.
process.env.TZ = 'America/New_York';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CalendarModel } from '../webview/calendarModel';
import {
	addDays,
	exclusiveEndToInclusive,
	inclusiveEndToExclusive,
	parseDateInputValue,
	parseDateTimeInputValue,
	toDateInputValue,
	toDateTimeInputValue
} from '../webview/dateUtils';

describe('dateUtils across daylight saving time', () => {
	it('subtracts a day from the day after the clocks change', () => {
		// Before: "end - 86400000" on 2026-03-09 00:00 gave 2026-03-07 23:00, so the
		// form showed the wrong last day for all-day events over the change.
		const exclusiveEnd = new Date(2026, 2, 9);
		assert.equal(toDateInputValue(exclusiveEndToInclusive(new Date(2026, 2, 7), exclusiveEnd)), '2026-03-08');
	});

	it('adds a day across the change and keeps local midnight', () => {
		const next = addDays(new Date(2026, 2, 8), 1);
		assert.equal(next.getHours(), 0);
		assert.equal(toDateInputValue(next), '2026-03-09');
		assert.equal(toDateInputValue(inclusiveEndToExclusive(new Date(2026, 10, 1))), '2026-11-02');
	});

	it('treats a missing all-day end as a single day', () => {
		assert.equal(toDateInputValue(exclusiveEndToInclusive(new Date(2026, 2, 8), null)), '2026-03-08');
	});
});

describe('form values', () => {
	it('formats local dates and times', () => {
		const date = new Date(2026, 0, 2, 3, 4, 5);
		assert.equal(toDateInputValue(date), '2026-01-02');
		assert.equal(toDateTimeInputValue(date), '2026-01-02T03:04');
	});

	it('parses form values as local time', () => {
		assert.deepEqual(parseDateInputValue('2026-03-08'), new Date(2026, 2, 8));
		assert.deepEqual(parseDateTimeInputValue('2026-03-08T09:30'), new Date(2026, 2, 8, 9, 30));
	});

	it('rejects empty and impossible values instead of rolling them over', () => {
		assert.equal(parseDateInputValue(''), null);
		assert.equal(parseDateInputValue('2026-02-31'), null);
		assert.equal(parseDateTimeInputValue('2026-01-01T24:00'), null);
		assert.equal(parseDateTimeInputValue('2026-01-01'), null);
	});
});

describe('all-day events across daylight saving time', () => {
	it('keeps the dates the user picked', () => {
		const model = CalendarModel.parse('');
		const key = model.addEvent({ title: 'Trip', location: '', description: '' },
			{ allDay: true, start: new Date(2026, 2, 7), end: inclusiveEndToExclusive(new Date(2026, 2, 9)) });
		const out = model.toString();
		assert.match(out, /DTSTART;VALUE=DATE:20260307/);
		assert.match(out, /DTEND;VALUE=DATE:20260310/);
		const details = model.getEvent(key);
		assert.equal(toDateInputValue(exclusiveEndToInclusive(details.start, details.end)), '2026-03-09');
	});
});
