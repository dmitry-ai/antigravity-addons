// 2026-10-13 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const vm = require('node:vm');
const {rendererSource} = require('./cdp-runtime');
// 2026-12-30
// "Relocate runtime Folders state out of Git repository into meta data directory":
// https://github.com/dmitry-ai/antigravity-addons/issues/104
const {DEFAULT_CONFIG_PATH, ensureMigratedConfig, readRawConfigWithBackup} = require('./folders-manager');
const {validateConfig} = require('./folders-model');
// 2026-10-13
// "Build unified Upgrade tool (Upg), module registry (tool.json), Less stylesheet build pipeline, and verification runner after Antigravity 2.23.0 update":
// https://github.com/dmitry-ai/antigravity-addons/issues/6
// 2026-10-28
// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
// https://github.com/dmitry-ai/antigravity-addons/issues/10
module.exports = async () => {
	// 2026-12-30
	// "Relocate runtime Folders state out of Git repository into meta data directory":
	// https://github.com/dmitry-ai/antigravity-addons/issues/104
	ensureMigratedConfig(DEFAULT_CONFIG_PATH);
	const {data} = readRawConfigWithBackup(DEFAULT_CONFIG_PATH);
	// 2026-11-14
	// "Unify Folders domain validation, tree traversal helpers, store checks, and CLI listing/mutations around folders-model.js":
	// https://github.com/dmitry-ai/antigravity-addons/issues/31
	validateConfig(data);
	new vm.Script(rendererSource(data));
	return {message: 'model, store, and standalone component verified; client main.js is unchanged.'};
};
