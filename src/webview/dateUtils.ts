/**
 * Date helpers for the webview form. Every function works on local calendar
 * fields (year, month, day, hours, minutes) instead of adding milliseconds, so
 * results stay correct on days when daylight saving time starts or ends.
 */

function pad(value: number, length = 2): string {
	return String(value).padStart(length, '0');
}

/** Value for an <input type="date">: "YYYY-MM-DD" in local time. */
export function toDateInputValue(date: Date): string {
	return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Value for an <input type="datetime-local">: "YYYY-MM-DDTHH:mm" in local time. */
export function toDateTimeInputValue(date: Date): string {
	return `${toDateInputValue(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function validDate(date: Date, year: number, month: number, day: number): Date | null {
	// Rejects values such as 2026-02-31 that Date would silently roll over.
	if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
		return null;
	}
	return date;
}

/** Parses "YYYY-MM-DD" as local midnight. Returns null for anything else. */
export function parseDateInputValue(value: string): Date | null {
	const match = DATE_PATTERN.exec(value);
	if (!match) {
		return null;
	}
	const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
	return validDate(new Date(year, month - 1, day), year, month, day);
}

/** Parses "YYYY-MM-DDTHH:mm[:ss]" as local time. Returns null for anything else. */
export function parseDateTimeInputValue(value: string): Date | null {
	const match = DATE_TIME_PATTERN.exec(value);
	if (!match) {
		return null;
	}
	const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
	const [hours, minutes, seconds] = [Number(match[4]), Number(match[5]), Number(match[6] ?? 0)];
	if (hours > 23 || minutes > 59 || seconds > 59) {
		return null;
	}
	return validDate(new Date(year, month - 1, day, hours, minutes, seconds), year, month, day);
}

/** Adds whole calendar days, keeping the local time of day. */
export function addDays(date: Date, days: number): Date {
	const result = new Date(date.getTime());
	result.setDate(result.getDate() + days);
	return result;
}

/** Local midnight of the same calendar day. */
export function startOfDay(date: Date): Date {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * All-day events store an exclusive end (the day after the last day), while the
 * form shows the last day itself. These two functions convert between them.
 */
export function exclusiveEndToInclusive(start: Date, exclusiveEnd: Date | null): Date {
	if (!exclusiveEnd) {
		return startOfDay(start);
	}
	const inclusive = addDays(startOfDay(exclusiveEnd), -1);
	return inclusive < startOfDay(start) ? startOfDay(start) : inclusive;
}

export function inclusiveEndToExclusive(inclusiveEnd: Date): Date {
	return addDays(startOfDay(inclusiveEnd), 1);
}
