// 2026-12-30 Dmitrii Fediuk https://github.com/dmitrii-fediuk
// "Enforce fsync-by-default atomic writes and LKG boot recovery in Antigravity Addons":
// https://github.com/dmitry-ai/antigravity-addons/issues/103
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {writeFileAtomic} = require('../Upgrade/process-io');
const {readProfiles, resolvePathsVariables} = require('../Upgrade/profiles');
const {createTempDir} = require('../Upgrade/test-helpers');
const {launch} = require('./launcher');
const {ProfileRepository} = require('./profile-manager');
test('t01', context => {
	const dir = createTempDir(context, 'ag-atomic-');
	const target = path.join(dir, 'state.json');
	let synced = 0;
	const proxyFs = {...fs, fsyncSync: fd => {synced += 1; return fs.fsyncSync(fd);}};
	writeFileAtomic(target, '{"v":1}\n', {fs: proxyFs});
	assert.equal(1, synced);
	writeFileAtomic(target, '{"v":2}\n', {backup: true, fs: proxyFs});
	assert.equal(3, synced);
	assert.equal('{"v":1}\n', fs.readFileSync(target + '.bak', 'utf8'));
	assert.equal('{"v":2}\n', fs.readFileSync(target, 'utf8'));
});
// 2027-01-02 "Remove transitional V1/V2 path fallbacks in Antigravity Addons":
// https://github.com/dmitry-ai/antigravity-addons/issues/107
test('t02', context => {
	const root = createTempDir(context, 'ag-lkg-');
	const harnessRoot = path.join(root, 'harness');
	const regFile = path.join(harnessRoot, 'Ⰿ', '≻', '♕', '⛯', 'paths.json');
	const relFile = path.join(harnessRoot, 'ꘖ', 'Ⰿ', '♙', 'runtime-snapshots', 'releases', 'abc123', 'paths.json');
	const ptrFile = path.join(harnessRoot, 'ꘖ', 'Ⰿ', '♙', 'runtime-snapshots', 'current.json');
	fs.mkdirSync(path.dirname(regFile), {recursive: true});
	fs.mkdirSync(path.dirname(relFile), {recursive: true});
	writeFileAtomic(regFile, Buffer.alloc(128, 0));
	writeFileAtomic(relFile, JSON.stringify({variables: {SKILLS_ROOT: 'C:/skills'}}));
	writeFileAtomic(ptrFile, JSON.stringify({current: 'abc123'}));
	const vars = resolvePathsVariables({pathsRegistry: regFile});
	assert.equal('C:/skills', vars.SKILLS_ROOT);
});
test('t03', context => {
	const dir = createTempDir(context, 'ag-prof-');
	const file = path.join(dir, 'profiles.json');
	const base = {schemaVersion: 1, skillsRoot: dir, profiles: [{id: 'A0', userData: 'Antigravity'}]};
	fs.writeFileSync(file, JSON.stringify(base));
	const repo = new ProfileRepository(file);
	repo.save(base);
	assert.equal(true, fs.existsSync(file + '.bak'));
	fs.writeFileSync(file, Buffer.alloc(64, 0));
	const loaded = readProfiles({filename: file, roaming: dir});
	assert.equal(1, loaded.length);
	assert.equal('A0', loaded[0].id);
});
test('t04', async context => {
	const dir = createTempDir(context, 'ag-boot-');
	const bad = path.join(dir, 'profiles.json');
	const bootLog = path.join(dir, 'boot-crash.log');
	fs.writeFileSync(bad, Buffer.alloc(32, 0));
	await assert.rejects(() => launch('A0', [], {bootLogFile: bootLog, profilesFile: bad, roaming: dir}));
	assert.equal(true, fs.existsSync(bootLog));
	assert.match(fs.readFileSync(bootLog, 'utf8'), /ERROR:/);
});
// 2027-01-02
// "Resolve V3 folders.json and runtime-snapshots paths in Antigravity Addons":
// https://github.com/dmitry-ai/antigravity-addons/issues/106
test('t05', context => {
	const root = createTempDir(context, 'ag-lkg-v3-');
	const harnessRoot = path.join(root, 'harness');
	const regFile = path.join(harnessRoot, 'Ⰿ', '≻', '♕', '⛯', 'paths.json');
	const relFile = path.join(harnessRoot, 'ꘖ', 'Ⰿ', '♙', 'runtime-snapshots', 'releases', 'v3rev', 'paths.json');
	const ptrFile = path.join(harnessRoot, 'ꘖ', 'Ⰿ', '♙', 'runtime-snapshots', 'current.json');
	fs.mkdirSync(path.dirname(regFile), {recursive: true});
	fs.mkdirSync(path.dirname(relFile), {recursive: true});
	writeFileAtomic(regFile, Buffer.alloc(128, 0));
	writeFileAtomic(relFile, JSON.stringify({variables: {SKILLS_ROOT: 'C:/skills-v3'}}));
	writeFileAtomic(ptrFile, JSON.stringify({current: 'v3rev'}));
	const vars = resolvePathsVariables({pathsRegistry: regFile});
	assert.equal('C:/skills-v3', vars.SKILLS_ROOT);
});
// 2027-01-02 "Remove transitional V1/V2 path fallbacks in Antigravity Addons":
// https://github.com/dmitry-ai/antigravity-addons/issues/107
test('t06', context => {
	const root = createTempDir(context, 'ag-lkg-no-v2-');
	const harnessRoot = path.join(root, 'harness');
	const regFile = path.join(harnessRoot, 'Ⰿ', '≻', '♕', '⛯', 'paths.json');
	const relFile = path.join(harnessRoot, 'ꘖ', 'data', 'runtime-snapshots', 'releases', 'old', 'paths.json');
	fs.mkdirSync(path.dirname(regFile), {recursive: true});
	fs.mkdirSync(path.dirname(relFile), {recursive: true});
	writeFileAtomic(regFile, Buffer.alloc(128, 0));
	writeFileAtomic(relFile, JSON.stringify({variables: {SKILLS_ROOT: 'C:/old'}}));
	assert.throws(() => resolvePathsVariables({pathsRegistry: regFile}));
});