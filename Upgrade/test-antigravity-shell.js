// 2026-12-13 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const test = require('node:test');
const assert = require('node:assert/strict');
const {isCandidateTarget, isShell} = require('./antigravity-shell');
// 2026-12-13 "Accept http loopback scheme of Antigravity 2.40 in shell detection": https://github.com/dmitry-ai/antigravity-addons/issues/79
test('Application page is a candidate on the loopback server regardless of http or https scheme', () => {
	assert.equal(isCandidateTarget({type: 'page', url: 'http://127.0.0.1:33995/c/7d56492f?project=4a3457ee'}), true);
	assert.equal(isCandidateTarget({type: 'page', url: 'https://127.0.0.1:33995/c/7d56492f?project=4a3457ee'}), true);
	assert.equal(isCandidateTarget({type: 'page', url: 'http://localhost:2890/'}), true);
});
// 2026-12-13 "Accept http loopback scheme of Antigravity 2.40 in shell detection": https://github.com/dmitry-ai/antigravity-addons/issues/79
test('Candidate filter still rejects foreign hosts, other schemes, missing ports, and non-page targets', () => {
	assert.equal(isCandidateTarget({type: 'page', url: 'http://example.com:33995/'}), false);
	assert.equal(isCandidateTarget({type: 'page', url: 'http://127.0.0.1/'}), false);
	assert.equal(isCandidateTarget({type: 'page', url: 'ftp://127.0.0.1:33995/'}), false);
	assert.equal(isCandidateTarget({type: 'page', url: 'data:text/html,<body></body>'}), false);
	assert.equal(isCandidateTarget({type: 'service_worker', url: 'http://127.0.0.1:33995/'}), false);
});
// 2026-12-13 "Accept http loopback scheme of Antigravity 2.40 in shell detection": https://github.com/dmitry-ai/antigravity-addons/issues/79
test('Shell probe is verified for http and https loopback origins only', () => {
	const probe = origin => ({product: 'antigravity', csrf: 'string', ready: 'complete', origin, appRoot: true, nativeStorage: 'function'});
	assert.equal(isShell(probe('http://127.0.0.1:33995')), true);
	assert.equal(isShell(probe('https://127.0.0.1:12345')), true);
	assert.equal(isShell(probe('http://localhost:2890')), true);
	assert.equal(isShell(probe('http://example.com:33995')), false);
	assert.equal(isShell(probe('ftp://127.0.0.1:33995')), false);
	assert.equal(isShell({...probe('http://127.0.0.1:33995'), ready: 'loading'}), false);
});
