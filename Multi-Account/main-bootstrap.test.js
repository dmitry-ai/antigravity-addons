// 2026-12-13 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const test = require('node:test');
const assert = require('node:assert/strict');
const {listManagedWindows} = require('./main-bootstrap');
// 2026-12-13 "Accept http loopback scheme of Antigravity 2.40 in shell detection": https://github.com/dmitry-ai/antigravity-addons/issues/79
test('Managed windows include loopback application windows served over http or https and skip foreign pages', () => {
	const windowAt = url => ({webContents: {getURL: () => url}});
	const http = windowAt('http://127.0.0.1:33995/c/7d56492f');
	const https = windowAt('https://localhost:2890/');
	const foreign = windowAt('http://example.com:33995/');
	const blank = windowAt('data:text/html,<body></body>');
	const listed = listManagedWindows({appRequire: null, BaseWindow: null, BrowserWindow: null, windowIdentity: {allWindows: () => [http, https, foreign, blank]}});
	assert.deepEqual(listed, [http, https]);
});
