import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DocumentSync } from '../webview/documentSync';

function setup() {
	const sent: { text: string; baseVersion: number }[] = [];
	const sync = new DocumentSync((text, baseVersion) => sent.push({ text, baseVersion }));
	return { sync, sent };
}

describe('DocumentSync', () => {
	it('loads the first update', () => {
		const { sync } = setup();
		assert.equal(sync.ready, false);
		assert.equal(sync.receive('A', 1), true);
		assert.equal(sync.ready, true);
	});

	it('refuses to edit before the document has loaded', () => {
		const { sync } = setup();
		assert.throws(() => sync.submit('B'));
	});

	it('does not reload when its own edit comes back, even with other line endings', () => {
		// Before: every edit came back as an update and the calendar was rebuilt.
		const { sync, sent } = setup();
		sync.receive('A\r\n', 1);
		sync.submit('B\r\n');
		assert.deepEqual(sent, [{ text: 'B\r\n', baseVersion: 1 }]);
		assert.equal(sync.receive('B\n', 2), false);
	});

	it('sends edits made meanwhile as one edit on the new version', () => {
		// Before: a second drag sent before the first landed was based on stale text.
		const { sync, sent } = setup();
		sync.receive('A', 1);
		sync.submit('B');
		sync.submit('C');
		sync.submit('D');
		assert.equal(sent.length, 1);
		assert.equal(sync.receive('B', 2), false);
		assert.deepEqual(sent[1], { text: 'D', baseVersion: 2 });
		assert.equal(sync.receive('D', 3), false);
		assert.equal(sent.length, 2);
	});

	it('reloads and drops queued edits when the document changed elsewhere', () => {
		const { sync, sent } = setup();
		sync.receive('A', 1);
		sync.submit('B');
		sync.submit('C');
		assert.equal(sync.receive('X', 2), true);
		// The refusal of the stale edit repeats the current text: nothing to do.
		assert.equal(sync.receive('X', 2), false);
		sync.submit('Y');
		assert.deepEqual(sent[sent.length - 1], { text: 'Y', baseVersion: 2 });
	});

	it('does not send an edit that changes nothing', () => {
		const { sync, sent } = setup();
		sync.receive('A\r\n', 1);
		sync.submit('A\n');
		assert.equal(sent.length, 0);
	});
});
