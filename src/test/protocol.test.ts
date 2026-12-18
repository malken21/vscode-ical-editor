import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isFromWebviewMessage, isToWebviewMessage, normalizeEol } from '../shared/protocol';

describe('message guards', () => {
	it('accepts well-formed messages from the webview', () => {
		assert.ok(isFromWebviewMessage({ type: 'ready' }));
		assert.ok(isFromWebviewMessage({ type: 'edit', text: '', baseVersion: 3 }));
		assert.ok(isFromWebviewMessage({ type: 'deleteRequest', eventKey: '0:a', recurring: false }));
	});

	it('rejects malformed messages from the webview', () => {
		for (const value of [null, 'ready', {}, { type: 'update', text: '' }, { type: 'edit', text: 1, baseVersion: 1 },
			{ type: 'edit', text: '', baseVersion: 1.5 }, { type: 'deleteRequest', eventKey: 1, recurring: false }]) {
			assert.equal(isFromWebviewMessage(value), false, JSON.stringify(value));
		}
	});

	it('checks messages to the webview', () => {
		assert.ok(isToWebviewMessage({ type: 'update', text: 'x', version: 1 }));
		assert.ok(isToWebviewMessage({ type: 'deleteConfirmed', eventKey: 'k' }));
		assert.equal(isToWebviewMessage({ type: 'update', text: 'x' }), false);
		assert.equal(isToWebviewMessage({ type: 'deleteConfirm' }), false);
	});

	it('normalizes line endings', () => {
		assert.equal(normalizeEol('a\r\nb\rc\n'), 'a\nb\nc\n');
	});
});
