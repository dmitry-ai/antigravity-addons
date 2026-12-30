// 2026-10-28 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createMockDocument, createTempDir, encodeConnectFrame} = require('../Upgrade/test-helpers');
const model = require('./folders-model');
const createAdapter = require('./antigravity-adapter');
const {AntigravityAdapter, ConnectSummaryStream} = createAdapter;
const manager = require('./folders-manager');
const createFoldersRuntime = require('./cdp-runtime');
const {FoldersStore} = createFoldersRuntime;
const {FoldersView, createReadConfig} = require('./folders-client');
/**
 * @used-by {@link import('./architecture.test.js')}
 * @used-by {@link scratch}
 */
const config = () => ({
	folders: [
		{id: 'root', name: 'Work', parentId: null},
		{id: 'ten', name: '10', parentId: 'root'},
		{id: 'two', name: '2', parentId: 'root'},
		{id: 'empty', name: 'Empty', parentId: null}
	],
	projectFolderMap: {p1: 'two', p2: 'two'},
	futureMetadata: {preserve: true}
});
const projects = [
	{id: 'p2', name: 'Project 10', newField: {}},
	{id: 'p1', name: 'Project 2'},
	{id: 'p3', name: 'Unassigned'}
];
/**
 * @used-by {@link import('./architecture.test.js')}
 */
const summary = (projectId, title = 'Conversation') => ({annotations: {title}, trajectoryMetadata: {projectId}, status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-10-28T10:00:00Z'});
// 2026-11-14
// "Unify temporary directory fixtures and CDP/Electron/Connect-RPC test mocks across Upgrade, Multi-Account, and Folders":
// https://github.com/dmitry-ai/antigravity-addons/issues/37
/**
 * @used-by {@link import('./architecture.test.js')}
 */
const scratch = context => {
	const directory = createTempDir(context, 'antigravity-folders-');
	const filename = path.join(directory, 'folders.json');
	fs.writeFileSync(filename, JSON.stringify(config()));
	return {directory, filename};
};
// 2026-10-28
// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
// https://github.com/dmitry-ai/antigravity-addons/issues/10
test('The independent model sorts nested folders and projects and preserves conversation identities', () => {
	const data = config();
	const before = JSON.stringify(data);
	const rows = model.buildRows({
		data,
		projects,
		summaries: new Map([['c1', summary('p1')], ['standalone', summary(null)]])
	});
	assert.deepEqual(rows.filter(row => 'folder' === row.kind).map(row => row.id), ['empty', 'root', 'two', 'ten']);
	assert.deepEqual(rows.filter(row => 'project' === row.kind).map(row => row.id), ['p1', 'p2', 'p3']);
	assert.equal(rows.find(row => 'c1' === row.id).depth, 3);
	assert.equal(rows.find(row => 'c1' === row.id).projectId, 'p1');
	assert.equal(rows.some(row => 'empty' === row.kind && 'root' === row.folderId), false);
	assert.equal(rows.some(row => 'empty' === row.kind && 'empty' === row.folderId), true);
	assert.equal(JSON.stringify(data), before);
});
test('Collapsed parents never leak assigned projects, subfolders, or conversations to the root', () => {
	const rows = model.buildRows({
		data: config(),
		projects,
		summaries: new Map([['c1', summary('p1')]]),
		collapsed: new Set(['folder:root'])
	});
	assert.equal(rows.some(row => ['two', 'ten', 'p1', 'p2', 'c1'].includes(row.id)), false);
	assert.equal(rows.some(row => 'p3' === row.id), true);
});
// 2026-10-28
// "Implement same-user isolated profile A6 with headless file-based token storage, OAuth callback bridge, window-identity badge icon, and sidebar section filters":
// https://github.com/dmitry-ai/antigravity-addons/issues/12
test('Hiding Outside of Project changes only visible rows and preserves conversations and exact project identities', () => {
	const data = config();
	const nativeProjects = [
		...projects,
		{id: 'outside-of-project', name: 'Outside of Project'},
		{id: 'ordinary', name: 'Outside of Project'}
	];
	const summaries = new Map([
		['outside-chat', summary('outside-of-project')],
		['kept-chat', summary('p1')],
		['pinned-outside', {...summary('outside-of-project'), annotations: {pinned: true}}]
	]);
	const before = structuredClone({data, projects: nativeProjects, summaries});
	const options = {data, projects: nativeProjects, summaries};
	const visible = model.buildRows(options);
	const hidden = model.buildRows({...options, hideOutsideProject: true});
	assert.ok(visible.some(row => 'outside-of-project' === row.id));
	assert.ok(visible.some(row => 'outside-chat' === row.id));
	assert.equal(hidden.some(row => 'outside-of-project' === row.id || 'outside-chat' === row.id), false);
	assert.ok(hidden.some(row => 'ordinary' === row.id));
	assert.ok(hidden.some(row => 'kept-chat' === row.id));
	assert.ok(hidden.some(row => 'pinned-outside' === row.id));
	assert.equal(hidden.length, visible.length - 2);
	assert.deepEqual({data, projects: nativeProjects, summaries}, before);
});
test('Hiding the standalone Conversations section preserves its source summaries and project chats', () => {
	const summaries = new Map([
		['no-project', summary(null)],
		['missing-project', summary('missing')],
		['project-chat', summary('p1')]
	]);
	const before = structuredClone(summaries);
	const options = {data: config(), projects, summaries};
	const visible = model.buildRows(options);
	const hidden = model.buildRows({...options, hideStandaloneConversations: true});
	assert.ok(visible.some(row => 'standalone' === row.key));
	assert.equal(hidden.some(row => 'standalone' === row.key || 'no-project' === row.id || 'missing-project' === row.id), false);
	assert.ok(hidden.some(row => 'project-chat' === row.id));
	assert.equal(hidden.length, visible.length - 3);
	assert.deepEqual(summaries, before);
});
test('Folder mutations validate cycles and sibling names, promote children, and preserve unknown metadata', () => {
	const original = config();
	assert.throws(() => model.applyAction(original, {action: 'move-folder', id: 'root', newParentId: 'two'}), /Cycle/);
	assert.throws(() => model.applyAction(original, {action: 'rename-folder', id: 'ten', newName: '2'}), /collision/);
	assert.throws(() => model.applyAction(original, {action: 'add-folder', name: 'New', parentId: 'missing'}), /not found/);
	let next = model.applyAction(original, {action: 'add-folder', id: 'child', name: 'Child', parentId: 'two'});
	next = model.applyAction(next, {action: 'remove-folder', id: 'two'});
	assert.equal(next.folders.find(folder => 'child' === folder.id).parentId, 'root');
	assert.equal(next.projectFolderMap.p1, 'root');
	assert.deepEqual(next.futureMetadata, original.futureMetadata);
	assert.equal(original.folders.some(folder => 'two' === folder.id), true);
});
test('Assignments use exact opaque IDs, never project labels or positional matches', () => {
	const data = model.applyAction(config(), {action: 'assign-project', projectId: 'Same visible name / provider:new', folderId: 'ten'});
	assert.equal(data.projectFolderMap['Same visible name / provider:new'], 'ten');
	assert.equal(data.projectFolderMap.p1, 'two');
	assert.throws(() => model.applyAction(data, {action: 'assign-project', projectId: 'p4', folderId: 'Work'}), /not found/);
});
test('Conversation updates handle deletion and additive fields; incompatible schemas fail explicitly', () => {
	const first = model.applySummaryUpdate(new Map(), {updates: {c1: {...summary('p1'), future: {value: 1}}}});
	const next = model.applySummaryUpdate(first, {updates: {c2: summary('p2')}, deletes: ['c1'], futureEnvelopeField: true});
	assert.deepEqual([...next.keys()], ['c2']);
	assert.throws(() => model.applySummaryUpdate(next, {updates: []}), /Invalid/);
	assert.throws(() => model.applySummaryUpdate(next, {newProtocol: {items: []}}), /contract changed/);
});
test('Atomic storage rejects stale UI revisions and stale CLI snapshots without overwriting concurrent work', context => {
	const {filename, directory} = scratch(context);
	const store = new FoldersStore(filename);
	context.after(() => store.dispose());
	const snapshot = manager.readConfig(filename);
	const oldRevision = store.revision;
	store.dispatch({action: 'rename-folder', id: 'ten', newName: 'Ten', revision: oldRevision});
	assert.throws(() => store.dispatch({action: 'rename-folder', id: 'two', newName: 'Lost', revision: oldRevision}), /concurrently/);
	snapshot.folders[0].name = 'Stale CLI';
	assert.throws(() => manager.writeConfig(snapshot, filename), /concurrently/);
	assert.equal(manager.readConfig(filename).folders.find(folder => 'ten' === folder.id).name, 'Ten');
	// 2026-12-30
	// "Relocate runtime Folders state out of Git repository into meta data directory":
	// https://github.com/dmitry-ai/antigravity-addons/issues/104
	assert.deepEqual(fs.readdirSync(directory).sort(), ['folders.json', 'folders.json.bak']);
});
test('Invalid external JSON retains the last valid tree and reports an error, then recovers after atomic replacement', async context => {
	const {filename, directory} = scratch(context);
	const store = new FoldersStore(filename);
	context.after(() => store.dispose());
	const before = store.data;
	fs.writeFileSync(filename, '{');
	store.reload();
	assert.equal(store.data, before);
	assert.ok(store.error);
	assert.throws(() => store.dispatch({action: 'remove-folder', id: 'root'}));
	const next = config();
	next.folders[0].name = 'External';
	const temporary = path.join(directory, 'next.json');
	fs.writeFileSync(temporary, JSON.stringify(next));
	fs.renameSync(temporary, filename);
	await new Promise(resolve => setTimeout(resolve, 160));
	assert.equal(store.error, null);
	assert.equal(store.data.folders[0].name, 'External');
});
/**
 * @used-by {@link import('./architecture.test.js')}
 */
const fakeWindow = () => {
	const win = {
		__APP_CONFIG__: {csrfToken: 'fixture-only'},
		location: {href: 'https://127.0.0.1:12345/'},
		history: {pushState(_state, _title, url) { win.lastUrl = url; win.location.href = new URL(url, win.location.href).href; }},
		dispatchEvent(event) { win.lastEvent = event; },
		PopStateEvent: class { constructor(type) { this.type = type; } }
	};
	return win;
};
test('Native API adapter tolerates added DTO fields and uses the declared project endpoints and IDs', async () => {
	const calls = [];
	const win = fakeWindow();
	const native = [projects[1]];
	const adapter = createAdapter({
		window: win,
		model,
		fetch: async (url, options) => {
			calls.push({url, options});
			if (url.endsWith('/CreateProject')) {
				native.push(JSON.parse(options.body).project);
			}
			return Response.json(
				url.endsWith('/ListProjects')
					? {projectIds: native.map(project => project.id), future: {}}
					: url.endsWith('/ReadProjects')
						? {projects: native, future: true}
						: {}
			);
		}
	});
	try {
		assert.equal((await adapter.readProjects())[0].id, 'p1');
		assert.deepEqual(JSON.parse(calls[1].options.body), {ids: ['p1']});
		assert.equal(calls[0].options.headers['x-codeium-csrf-token'], 'fixture-only');
		await adapter.createProject({id: 'exact-new-id', name: 'New', resources: []});
		assert.equal(JSON.parse(calls.find(call => call.url.endsWith('/CreateProject')).options.body).project.id, 'exact-new-id');
		// 2026-11-19
		// "Support Hub 2.33.0 project query parameter in Folders navigation adapter":
		// https://github.com/dmitry-ai/antigravity-addons/issues/54
		adapter.navigate({projectId: 'p1', conversationId: 'c1'});
		assert.equal(win.lastUrl, '/c/c1?project=p1');
		assert.equal(win.lastEvent.type, 'popstate');
		assert.deepEqual(adapter.selection(), {projectId: 'p1', conversationId: 'c1'});
		win.location.href = 'https://127.0.0.1:2890/c/c1?section=legacy-p1';
		assert.deepEqual(adapter.selection(), {projectId: 'legacy-p1', conversationId: 'c1'});
		adapter.navigate({projectId: 'p1', conversationId: 'c1'});
		assert.equal(win.lastUrl, '/c/c1?project=p1');
		// 2026-10-31
		// "Add Project settings action to project context menu in Folders":
		// https://github.com/dmitry-ai/antigravity-addons/issues/17
		adapter.openProjectSettings('p2');
		assert.equal(win.lastUrl, '/c/c1?project=p1&settingsOpen=true&settingsProjectId=p2');
		assert.equal(win.lastEvent.type, 'popstate');
		assert.throws(() => adapter.openProjectSettings(''), /Project id is required/);
	}
	finally {
		adapter.dispose();
	}
});
test('Native API errors and missing records are surfaced instead of reporting an empty successful tree', async () => {
	const adapter = createAdapter({
		window: fakeWindow(),
		model,
		fetch: async url => Response.json(url.endsWith('/ListProjects') ? {projectIds: ['p1']} : {projects: []})
	});
	await assert.rejects(adapter.readProjects(), /refusing to hide missing projects/);
	adapter.dispose();
	const failed = createAdapter({
		window: fakeWindow(),
		model,
		fetch: async () => new Response('changed', {status: 404})
	});
	await assert.rejects(failed.createProject({id: 'p-new', name: 'New'}), /HTTP 404/);
	failed.dispose();
});
test('Live conversation stream decodes fragmented/coalesced frames and preserves updates and deletions', async () => {
	const a = encodeConnectFrame({updates: {c1: summary('p1')}});
	const b = encodeConnectFrame({updates: {c2: summary('p1')}, deletes: ['c1']});
	const frames = new Uint8Array(a.length + b.length);
	frames.set(a);
	frames.set(b, a.length);
	let finish;
	const complete = new Promise(resolve => {
		finish = resolve;
	});
	const received = [];
	const adapter = createAdapter({
		window: fakeWindow(),
		model,
		onSummaries: value => {
			received.push([...value.keys()]);
			if (2 === received.length) {
				adapter.dispose();
				finish();
			}
		},
		fetch: async url => {
			let r;
			if (!url.endsWith('/JetboxSubscribeToSummaries')) {
				r = Response.json(url.endsWith('/ListProjects') ? {projectIds: []} : {});
			}
			else {
				r = new Response(
					new ReadableStream({
						start(controller) {
							controller.enqueue(frames.slice(0, 3));
							controller.enqueue(frames.slice(3, 17));
							controller.enqueue(frames.slice(17));
						}
					}),
					{headers: {'content-type': 'application/connect+json'}}
				);
			}
			return r;
		}
	});
	await adapter.start();
	await complete;
	adapter.dispose();
	assert.deepEqual(received, [['c1'], ['c2']]);
});
test('Renaming a running conversation sends an annotation patch without writing or cloning its trajectory summary', async () => {
	const original = {
		...summary('p1'),
		status: 'CASCADE_RUN_STATUS_RUNNING',
		stepCount: 120,
		trajectoryId: 'same-trajectory',
		futureMetadata: {kept: true}
	};
	const calls = [];
	let ready;
	let latest;
	let stream;
	const received = new Promise(resolve => {
		ready = resolve;
	});
	const adapter = createAdapter({
		window: fakeWindow(),
		model,
		onSummaries: value => {
			latest = value;
			ready();
		},
		fetch: async (url, options) => {
			let r;
			calls.push({
				method: url.split('/').at(-1),
				body: 'string' === typeof options.body ? JSON.parse(options.body) : null
			});
			if (url.endsWith('/ListProjects')) {
				r = Response.json({projectIds: []});
			}
			else if (url.endsWith('/JetboxSubscribeToSummaries')) {
				r = new Response(
					new ReadableStream({
						start(controller) {
							stream = controller;
							controller.enqueue(encodeConnectFrame({updates: {c1: original}}));
							options.signal.addEventListener('abort', () => controller.close(), {once: true});
						}
					}),
					{headers: {'content-type': 'application/connect+json'}}
				);
			}
			else if (url.endsWith('/UpdateConversationAnnotations')) {
				stream.enqueue(encodeConnectFrame({updates: {c1: {...original, stepCount: 121}}}));
				await new Promise(resolve => setImmediate(resolve));
				r = Response.json({});
			}
			else {
				throw Error('Unexpected RPC ' + url);
			}
			return r;
		}
	});
	try {
		await adapter.start();
		await received;
		await adapter.updateConversation('c1', {title: '52'});
		assert.deepEqual(calls.find(call => 'UpdateConversationAnnotations' === call.method).body, {
			cascadeIds: ['c1'],
			annotations: {title: '52'},
			mergeAnnotations: true
		});
		assert.equal(calls.some(call => 'JetboxWriteSummary' === call.method), false);
		assert.equal(latest.size, 1);
		assert.equal(latest.get('c1').trajectoryId, 'same-trajectory');
		assert.equal(latest.get('c1').stepCount, 121);
		assert.equal(latest.get('c1').status, 'CASCADE_RUN_STATUS_RUNNING');
		assert.deepEqual(latest.get('c1').futureMetadata, {kept: true});
		assert.equal(latest.get('c1').annotations.title, '52');
	}
	finally {
		adapter.dispose();
	}
});
test('Subagent snapshots do not appear as duplicate root conversations in the project list', () => {
	const root = {...summary('p1', '52'), trajectoryMetadata: {projectId: 'p1', rootConversationId: 'root'}};
	const child = {...summary('p1', '52'), trajectoryMetadata: {projectId: 'p1', rootConversationId: 'root'}};
	const rows = model.buildRows({
		data: config(),
		projects,
		summaries: new Map([['root', root], ['child', child]])
	});
	assert.deepEqual(rows.filter(row => 'conversation' === row.kind).map(row => row.id), ['root']);
});
// 2026-10-31
// "Add Project settings action to project context menu in Folders":
// https://github.com/dmitry-ai/antigravity-addons/issues/17
// 2026-11-13
// "Consolidate Folders around standalone v2 architecture, delegated events, UMD test exports, and shared folders-model mutations":
// https://github.com/dmitry-ai/antigravity-addons/issues/24
test('folders-view readConfig coalesces concurrent polls so a restarting companion never queues duplicate 15s requests', async () => {
	let getCalls = 0;
	let releaseGet;
	const statuses = [];
	const state = {haveConfig: false, revision: ''};
	const readConfig = createReadConfig({
		window: {
			__ANTIGRAVITY_TOOLS_REQUEST__: (_tool, message) => {
				if ('GET' === message.method) {
					getCalls++;
				}
				return new Promise(resolve => {
					releaseGet = () => resolve({schemaVersion: 2, revision: 'rev-coalesced', data: config()});
				});
			}
		},
		model,
		state,
		view: {notifyUpdate() {}},
		status: (channel, err) => statuses.push([channel, err])
	});
	const p1 = readConfig();
	const p2 = readConfig();
	const p3 = readConfig();
	assert.equal(getCalls, 1, 'Concurrent polls while GET is in-flight must share one storage request');
	releaseGet();
	await Promise.all([p1, p2, p3]);
	assert.equal(state.haveConfig, true);
	assert.equal(state.revision, 'rev-coalesced');
	assert.deepEqual(statuses, [['folders', null]]);
	const p4 = readConfig();
	assert.equal(getCalls, 2, 'Subsequent poll after completion issues a fresh GET');
	releaseGet();
	await p4;
	// 2026-11-13
	// "Consolidate Folders UI layer (folders-client.js and folders-view.js) with unified modal builder, direct selection lookup, and removal of non-CDP fallbacks":
	// https://github.com/dmitry-ai/antigravity-addons/issues/30
	const disconnected = createReadConfig({window: {}, model, state, view: {notifyUpdate() {}}, status() {}});
	await assert.rejects(disconnected(), /Folder storage bridge is unavailable/);
});
// 2026-11-13
// "Consolidate Folders around standalone v2 architecture, delegated events, UMD test exports, and shared folders-model mutations":
// https://github.com/dmitry-ai/antigravity-addons/issues/24
test('folders-manager CRUD operations delegate to folders-model and preserve metadata and tree invariants', context => {
	const {filename, directory} = scratch(context);
	const added = manager.addFolder({name: 'Child', parentId: 'two'}, filename);
	assert.ok(added.id);
	assert.equal(manager.getFolderPath(added.id, manager.readConfig(filename).folders), 'Work / 2 / Child');
	assert.deepEqual([...manager.getDescendantIds('root', manager.readConfig(filename).folders)].sort(), [added.id, 'ten', 'two'].sort());
	assert.equal(manager.renameFolder(added.id, 'Child Renamed', filename), true);
	assert.equal(manager.renameFolder(added.id, 'missing-collision', filename), true);
	assert.equal(manager.renameFolder('ten', '2', filename), false);
	assert.equal(manager.moveFolder(added.id, 'ten', filename), true);
	assert.throws(() => manager.moveFolder('root', added.id, filename), /cycle/i);
	assert.equal(manager.assignProject('p9', added.id, filename), true);
	assert.equal(manager.removeFolder('ten', filename), true);
	const after = manager.readConfig(filename);
	assert.equal(after.folders.find(f => added.id === f.id).parentId, 'root');
	assert.equal(manager.unassignProject('p9', filename), true);
	assert.deepEqual(manager.readConfig(filename).futureMetadata, {preserve: true});
	// 2026-11-14
	// "Unify Folders domain validation, tree traversal helpers, store checks, and CLI listing/mutations around folders-model.js":
	// https://github.com/dmitry-ai/antigravity-addons/issues/31
	const broken = manager.readConfig(filename);
	broken.projectFolderMap.orphan = 'non-existent-folder';
	assert.throws(() => manager.writeConfig(broken, filename), /Invalid folder assignment/);
	const toolCopy = path.join(directory, 'tool.json');
	fs.writeFileSync(toolCopy, JSON.stringify({enabled: true}));
	assert.equal(manager.setEnabled(false, toolCopy), false);
	assert.equal(JSON.parse(fs.readFileSync(toolCopy, 'utf8')).enabled, false);
	const store = new FoldersStore(filename);
	context.after(() => store.dispose());
	let reloads = 0;
	const origReload = store.reload.bind(store);
	store.reload = () => {
		reloads++;
		return origReload();
	};
	assert.equal(store.reloadIfChanged().revision, store.revision);
	assert.equal(reloads, 0);
	const updated = manager.readConfig(filename);
	updated.folders.push({id: 'extra', name: 'Extra', parentId: null});
	fs.writeFileSync(filename, JSON.stringify(updated, null, '\t'));
	assert.equal(store.reloadIfChanged().data.folders.some(f => 'extra' === f.id), true);
	assert.equal(reloads, 1);
});
// 2026-11-14
// "Convert installFoldersView closure into ES6 class FoldersView with typed row renderers and shared modal builder in Folders/folders-view.js":
// https://github.com/dmitry-ai/antigravity-addons/issues/28
// 2026-11-14
// "Merge Folders browser UI layer (folders-client.js + folders-view.js) and purge dead v1 Less selectors":
// https://github.com/dmitry-ai/antigravity-addons/issues/34
test('FoldersView class methods manage collapsed state, routes, status, reveal, and teardown in Node without Chromium', () => {
	const persisted = [];
	const data = config();
	const win = {
		location: {pathname: '/onboarding'},
		__ANTIGRAVITY_TOOLS_REQUEST__: async (_tool, message) => {
			persisted.push(message);
			return {};
		}
	};
	let adapterDisposed = false;
	const view = new FoldersView(win, {
		model,
		data,
		document: createMockDocument(),
		adapter: {
			contract: {rpc: 'ok'},
			dispose: () => { adapterDisposed = true; },
			selection: () => ({})
		}
	});
	win.__PROJECT_FOLDERS_VIEW__ = view;
	view.storageReady = true;
	assert.equal(view.isOnboardingRoute(), true);
	view.updateStatus('mount', null);
	assert.equal(win.__PROJECT_FOLDERS_STATUS__.state, 'deferred');
	win.location.pathname = '/settings-standalone';
	assert.equal(view.isStandaloneRoute(), true);
	view.updateStatus('mount', null);
	assert.equal(win.__PROJECT_FOLDERS_STATUS__.state, 'ready');
	win.location.pathname = '/';
	view.handleProjects(projects);
	assert.deepEqual([...view.state.expanded], []);
	view.expandFolder('root');
	assert.equal(view.state.expanded.has('folder:root'), true);
	assert.equal(persisted.at(-1).method, 'SET_VIEW_STATE');
	view.state.rows = model.buildRows({data, expanded: new Set(['folder:root', 'folder:two']), projects, summaries: new Map()});
	view.scroll = {scrollTop: 0};
	view.reveal('p1', 'two');
	assert.equal(view.state.expanded.has('folder:two'), true);
	assert.equal(view.state.expanded.has('project:p1'), true);
	assert.ok(0 < view.scroll.scrollTop);
	view.reportAction('Temporary failure');
	assert.equal(view.inspect().state, 'error');
	view.reportAction(null);
	view.scroll.scrollTop = 64;
	view.dispose();
	assert.equal(adapterDisposed, true);
	assert.equal(win.__FOLDERS_RESTORE_SCROLL__, 64);
	assert.equal(win.__PROJECT_FOLDERS_VIEW__, undefined);
});
// 2026-11-14
// "Fix GET_VIEW_STATE persistence, synchronize Folders revisions, throttle runtime.json writes, and exclude data from runtimeVersion()":
// https://github.com/dmitry-ai/antigravity-addons/issues/38
test('Folders runtime persists GET_VIEW_STATE, short-circuits unchanged knownRevision GET polls, and deduplicates revision updates', async context => {
	const {directory, filename} = scratch(context);
	const broadcasts = [];
	const runtime = createFoldersRuntime({
		filename,
		stateRoot: directory,
		broadcast: expr => broadcasts.push(expr)
	});
	context.after(() => runtime.dispose());
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}), {schemaVersion: 3});
	runtime.request({method: 'SET_VIEW_STATE', body: {expanded: ['folder:root', 'project:p1']}});
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}), {schemaVersion: 3, expanded: ['folder:root', 'project:p1']});
	const fullGet = runtime.request({method: 'GET'});
	assert.ok(fullGet.revision);
	assert.ok(fullGet.data);
	const notModified = runtime.request({method: 'GET', knownRevision: fullGet.revision});
	assert.deepEqual(notModified, {schemaVersion: 2, notModified: true, revision: fullGet.revision});
	assert.equal('data' in notModified, false);
	let schedules = 0;
	const win = {
		__FOLDERS_REVISION__: fullGet.revision,
		__PROJECT_FOLDERS_DATA__: fullGet.data,
		__ANTIGRAVITY_TOOLS_REQUEST__: async (_tool, message) => runtime.request(message)
	};
	const view = new FoldersView(win, {
		model,
		document: createMockDocument(),
		adapter: {dispose() {}, selection: () => ({})}
	});
	view.schedule = () => {
		schedules++;
	};
	await view.loadViewState();
	assert.deepEqual([...view.state.expanded], ['folder:root', 'project:p1']);
	await view.readConfig();
	assert.equal(schedules, 0);
	const mutated = await view.postAction('rename-folder', {id: 'ten', newName: 'Ten'});
	assert.equal(mutated.success, true);
	assert.equal(schedules, 1);
	view.notifyUpdate(mutated.data, mutated.revision);
	assert.equal(schedules, 1);
	await view.readConfig();
	assert.equal(schedules, 1);
	assert.ok(broadcasts.some(expr => expr.includes(mutated.revision)));
	view.dispose();
});
// 2026-11-14
// "Extract FolderRowBuilder, FolderActionDispatcher, and FoldersCliManager ES6 classes in Folders/folders-model.js and folders-manager.js":
// https://github.com/dmitry-ai/antigravity-addons/issues/42
test('FolderRowBuilder, FolderActionDispatcher, and FoldersCliManager isolate row predicates, mutations, project directory fixtures, and logger output', context => {
	const {directory, filename} = scratch(context);
	const projectsDir = path.join(directory, 'projects');
	fs.mkdirSync(projectsDir);
	fs.writeFileSync(path.join(projectsDir, 'alpha.json'), JSON.stringify({id: 'proj-alpha', name: 'Alpha Workspace'}));
	fs.writeFileSync(path.join(projectsDir, 'beta.json'), JSON.stringify({id: 'proj-beta', name: 'Alpha Secondary'}));
	fs.writeFileSync(path.join(projectsDir, 'internal.json'), JSON.stringify({id: model.INTERNAL_PROJECT_ID, name: 'project-folders/folders'}));
	fs.writeFileSync(path.join(projectsDir, 'corrupt.json'), '{broken');
	const builder = new model.FolderRowBuilder({
		data: config(),
		projects: [
			...projects,
			{id: 'archived-proj', name: 'Archived', archived: true},
			{id: 'outside-of-project', name: 'Outside of Project'},
			{id: model.INTERNAL_PROJECT_ID, name: 'project-folders/folders'}
		],
		summaries: new Map([
			['visible-chat', summary('p1', 'Visible')],
			['archived-chat', {...summary('p1'), annotations: {archived: true}}],
			['archived-project-chat', summary('archived-proj', 'Hidden By Project')]
		]),
		hideOutsideProject: true
	});
	assert.equal(builder.isVisibleProject({id: 'outside-of-project', name: 'Outside of Project'}), false);
	assert.equal(builder.isVisibleProject({id: model.INTERNAL_PROJECT_ID, name: 'project-folders/folders'}), false);
	assert.equal(builder.isVisibleProject({id: 'p1', name: 'Project 2'}), true);
	const builtRows = builder.build();
	assert.equal(builder.isVisibleSummary('archived-chat', {annotations: {archived: true}}), false);
	assert.equal(builder.isVisibleSummary('archived-project-chat', summary('archived-proj')), false);
	assert.equal(builtRows.some(row => 'visible-chat' === row.id), true);
	assert.equal(builtRows.some(row => 'archived-project-chat' === row.id), false);
	const dispatched = new model.FolderActionDispatcher(config(), {action: 'add-folder', id: 'disp-1', name: 'Dispatched', parentId: 'root'}).apply();
	assert.equal(dispatched.folders.some(folder => 'disp-1' === folder.id), true);
	assert.throws(() => new model.FolderActionDispatcher(config(), {action: 'unknown'}).apply(), /Unknown folder action/);
	const logs = [];
	const warns = [];
	const errors = [];
	const cli = new manager.FoldersCliManager({
		configPath: filename,
		projectsDir,
		logger: {
			log: (...args) => logs.push(args.join(' ')),
			warn: (...args) => warns.push(args.join(' ')),
			error: (...args) => errors.push(args.join(' '))
		}
	});
	assert.equal(cli.resolveProject('proj-alpha').name, 'Alpha Workspace');
	assert.equal(cli.resolveProject('alpha').id, 'proj-alpha');
	assert.equal(warns.length, 1);
	const created = cli.addFolder('CLI Subfolder', 'Work');
	assert.equal(created.parentId, 'root');
	assert.equal(cli.assignProject('Alpha Secondary', 'CLI Subfolder'), true);
	cli.listAll();
	cli.listProjects();
	assert.equal(errors.length, 0);
	assert.ok(logs.some(line => line.includes('CLI Subfolder') && line.includes('1 projects')));
	assert.ok(logs.some(line => line.includes('Alpha Secondary') && line.includes('Work / CLI Subfolder')));
	assert.equal(logs.some(line => line.includes('project-folders/folders')), false);
});
// 2026-11-14
// "Consolidate Folders module loader, tree indexer, declarative DOM helper, and CAS store/CLI wrappers":
// https://github.com/dmitry-ai/antigravity-addons/issues/44
test('Single-read CAS persistConfig preserves BOM/CRLF, FoldersStore.dispatch reads disk once, and declarative element helper binds props/events', context => {
	const {filename} = scratch(context);
	const expectedExports = [
		'DEFAULT_CONFIG_PATH', 'FoldersCliManager', 'addFolder', 'assignProject', 'getDescendantIds', 'getFolderPath',
		'listAll', 'listProjects', 'moveFolder', 'persistConfig', 'readConfig', 'removeFolder', 'renameFolder',
		'resolveFolder', 'resolveProject', 'setEnabled', 'unassignProject', 'validateTree', 'writeConfig'
	];
	for (const name of expectedExports) {
		assert.ok(name in manager, `Missing export ${name}`);
	}
	const bomCrlf = '\uFEFF' + JSON.stringify(config(), null, '\t').replace(/\n/g, '\r\n') + '\r\n';
	fs.writeFileSync(filename, bomCrlf, 'utf8');
	const store = new FoldersStore(filename);
	context.after(() => store.dispose());
	const readSpy = context.mock.method(fs, 'readFileSync');
	const res = store.dispatch({action: 'rename-folder', id: 'ten', newName: 'Ten Renamed', revision: store.revision});
	assert.equal(res.success, true);
	assert.equal(readSpy.mock.calls.length, 1);
	readSpy.mock.restore();
	const rawAfter = fs.readFileSync(filename, 'utf8');
	assert.equal(rawAfter.startsWith('\uFEFF'), true);
	assert.equal(rawAfter.includes('\r\n'), true);
	assert.equal(rawAfter.endsWith('\r\n'), true);
	let clicked = 0;
	const view = new FoldersView({}, {document: createMockDocument(), adapter: {dispose() {}, selection: () => ({})}});
	const child = view.element('span', 'child-cls', 'Child');
	const el = view.element('button', 'btn-cls', undefined, {
		attrs: {'aria-label': 'Test'},
		children: [child],
		dataset: {folderId: 'root'},
		on: {click: () => clicked++},
		props: {type: 'button'},
		style: {top: '16px'}
	});
	el.listeners.click();
	assert.equal(clicked, 1);
	assert.equal(el.attributes['aria-label'], 'Test');
	assert.equal(el.dataset.folderId, 'root');
	assert.equal(el.type, 'button');
	assert.equal(el.style.top, '16px');
	assert.deepEqual(el.children, [child]);
	view.dispose();
});
// 2026-11-14
// "Convert createAdapter in Folders/antigravity-adapter.js into ConnectSummaryStream and AntigravityAdapter ES6 classes":
// https://github.com/dmitry-ai/antigravity-addons/issues/36
test('AntigravityAdapter and ConnectSummaryStream coalesce concurrent readProjects calls, cache unchanged projectIds across polls, and validate frames', async () => {
	let listCalls = 0;
	let readCalls = 0;
	let releaseList;
	let currentName = 'Initial';
	const adapter = new AntigravityAdapter({
		window: fakeWindow(),
		model,
		fetch: async url => {
			let r;
			if (url.endsWith('/ListProjects')) {
				listCalls++;
				if (1 === listCalls) {
					await new Promise(resolve => {
						releaseList = resolve;
					});
				}
				r = Response.json({projectIds: ['p1']});
			}
			else if (url.endsWith('/ReadProjects')) {
				readCalls++;
				r = Response.json({projects: [{id: 'p1', name: currentName}]});
			}
			else {
				r = Response.json({});
			}
			return r;
		}
	});
	try {
		const c1 = adapter.readProjects();
		const c2 = adapter.readProjects();
		assert.equal(c1, c2);
		assert.equal(listCalls, 1);
		releaseList();
		assert.equal((await Promise.all([c1, c2]))[0][0].name, 'Initial');
		assert.equal(readCalls, 1);
		currentName = 'CachedSkip';
		for (let i = 0; 12 > i; i++) {
			assert.equal((await adapter.readProjects())[0].name, 'Initial');
		}
		assert.equal(readCalls, 1);
		assert.equal((await adapter.readProjects())[0].name, 'CachedSkip');
		assert.equal(readCalls, 2);
		currentName = 'ForcedRefresh';
		assert.equal((await adapter.readProjects({force: true}))[0].name, 'ForcedRefresh');
		assert.equal(readCalls, 3);
		currentName = 'UpdatedViaRpc';
		await adapter.rpc('UpdateProject', {project: {id: 'p1', name: currentName}});
		assert.equal((await adapter.readProjects())[0].name, 'UpdatedViaRpc');
		assert.equal(readCalls, 4);
		assert.throws(() => adapter.validateProjectIds({projectIds: ['dup', 'dup']}), /duplicate project IDs/);
		const stream = new ConnectSummaryStream({headers: () => ({}), lifetime: new AbortController(), model, onStatus() {}, onSummaries() {}, request: async () => ({}), url: '/'});
		const oversized = new Uint8Array(5);
		new DataView(oversized.buffer).setUint32(1, 33 * 1024 * 1024);
		assert.throws(() => stream.decodeFrames(oversized, () => {}), /exceeds contract limit/);
		const flagged = ConnectSummaryStream.encodeFrame({error: {message: 'end-of-stream'}});
		flagged[0] = 2;
		assert.throws(() => stream.decodeFrames(flagged, () => {}), /end-of-stream/);
	}
	finally {
		adapter.dispose();
	}
});
// 2026-11-14
// "Unify temporary directory fixtures and CDP/Electron/Connect-RPC test mocks across Upgrade, Multi-Account, and Folders":
// https://github.com/dmitry-ai/antigravity-addons/issues/37
test('A project committed before a lost response is recovered by exact UUID and retry creates no duplicate', async () => {
	const committed = [];
	const created = [];
	const adapter = createAdapter({
		window: {__APP_CONFIG__: {csrfToken: 'fixture'}},
		model,
		fetch: async (url, options) => {
			if (url.endsWith('/CreateProject')) {
				const project = JSON.parse(options.body).project;
				created.push(project.id);
				committed.push(project);
				throw Error('Reply lost after commit');
			}
			if (!url.endsWith('/ListProjects') && !url.endsWith('/ReadProjects')) {
				throw Error('Unexpected RPC');
			}
			return Response.json(url.endsWith('/ListProjects') ? {projectIds: committed.map(project => project.id)} : {projects: committed});
		}
	});
	try {
		assert.equal(await adapter.createProject({id: 'dialog-owned-uuid', name: 'Work'}), 'dialog-owned-uuid');
		assert.equal(await adapter.createProject({id: 'dialog-owned-uuid', name: 'Work'}), 'dialog-owned-uuid');
		assert.deepEqual(created, ['dialog-owned-uuid']);
	}
	finally {
		adapter.dispose();
	}
});
// 2026-11-14
// "Unify temporary directory fixtures and CDP/Electron/Connect-RPC test mocks across Upgrade, Multi-Account, and Folders":
// https://github.com/dmitry-ai/antigravity-addons/issues/37
test('Creation errors cannot be mistaken for an unrelated project with the same display name', async () => {
	const other = {id: 'unrelated-id', name: 'Same name'};
	const adapter = createAdapter({
		window: {__APP_CONFIG__: {csrfToken: 'fixture'}},
		model,
		fetch: async url => url.endsWith('/ListProjects') ? Response.json({projectIds: [other.id]}) : url.endsWith('/ReadProjects') ? Response.json({projects: [other]}) : new Response('Unavailable', {status: 503})
	});
	try {
		await assert.rejects(adapter.createProject({id: 'exact-dialog-id', name: other.name}), /HTTP 503/);
	}
	finally {
		adapter.dispose();
	}
});
// 2026-12-14 "Implement per-instance FolderViewStateStore and companion caller context propagation": https://github.com/dmitry-ai/antigravity-addons/issues/83
test('Folders view state is isolated per window instance and profile, survives companion and same-profile restarts, and migrates legacy v1 without cross-window broadcasts', async context => {
	const {directory, filename} = scratch(context);
	const broadcasts = [];
	const runtime = createFoldersRuntime({
		broadcast: expr => broadcasts.push(expr),
		filename,
		stateRoot: directory
	});
	context.after(() => runtime.dispose());
	const active = ['A0:8', 'A0:11', 'A6:2', 'A6:11'];
	const ctxA1 = {activeWindowIds: active, endpoint: 'ws://127.0.0.1:10001/a0', profileId: 'A0', windowId: 'A0:8'};
	const ctxA2 = {activeWindowIds: active, endpoint: 'ws://127.0.0.1:10001/a0', profileId: 'A0', windowId: 'A0:11'};
	const ctxB1 = {activeWindowIds: active, endpoint: 'ws://127.0.0.1:10006/a6', profileId: 'A6', windowId: 'A6:2'};
	const ctxB2 = {activeWindowIds: active, endpoint: 'ws://127.0.0.1:10006/a6', profileId: 'A6', windowId: 'A6:11'};
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}, ctxA1), {schemaVersion: 3});
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}, ctxA2), {schemaVersion: 3});
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}, ctxB1), {schemaVersion: 3});
	runtime.request({body: {expanded: ['folder:root']}, method: 'SET_VIEW_STATE'}, ctxA1);
	runtime.request({body: {expanded: ['folder:two', 'project:p1']}, method: 'SET_VIEW_STATE'}, ctxA2);
	runtime.request({body: {expanded: ['folder:empty']}, method: 'SET_VIEW_STATE'}, ctxB1);
	assert.equal(broadcasts.some(expr => expr.includes('antigravity-folders-view-state')), false, 'SET_VIEW_STATE must never broadcast collapse state to other windows');
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}, ctxA1), {expanded: ['folder:root'], schemaVersion: 3});
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}, ctxA2), {expanded: ['folder:two', 'project:p1'], schemaVersion: 3});
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}, ctxB1), {expanded: ['folder:empty'], schemaVersion: 3});
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}, ctxB2), {schemaVersion: 3});
	runtime.dispose();
	const restarted = createFoldersRuntime({broadcast: () => {}, filename, stateRoot: directory});
	context.after(() => restarted.dispose());
	assert.deepEqual(restarted.request({method: 'GET_VIEW_STATE'}, ctxA1), {expanded: ['folder:root'], schemaVersion: 3});
	assert.deepEqual(restarted.request({method: 'GET_VIEW_STATE'}, ctxA2), {expanded: ['folder:two', 'project:p1'], schemaVersion: 3});
	assert.deepEqual(restarted.request({method: 'GET_VIEW_STATE'}, ctxB1), {expanded: ['folder:empty'], schemaVersion: 3});
	const a0NewActive = ['A0:1', 'A0:2', 'A0:3', 'A6:2', 'A6:11'];
	const ctxA1Restart = {activeWindowIds: a0NewActive, endpoint: 'ws://127.0.0.1:20001/a0-next', profileId: 'A0', windowId: 'A0:1'};
	const ctxA2Restart = {activeWindowIds: a0NewActive, endpoint: 'ws://127.0.0.1:20001/a0-next', profileId: 'A0', windowId: 'A0:2'};
	const ctxA3New = {activeWindowIds: a0NewActive, endpoint: 'ws://127.0.0.1:20001/a0-next', profileId: 'A0', windowId: 'A0:3'};
	const reclaimedFirst = restarted.request({method: 'GET_VIEW_STATE'}, ctxA1Restart);
	const reclaimedSecond = restarted.request({method: 'GET_VIEW_STATE'}, ctxA2Restart);
	assert.deepEqual([reclaimedFirst.expanded, reclaimedSecond.expanded].sort((a, b) => a[0].localeCompare(b[0])), [['folder:root'], ['folder:two', 'project:p1']]);
	assert.deepEqual(restarted.request({method: 'GET_VIEW_STATE'}, ctxA3New), {schemaVersion: 3});
	assert.deepEqual(restarted.request({method: 'GET_VIEW_STATE'}, ctxB1), {expanded: ['folder:empty'], schemaVersion: 3});
	restarted.dispose();
	const legacyDir = createTempDir(context, 'antigravity-legacy-view-');
	fs.writeFileSync(path.join(legacyDir, 'folders-view.json'), JSON.stringify({collapsed: ['folder:root', 'project:p1'], schemaVersion: 1}));
	const migrated = createFoldersRuntime({broadcast: () => {}, filename, stateRoot: legacyDir});
	context.after(() => migrated.dispose());
	const legA = {activeWindowIds: ['A0:8', 'A6:2'], endpoint: 'ws://127.0.0.1:10001/a0', profileId: 'A0', windowId: 'A0:8'};
	const legB = {activeWindowIds: ['A0:8', 'A6:2'], endpoint: 'ws://127.0.0.1:10006/a6', profileId: 'A6', windowId: 'A6:2'};
	assert.deepEqual(migrated.request({method: 'GET_VIEW_STATE'}, legA), {schemaVersion: 3});
	assert.deepEqual(migrated.request({method: 'GET_VIEW_STATE'}, legB), {schemaVersion: 3});
	migrated.request({body: {expanded: ['folder:ten']}, method: 'SET_VIEW_STATE'}, legA);
	assert.deepEqual(migrated.request({method: 'GET_VIEW_STATE'}, legA), {expanded: ['folder:ten'], schemaVersion: 3});
	assert.deepEqual(migrated.request({method: 'GET_VIEW_STATE'}, legB), {schemaVersion: 3});
	assert.deepEqual(migrated.request({method: 'GET_VIEW_STATE'}, {activeWindowIds: ['A0:8', 'A0:20', 'A6:2'], endpoint: 'ws://127.0.0.1:10001/a0', profileId: 'A0', windowId: 'A0:20'}), {schemaVersion: 3});
	const listeners = new Map();
	const win = {
		__ANTIGRAVITY_TOOLS_REQUEST__: async (_tool, message) => migrated.request(message, legA),
		addEventListener: (type, fn) => listeners.set(type, fn)
	};
	const view = new FoldersView(win, {adapter: {dispose() {}, selection: () => ({})}, document: createMockDocument(), model});
	await view.loadViewState();
	assert.equal(listeners.has('antigravity-folders-view-state'), false, 'FoldersView must not listen to global cross-window collapse broadcasts');
	assert.deepEqual([...view.state.expanded], ['folder:ten']);
	view.dispose();
});
// 2026-12-14 "Collapse unseen folders on initial load when no saved view state exists": https://github.com/dmitry-ai/antigravity-addons/issues/85
// 2026-12-14 "Implement expanded whitelist schema v3 for Folders view state": https://github.com/dmitry-ai/antigravity-addons/issues/88
test('New instances without saved view state collapse all folders by default across preloaded and async config updates while preserving user expansions', async context => {
	const {directory, filename} = scratch(context);
	const runtime = createFoldersRuntime({
		broadcast: () => {},
		filename,
		stateRoot: directory
	});
	context.after(() => runtime.dispose());
	const initial = runtime.request({method: 'GET'});
	const ctxNew = {activeWindowIds: ['A0:101'], endpoint: 'ws://127.0.0.1:10001/a0', profileId: 'A0', windowId: 'A0:101'};
	const preloadedWin = {
		__ANTIGRAVITY_TOOLS_REQUEST__: async (_tool, message) => runtime.request(message, ctxNew),
		__FOLDERS_REVISION__: initial.revision,
		__PROJECT_FOLDERS_DATA__: initial.data
	};
	const preloadedView = new FoldersView(preloadedWin, {adapter: {dispose() {}, selection: () => ({})}, document: createMockDocument(), model});
	await preloadedView.loadViewState();
	await preloadedView.readConfig();
	preloadedView.handleProjects(projects);
	assert.deepEqual([...preloadedView.state.expanded], []);
	const rows = model.buildRows({data: preloadedView.data, expanded: preloadedView.state.expanded, projects: preloadedView.state.projects, summaries: new Map()});
	assert.deepEqual(rows.map(row => row.key), ['folder:empty', 'folder:root', 'project:p3']);
	assert.equal(rows.every(row => false === row.expanded), true);
	preloadedView.dispose();
	const ctxAsync = {activeWindowIds: ['A0:102'], endpoint: 'ws://127.0.0.1:10001/a0', profileId: 'A0', windowId: 'A0:102'};
	const asyncWin = {
		__ANTIGRAVITY_TOOLS_REQUEST__: async (_tool, message) => runtime.request(message, ctxAsync)
	};
	const asyncView = new FoldersView(asyncWin, {adapter: {dispose() {}, selection: () => ({})}, document: createMockDocument(), model});
	await asyncView.loadViewState();
	await asyncView.readConfig();
	assert.deepEqual([...asyncView.state.expanded], []);
	asyncView.expandFolder('root');
	assert.equal(asyncView.state.expanded.has('folder:root'), true);
	const added = await asyncView.postAction('add-folder', {id: 'fresh', name: 'Fresh', parentId: null});
	assert.equal(added.success, true);
	assert.equal(asyncView.state.expanded.has('folder:root'), true);
	assert.equal(asyncView.state.expanded.has('folder:fresh'), false);
	asyncView.dispose();
	const ctxSaved = {activeWindowIds: ['A0:103'], endpoint: 'ws://127.0.0.1:10001/a0', profileId: 'A0', windowId: 'A0:103'};
	runtime.request({body: {expanded: ['folder:two']}, method: 'SET_VIEW_STATE'}, ctxSaved);
	const savedWin = {
		__ANTIGRAVITY_TOOLS_REQUEST__: async (_tool, message) => runtime.request(message, ctxSaved),
		__FOLDERS_REVISION__: added.revision,
		__PROJECT_FOLDERS_DATA__: added.data
	};
	const savedView = new FoldersView(savedWin, {adapter: {dispose() {}, selection: () => ({})}, document: createMockDocument(), model});
	await savedView.loadViewState();
	await savedView.readConfig();
	assert.deepEqual([...savedView.state.expanded], ['folder:two']);
	savedView.dispose();
});
// 2026-12-14 "Implement expanded whitelist schema v3 for Folders view state": https://github.com/dmitry-ai/antigravity-addons/issues/88
test('Schema v3 expanded whitelist resets legacy v2 collapsed blacklists and keeps new folders and projects collapsed by default', async context => {
	const {directory, filename} = scratch(context);
	fs.writeFileSync(path.join(directory, 'folders-view.json'), JSON.stringify({
		instances: {
			'A0:2': {
				collapsed: ['folder:ten', 'project:p2'],
				endpoint: 'ws://127.0.0.1:10001/a0',
				profileId: 'A0',
				updatedAt: '2026-12-14T09:00:00.000Z'
			}
		},
		schemaVersion: 2
	}));
	const runtime = createFoldersRuntime({broadcast: () => {}, filename, stateRoot: directory});
	context.after(() => runtime.dispose());
	const ctxA2 = {activeWindowIds: ['A0:2'], endpoint: 'ws://127.0.0.1:10001/a0', profileId: 'A0', windowId: 'A0:2'};
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}, ctxA2), {schemaVersion: 3});
	const win = {__ANTIGRAVITY_TOOLS_REQUEST__: async (_tool, message) => runtime.request(message, ctxA2)};
	const view = new FoldersView(win, {adapter: {dispose() {}, selection: () => ({})}, document: createMockDocument(), model});
	await view.loadViewState();
	await view.readConfig();
	view.handleProjects(projects);
	assert.deepEqual([...view.state.expanded], []);
	const initialRows = model.buildRows({data: view.data, expanded: view.state.expanded, projects: view.state.projects, summaries: new Map()});
	assert.deepEqual(initialRows.map(row => row.key), ['folder:empty', 'folder:root', 'project:p3']);
	assert.equal(initialRows.every(row => false === row.expanded), true);
	view.expandFolder('root');
	assert.deepEqual(runtime.request({method: 'GET_VIEW_STATE'}, ctxA2), {expanded: ['folder:root'], schemaVersion: 3});
	await view.postAction('add-folder', {id: 'fresh', name: 'Fresh', parentId: null});
	view.handleProjects([...projects, {id: 'p4', name: 'Project 4'}]);
	const afterRows = model.buildRows({data: view.data, expanded: view.state.expanded, projects: view.state.projects, summaries: new Map()});
	assert.deepEqual(afterRows.map(row => row.key), ['folder:empty', 'folder:fresh', 'folder:root', 'folder:two', 'folder:ten', 'project:p4', 'project:p3']);
	assert.deepEqual(afterRows.filter(row => row.expanded).map(row => row.key), ['folder:root']);
	view.dispose();
});
// 2026-12-24 "Surface failing RPC method and multi-window socket pressure in Folders status": https://github.com/dmitry-ai/antigravity-addons/issues/95
test('AntigravityAdapter rpc wraps request and body-read timeouts with RPC method name while preserving non-timeout aborts', async () => {
	let mode = 'request-timeout';
	const adapter = new AntigravityAdapter({
		fetch: async () => {
			if ('request-timeout' === mode) {
				throw new DOMException('signal timed out', 'TimeoutError');
			}
			if ('body-timeout' === mode) {
				return {ok: true, status: 200, json: async () => { throw new DOMException('signal timed out', 'TimeoutError'); }};
			}
			throw new DOMException('manual cancel', 'AbortError');
		},
		model,
		window: fakeWindow()
	});
	try {
		await assert.rejects(adapter.rpc('ListProjects', {}), /ListProjects: timed out after \d+ms/);
		mode = 'body-timeout';
		await assert.rejects(adapter.rpc('ReadProjects', {ids: ['p1']}), /ReadProjects: timed out after \d+ms/);
		mode = 'manual-abort';
		await assert.rejects(adapter.rpc('ListProjects', {}), /manual cancel/);
	}
	finally {
		adapter.dispose();
	}
});
// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
test('ProfileRpcProxy multiplexes 4 windows on one profile into 1 stream and 1 poller while isolating profiles and per-window expanded state', async context => {
	const {directory, filename} = scratch(context);
	const broadcasts = [];
	const streamControllers = new Map();
	const stats = {listCalls: {}, readCalls: {}, streamOpens: {}};
	const origins = {
		'http://127.0.0.1:63071': {
			projects: [{id: 'p1', name: 'A0 Project'}],
			summaries: {'a0-c1': summary('p1', 'A0 Chat')},
			token: 'tok-a0'
		},
		'http://127.0.0.1:50994': {
			projects: [{id: 'p2', name: 'A6 Project'}],
			summaries: {'a6-c1': summary('p2', 'A6 Chat')},
			token: 'tok-a6'
		}
	};
	const companionFetch = async (url, options = {}) => {
		let r;
		const parsed = new URL(url);
		const origin = parsed.origin;
		const backend = origins[origin];
		assert.equal(options.headers['x-codeium-csrf-token'], backend.token);
		const method = parsed.pathname.split('/').at(-1);
		if ('ListProjects' === method) {
			stats.listCalls[origin] = (stats.listCalls[origin] || 0) + 1;
			r = Response.json({projectIds: backend.projects.map(project => project.id)});
		}
		else if ('ReadProjects' === method) {
			stats.readCalls[origin] = (stats.readCalls[origin] || 0) + 1;
			r = Response.json({projects: backend.projects});
		}
		else if ('JetboxSubscribeToSummaries' === method) {
			stats.streamOpens[origin] = (stats.streamOpens[origin] || 0) + 1;
			let aborted = false;
			let streamController;
			const stream = new ReadableStream({
				start(controller) {
					streamController = controller;
					streamControllers.set(origin, {
						aborted: () => aborted,
						enqueue: message => controller.enqueue(encodeConnectFrame(message))
					});
					controller.enqueue(encodeConnectFrame({updates: backend.summaries}));
				}
			});
			options.signal?.addEventListener('abort', () => {
				aborted = true;
				try {
					streamController?.close();
				}
				catch {}
			}, {once: true});
			r = new Response(stream, {headers: {'content-type': 'application/connect+json'}});
		}
		else {
			r = Response.json({});
		}
		return r;
	};
	const viewsByProfile = {A0: [], A6: []};
	const runtime = createFoldersRuntime({
		broadcast: (source, options = {}) => {
			broadcasts.push({profileId: options.profileId || null, source});
			const match = source.match(/applyProxyEvent\?\.\((.*)\);$/);
			if (match) {
				const event = JSON.parse(match[1]);
				const targets = options.profileId ? (viewsByProfile[options.profileId] || []) : [...viewsByProfile.A0, ...viewsByProfile.A6];
				for (const item of targets) {
					item.adapter.applyProxyEvent(event);
				}
			}
		},
		fetch: companionFetch,
		filename,
		stateRoot: directory
	});
	context.after(() => runtime.dispose());
	const makeWindow = (profileId, windowId, origin, token) => {
		const caller = {activeWindowIds: ['A0:1', 'A0:2', 'A0:3', 'A0:4', 'A6:1'], endpoint: origin, profileId, windowId};
		const win = {
			__ANTIGRAVITY_TOOLS_REQUEST__: async (_tool, message) => runtime.request(message, caller),
			__APP_CONFIG__: {csrfToken: token},
			__FOLDERS_RPC_PROXY__: true,
			fetch: async () => {
				throw Error('Renderer window must not issue direct LanguageServer fetch in proxy mode');
			},
			location: {href: origin + '/', origin}
		};
		const view = new FoldersView(win, {document: createMockDocument(), model});
		viewsByProfile[profileId].push(view);
		return view;
	};
	const a0Views = [1, 2, 3, 4].map(n => makeWindow('A0', `A0:${n}`, 'http://127.0.0.1:63071', 'tok-a0'));
	const a6View = makeWindow('A6', 'A6:1', 'http://127.0.0.1:50994', 'tok-a6');
	try {
		await Promise.all([...a0Views, a6View].map(async view => {
			await view.loadViewState();
			await view.readConfig();
			await view.adapter.start();
		}));
		await new Promise(resolve => setTimeout(resolve, 40));
		assert.equal(stats.streamOpens['http://127.0.0.1:63071'], 1);
		assert.equal(stats.listCalls['http://127.0.0.1:63071'], 1);
		assert.equal(stats.readCalls['http://127.0.0.1:63071'], 1);
		assert.equal(stats.streamOpens['http://127.0.0.1:50994'], 1);
		for (const view of a0Views) {
			assert.deepEqual(view.state.projects.map(project => project.id), ['p1']);
			assert.equal(view.state.summaries.has('a0-c1'), true);
			assert.equal(view.state.summaries.has('a6-c1'), false);
		}
		assert.deepEqual(a6View.state.projects.map(project => project.id), ['p2']);
		assert.equal(a6View.state.summaries.has('a6-c1'), true);
		assert.equal(a6View.state.summaries.has('a0-c1'), false);
		a0Views[0].expandFolder('root');
		assert.equal(a0Views[0].state.expanded.has('folder:root'), true);
		assert.equal(a0Views[1].state.expanded.has('folder:root'), false);
		streamControllers.get('http://127.0.0.1:63071').enqueue({updates: {'a0-c2': summary('p1', 'A0 Chat 2')}});
		await new Promise(resolve => setTimeout(resolve, 40));
		assert.equal(a0Views[3].state.summaries.has('a0-c2'), true);
		assert.equal(a6View.state.summaries.has('a0-c2'), false);
		runtime.syncProfiles(new Set(['A0']));
		assert.equal(streamControllers.get('http://127.0.0.1:50994').aborted(), true);
		assert.equal(streamControllers.get('http://127.0.0.1:63071').aborted(), false);
		runtime.syncProfiles(new Set());
		assert.equal(streamControllers.get('http://127.0.0.1:63071').aborted(), true);
		a0Views[0].updateStatus('projects', 'stale timeout');
		const proxySrc = createFoldersRuntime.rendererSource(config(), {revision: 'r1', rpcProxy: true});
		const directSrc = createFoldersRuntime.rendererSource(config(), {revision: 'r1', rpcProxy: false});
		assert.notEqual(proxySrc, directSrc);
		assert.match(proxySrc, /adapter\?\.syncProxy\?\.\(\)/);
		await a0Views[0].adapter.syncProxy();
		assert.equal(stats.streamOpens['http://127.0.0.1:63071'], 2);
		assert.equal(a0Views[0].state.errors.has('projects'), false);
		a0Views[0].win.__APP_CONFIG__.csrfToken = 'tok-a0-v2';
		origins['http://127.0.0.1:63071'].token = 'tok-a0-v2';
		const eventsBeforeRotate = broadcasts.length;
		await a0Views[0].adapter.syncProxy();
		assert.equal(stats.streamOpens['http://127.0.0.1:63071'], 3);
		assert.equal(broadcasts.slice(eventsBeforeRotate).some(item => item.source.includes('AbortError')), false);
	}
	finally {
		for (const view of [...a0Views, a6View]) {
			view.dispose();
		}
	}
});
// 2026-12-24 "Add multi-window HTTP/1.1 6-socket pool saturation regression tests for Folders": https://github.com/dmitry-ai/antigravity-addons/issues/96
test('HTTP/1.1 6-socket per-origin pool simulation proves unproxied 4-window Folders starves while ProfileRpcProxy uses zero renderer sockets and supports RPC_CALL mutations', async context => {
	const {directory, filename} = scratch(context);
	const createOriginPoolFetch = ({handler, maxSockets = 6}) => {
		const active = new Map();
		const queues = new Map();
		const counts = new Map();
		const release = origin => {
			const next = (active.get(origin) || 1) - 1;
			active.set(origin, Math.max(0, next));
			const queue = queues.get(origin) || [];
			while (queue.length && (active.get(origin) || 0) < maxSockets) {
				const waiter = queue.shift();
				waiter();
			}
		};
		const acquire = (origin, signal) => new Promise((resolve, reject) => {
			if (signal?.aborted) {
				reject(signal.reason || new DOMException('signal timed out', 'TimeoutError'));
			}
			else if ((active.get(origin) || 0) < maxSockets) {
				active.set(origin, (active.get(origin) || 0) + 1);
				resolve();
			}
			else {
				const queue = queues.get(origin) || [];
				const onAbort = () => {
					const idx = queue.indexOf(grant);
					if (-1 !== idx) {
						queue.splice(idx, 1);
					}
					reject(signal.reason || new DOMException('signal timed out', 'TimeoutError'));
				};
				const grant = () => {
					signal?.removeEventListener('abort', onAbort);
					active.set(origin, (active.get(origin) || 0) + 1);
					resolve();
				};
				queue.push(grant);
				queues.set(origin, queue);
				signal?.addEventListener('abort', onAbort, {once: true});
			}
		});
		const fetchWithPool = async (url, options = {}) => {
			const origin = new URL(url, 'http://127.0.0.1:63071').origin;
			counts.set(origin, (counts.get(origin) || 0) + 1);
			await acquire(origin, options.signal);
			let released = false;
			const free = () => {
				if (!released) {
					released = true;
					release(origin);
				}
			};
			try {
				const response = await handler(url, options, free);
				if (!response.headers.get('content-type')?.startsWith('application/connect+json')) {
					free();
				}
				return response;
			}
			catch (error) {
				free();
				throw error;
			}
		};
		return {activeCount: origin => active.get(origin) || 0, callCount: origin => counts.get(origin) || 0, fetch: fetchWithPool};
	};
	const committed = [{id: 'p1', name: 'A0 Project'}];
	const summariesMap = {'a0-c1': summary('p1', 'Original Chat')};
	const backendHandler = async (url, options, release) => {
		let r;
		const method = new URL(url, 'http://127.0.0.1:63071').pathname.split('/').at(-1);
		if ('ListProjects' === method) {
			r = Response.json({projectIds: committed.map(project => project.id)});
		}
		else if ('ReadProjects' === method) {
			r = Response.json({projects: committed});
		}
		else if ('CreateProject' === method) {
			const project = JSON.parse(options.body).project;
			committed.push({id: project.id, name: project.name});
			r = Response.json({project});
		}
		else if ('UpdateConversationAnnotations' === method) {
			const payload = JSON.parse(options.body);
			for (const id of payload.cascadeIds || []) {
				if (summariesMap[id]) {
					summariesMap[id] = {...summariesMap[id], annotations: {...(summariesMap[id].annotations || {}), ...payload.annotations}};
				}
			}
			r = Response.json({});
		}
		else if ('JetboxSubscribeToSummaries' === method) {
			let controllerRef;
			const stream = new ReadableStream({
				start(controller) {
					controllerRef = controller;
					controller.enqueue(encodeConnectFrame({updates: summariesMap}));
				}
			});
			options.signal?.addEventListener('abort', () => {
				try {
					controllerRef?.close();
				}
				catch {}
				release();
			}, {once: true});
			r = new Response(stream, {headers: {'content-type': 'application/connect+json'}});
		}
		else {
			r = Response.json({});
		}
		return r;
	};
	const rendererPool = createOriginPoolFetch({handler: backendHandler, maxSockets: 6});
	const nativeAbort = new AbortController();
	const nativeStreams = [1, 2].map(() => rendererPool.fetch('http://127.0.0.1:63071/exa.language_server_pb.LanguageServerService/JetboxSubscribeToSummaries', {signal: nativeAbort.signal}));
	await Promise.all(nativeStreams);
	assert.equal(rendererPool.activeCount('http://127.0.0.1:63071'), 2);
	const directAdapters = [1, 2, 3, 4].map(() => new AntigravityAdapter({
		fetch: rendererPool.fetch,
		model,
		window: {__APP_CONFIG__: {csrfToken: 'tok-a0'}, location: {href: 'http://127.0.0.1:63071/', origin: 'http://127.0.0.1:63071'}}
	}));
	try {
		await Promise.all(directAdapters.map(adapter => adapter.start()));
		await new Promise(resolve => setTimeout(resolve, 40));
		assert.equal(rendererPool.activeCount('http://127.0.0.1:63071'), 6);
		const probeTimeout = AbortSignal.timeout(40);
		await assert.rejects(
			rendererPool.fetch('http://127.0.0.1:63071/exa.language_server_pb.LanguageServerService/ListProjects', {signal: probeTimeout}),
			error => 'TimeoutError' === error?.name
		);
	}
	finally {
		for (const adapter of directAdapters) {
			adapter.dispose();
		}
	}
	assert.equal(rendererPool.activeCount('http://127.0.0.1:63071'), 2);
	const rendererCallsBeforeProxy = rendererPool.callCount('http://127.0.0.1:63071');
	const companionPool = createOriginPoolFetch({handler: backendHandler, maxSockets: 6});
	const views = [];
	const runtime = createFoldersRuntime({
		broadcast: (source, options = {}) => {
			const match = source.match(/applyProxyEvent\?\.\((.*)\);$/);
			if (match && 'A0' === options.profileId) {
				const event = JSON.parse(match[1]);
				for (const item of views) {
					item.adapter.applyProxyEvent(event);
				}
			}
		},
		fetch: companionPool.fetch,
		filename,
		stateRoot: directory
	});
	context.after(() => {
		runtime.dispose();
		nativeAbort.abort();
	});
	for (let n = 1; 4 >= n; n++) {
		const caller = {activeWindowIds: ['A0:1', 'A0:2', 'A0:3', 'A0:4'], endpoint: 'http://127.0.0.1:63071', profileId: 'A0', windowId: `A0:${n}`};
		const win = {
			__ANTIGRAVITY_TOOLS_REQUEST__: async (_tool, message) => runtime.request(message, caller),
			__APP_CONFIG__: {csrfToken: 'tok-a0'},
			__FOLDERS_RPC_PROXY__: true,
			fetch: rendererPool.fetch,
			location: {href: 'http://127.0.0.1:63071/', origin: 'http://127.0.0.1:63071'}
		};
		views.push(new FoldersView(win, {document: createMockDocument(), model}));
	}
	try {
		await Promise.all(views.map(async view => {
			await view.loadViewState();
			await view.readConfig();
			await view.adapter.start();
		}));
		await new Promise(resolve => setTimeout(resolve, 40));
		assert.equal(rendererPool.callCount('http://127.0.0.1:63071'), rendererCallsBeforeProxy);
		assert.equal(rendererPool.activeCount('http://127.0.0.1:63071'), 2);
		assert.equal(companionPool.activeCount('http://127.0.0.1:63071'), 1);
		const createdId = await views[0].adapter.createProject({id: 'p-new', name: 'Created Via Proxy'});
		assert.equal(createdId, 'p-new');
		await views[0].adapter.updateConversation('a0-c1', {title: 'Renamed Via Proxy'});
		assert.equal(views[0].state.summaries.get('a0-c1').annotations.title, 'Renamed Via Proxy');
		views[0].expandFolder('root');
		assert.equal(views[0].state.expanded.has('folder:root'), true);
		assert.equal(views[2].state.expanded.has('folder:root'), false);
	}
	finally {
		for (const view of views) {
			view.dispose();
		}
	}
});
