import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { escapeHtml, jsonForScript, withLineEndings } from '../htmlUtils';

describe('htmlUtils', () => {
	it('escapes HTML special characters', () => {
		assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
	});

	it('produces JSON that cannot end the script element', () => {
		const json = jsonForScript({ s: '</script><!-- & \u2028' });
		assert.doesNotMatch(json, /<|>|&|\u2028/);
		assert.deepEqual(JSON.parse(json), { s: '</script><!-- & \u2028' });
	});

	it('converts line endings both ways', () => {
		assert.equal(withLineEndings('a\r\nb\nc', true), 'a\r\nb\r\nc');
		assert.equal(withLineEndings('a\r\nb\nc', false), 'a\nb\nc');
	});
});
