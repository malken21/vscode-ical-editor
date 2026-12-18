import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

// npm runs the tests from the repository root.
const root = process.cwd();

function readJson(path: string): Record<string, string> {
	return JSON.parse(readFileSync(join(root, path), 'utf8')) as Record<string, string>;
}

function sourceFiles(dir: string): string[] {
	return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
		const path = `${dir}/${entry.name}`;
		if (entry.isDirectory()) {
			return entry.name === 'test' ? [] : sourceFiles(path);
		}
		return path.endsWith('.ts') ? [path] : [];
	});
}

/** Every string passed to vscode.l10n.t() in the source. */
function messagesInSource(): Set<string> {
	const messages = new Set<string>();
	for (const file of sourceFiles('src')) {
		const text = readFileSync(join(root, file), 'utf8');
		for (const match of text.matchAll(/l10n\.t\(\s*'((?:[^'\\]|\\.)*)'\s*\)/g)) {
			messages.add(match[1].replace(/\\'/g, '\''));
		}
		assert.doesNotMatch(text, /l10n\.t\(\s*[^'\s)]/, `${file}: l10n.t() must be called with a string literal`);
	}
	return messages;
}

describe('localization', () => {
	// Collected lazily so that a failure is reported by a test, not while the suite is built.
	let cached: Set<string> | undefined;
	const sourceMessages = () => (cached ??= messagesInSource());
	const bundles = readdirSync(join(root, 'l10n')).filter(name => /^bundle\.l10n(\.[a-z-]+)?\.json$/.test(name));

	it('finds the messages', () => {
		assert.ok(sourceMessages().size > 10);
		assert.ok(bundles.includes('bundle.l10n.json'));
	});

	for (const bundle of bundles) {
		it(`${bundle} has exactly the messages used in the source`, () => {
			// Before: the code passed keys such as 'deleteEventConfirm', which VS Code
			// shows as is in English, and 'displayName' was missing from every bundle.
			const messages = sourceMessages();
			const keys = new Set(Object.keys(readJson(`l10n/${bundle}`)));
			assert.deepEqual([...messages].filter(m => !keys.has(m)), [], 'missing');
			assert.deepEqual([...keys].filter(k => !messages.has(k)), [], 'unused');
		});
	}

	it('bundle.l10n.json maps every message to itself', () => {
		for (const [key, value] of Object.entries(readJson('l10n/bundle.l10n.json'))) {
			assert.equal(value, key);
		}
	});

	it('every %placeholder% in package.json is in every package.nls file', () => {
		const placeholders = new Set([...readFileSync(join(root, 'package.json'), 'utf8').matchAll(/"%([^%"]+)%"/g)].map(m => m[1]));
		const nlsFiles = readdirSync(root).filter(name => /^package\.nls(\.[a-z-]+)?\.json$/.test(name));
		assert.ok(nlsFiles.includes('package.nls.json'));
		for (const file of nlsFiles) {
			const keys = Object.keys(readJson(file));
			for (const placeholder of placeholders) {
				assert.ok(keys.includes(placeholder), `${file} lacks ${placeholder}`);
			}
		}
	});
});
