// 2026-12-30 Dmitrii Fediuk https://github.com/dmitrii-fediuk
// "Relocate runtime Folders state out of Git repository into meta data directory":
// https://github.com/dmitry-ai/antigravity-addons/issues/104
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {writeFileAtomic} = require('../Upgrade/process-io');
const {createTempDir} = require('../Upgrade/test-helpers');
const {FoldersStore} = require('./cdp-runtime');
const manager = require('./folders-manager');
// 2026-12-30
// "Relocate runtime Folders state out of Git repository into meta data directory":
// https://github.com/dmitry-ai/antigravity-addons/issues/104
// 2027-01-02 "Remove transitional V1/V2 path fallbacks in Antigravity Addons":
// https://github.com/dmitry-ai/antigravity-addons/issues/107
test('t01', context => {
	const root = createTempDir(context, 'ag-folders-meta-');
	const codeFolders = path.join(root, 'Ⰿ', '≻', '♕', '⛯', 'Folders');
	const wtFolders = path.join(root, 'ꘖ', '♺', 'worktrees', 'wt1', 'Folders');
	fs.mkdirSync(codeFolders, {recursive: true});
	fs.mkdirSync(wtFolders, {recursive: true});
	const expected = path.join(root, 'ꘖ', 'Ⰿ', '♕', 'folders.json').replace(/\\/g, '/');
	assert.equal(expected, manager.resolveDefaultConfigPath(codeFolders));
	assert.equal(expected, manager.resolveDefaultConfigPath(wtFolders));
});
test('t02', context => {
	const root = createTempDir(context, 'ag-folders-mig-');
	const legacy = path.join(root, 'legacy-folders.json');
	const target = path.join(root, 'ꘖ', 'Ⰿ', '♕', 'folders.json');
	const payload = JSON.stringify({folders: [{id: 'f1', name: 'Work', parentId: null}], projectFolderMap: {}});
	fs.writeFileSync(legacy, payload);
	assert.equal(true, manager.ensureMigratedConfig(target, legacy));
	assert.equal(payload, fs.readFileSync(target, 'utf8'));
	fs.writeFileSync(legacy, '{"folders":[],"projectFolderMap":{}}');
	assert.equal(false, manager.ensureMigratedConfig(target, legacy));
	assert.equal(payload, fs.readFileSync(target, 'utf8'));
});
test('t03', context => {
	const root = createTempDir(context, 'ag-folders-bak-');
	const file = path.join(root, 'folders.json');
	const first = {folders: [{id: 'f1', name: 'First', parentId: null}], projectFolderMap: {}};
	const second = {folders: [{id: 'f1', name: 'Second', parentId: null}], projectFolderMap: {}};
	manager.persistConfig(file, first);
	manager.persistConfig(file, second);
	assert.equal(true, fs.existsSync(file + '.bak'));
	fs.writeFileSync(file, Buffer.alloc(64, 0));
	const recovered = manager.readRawConfigWithBackup(file);
	assert.equal('First', recovered.data.folders[0].name);
});
test('t04', context => {
	const root = createTempDir(context, 'ag-folders-store-');
	const file = path.join(root, 'folders.json');
	const first = {folders: [{id: 'f1', name: 'Saved', parentId: null}], projectFolderMap: {}};
	const second = {folders: [{id: 'f1', name: 'Updated', parentId: null}], projectFolderMap: {}};
	manager.persistConfig(file, first);
	manager.persistConfig(file, second);
	fs.writeFileSync(file, Buffer.alloc(64, 0));
	const store = new FoldersStore(file);
	context.after(() => store.dispose());
	assert.equal(null, store.error);
	assert.equal('Saved', store.data.folders[0].name);
});
test('t05', context => {
	const root = createTempDir(context, 'ag-folders-cli-');
	const file = path.join(root, 'folders.json');
	const cli = new manager.FoldersCliManager({configPath: file, logger: {error() {}, log() {}, warn() {}}});
	cli.addFolder('Alpha');
	cli.addFolder('Beta');
	fs.writeFileSync(file, Buffer.alloc(64, 0));
	const created = cli.addFolder('Gamma');
	assert.equal('Gamma', created.name);
	assert.equal(true, cli.readConfig().folders.some(f => 'Gamma' === f.name));
});
test('t06', context => {
	const root = createTempDir(context, 'ag-folders-cold-');
	const legacy = path.join(root, 'legacy-folders.json');
	const file = path.join(root, 'ꘖ', 'Ⰿ', '♕', 'folders.json');
	fs.writeFileSync(legacy, JSON.stringify({folders: [{id: 'old', name: 'Stale', parentId: null}], projectFolderMap: {}}));
	manager.persistConfig(file, {folders: [{id: 'f1', name: 'Fresh', parentId: null}], projectFolderMap: {}});
	manager.persistConfig(file, {folders: [{id: 'f1', name: 'Latest', parentId: null}], projectFolderMap: {}});
	fs.rmSync(file);
	assert.equal(false, manager.ensureMigratedConfig(file, legacy));
	fs.writeFileSync(file, '{"folders":[');
	const store = new FoldersStore(file);
	context.after(() => store.dispose());
	assert.equal(null, store.error);
	assert.equal('Fresh', store.data.folders[0].name);
});
test('t07', context => {
	const root = createTempDir(context, 'ag-folders-bak-guard-');
	const file = path.join(root, 'folders.json');
	manager.persistConfig(file, {folders: [{id: 'f1', name: 'Good', parentId: null}], projectFolderMap: {}});
	manager.persistConfig(file, {folders: [{id: 'f1', name: 'Good2', parentId: null}], projectFolderMap: {}});
	fs.writeFileSync(file, '{');
	manager.persistConfig(file, {folders: [{id: 'f1', name: 'Good3', parentId: null}], projectFolderMap: {}});
	assert.equal('Good', JSON.parse(fs.readFileSync(file + '.bak', 'utf8')).folders[0].name);
});
// 2027-01-02
// "Resolve V3 folders.json and runtime-snapshots paths in Antigravity Addons":
// https://github.com/dmitry-ai/antigravity-addons/issues/106
test('t08', context => {
	const root = createTempDir(context, 'ag-folders-v3-');
	const codeFolders = path.join(root, 'Ⰿ', '≻', '♕', '⛯', 'Folders');
	const wtFolders = path.join(root, 'ꘖ', '♺', 'worktrees', 'wt1', 'Folders');
	const trackedDir = path.join(root, 'ꘖ', 'Ⰿ', '♕');
	fs.mkdirSync(codeFolders, {recursive: true});
	fs.mkdirSync(wtFolders, {recursive: true});
	fs.mkdirSync(trackedDir, {recursive: true});
	writeFileAtomic(path.join(trackedDir, '.v3-layout.json'), '{"version":3}\n');
	const expected = path.join(trackedDir, 'folders.json').replace(/\\/g, '/');
	assert.equal(expected, manager.resolveDefaultConfigPath(codeFolders));
	assert.equal(expected, manager.resolveDefaultConfigPath(wtFolders));
});