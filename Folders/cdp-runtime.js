// 2026-10-28 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const crypto = require('node:crypto');
const {EventEmitter} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const {readJsonSafe, writeFileAtomic} = require('../Upgrade/process-io');
// 2026-12-30
// "Relocate runtime Folders state out of Git repository into meta data directory":
// https://github.com/dmitry-ai/antigravity-addons/issues/104
const {DEFAULT_CONFIG_PATH, ensureMigratedConfig, persistConfig, readRawConfigWithBackup} = require('./folders-manager');
const {applyAction, validateConfig} = require('./folders-model');
// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
const {ProfileRpcProxy} = require('./profile-rpc-proxy');
// 2026-11-13
// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
// https://github.com/dmitry-ai/antigravity-addons/issues/25
const disposeExpression = 'window.__PROJECT_FOLDERS_VIEW__?.dispose();delete window.__FOLDERS_RUNTIME_VERSION__;';
// 2026-11-14
// "Extract FolderMenuController and FolderDialogController ES6 classes from FoldersView in Folders/folders-client.js":
// https://github.com/dmitry-ai/antigravity-addons/issues/39
// 2026-11-14
// "Decompose Folders/folders-client.js into FolderStorageClient, FolderTreeRenderer, and folder-drag.js, narrow MutationObserver, and stop idle polling":
// https://github.com/dmitry-ai/antigravity-addons/issues/46
const filenames = ['folders-model.js', 'antigravity-adapter.js', 'folder-menu.js', 'folder-dialogs.js', 'folder-drag.js', 'folders-client.js'];
const inspectExpression = "window.__PROJECT_FOLDERS_VIEW__?.inspect()||{state:'missing',reason:'Folders runtime is not attached'}";
// 2026-12-14 "Implement per-instance FolderViewStateStore and companion caller context propagation": https://github.com/dmitry-ai/antigravity-addons/issues/83
const MAX_INACTIVE_PER_PROFILE = 8;
class FolderViewStateStore {
	// 2026-12-14 "Implement expanded whitelist schema v3 for Folders view state": https://github.com/dmitry-ai/antigravity-addons/issues/88
	/**
	 * @used-by {@link createFoldersRuntime}
	 */
	constructor(filename) {
		Object.assign(this, {filename: path.resolve(filename)});
	}
	/**
	 * @used-by {@link FolderViewStateStore#load}
	 */
	findReclaimableKey(instances, ctx) {
		let r = null;
		let latest = -1;
		if (ctx.endpoint) {
			for (const [key, entry] of Object.entries(instances)) {
				if (key !== ctx.windowId && entry.profileId === ctx.profileId && entry.endpoint && entry.endpoint !== ctx.endpoint && !ctx.activeWindowIds.has(key)) {
					const stamp = Date.parse(entry.updatedAt || '') || 0;
					if (stamp > latest) {
						latest = stamp;
						r = key;
					}
				}
			}
		}
		return r;
	}
	/**
	 * @used-by {@link createFoldersRuntime}
	 */
	load(caller = {}) {
		let r = {schemaVersion: 3};
		const ctx = this.normalizeCaller(caller);
		const state = this.readState();
		const existing = state.instances[ctx.windowId];
		if (existing && existing.profileId === ctx.profileId) {
			if (ctx.endpoint && existing.endpoint && existing.endpoint !== ctx.endpoint) {
				state.instances[ctx.windowId] = {expanded: [...existing.expanded], endpoint: ctx.endpoint, profileId: ctx.profileId, updatedAt: new Date().toISOString()};
				this.writeState(state);
			}
			r = {expanded: [...existing.expanded], schemaVersion: 3};
		}
		else {
			const reclaimKey = this.findReclaimableKey(state.instances, ctx);
			if (reclaimKey) {
				const reclaimed = state.instances[reclaimKey];
				delete state.instances[reclaimKey];
				state.instances[ctx.windowId] = {expanded: [...reclaimed.expanded], endpoint: ctx.endpoint, profileId: ctx.profileId, updatedAt: new Date().toISOString()};
				this.writeState(state);
				r = {expanded: [...reclaimed.expanded], schemaVersion: 3};
			}
		}
		return r;
	}
	/**
	 * @used-by {@link FolderViewStateStore#load}
	 * @used-by {@link FolderViewStateStore#save}
	 */
	normalizeCaller(caller = {}) {
		const windowId = 'string' === typeof caller?.windowId && caller.windowId ? caller.windowId : 'default';
		const profileId = 'string' === typeof caller?.profileId && caller.profileId ? caller.profileId : 'default';
		const endpoint = 'string' === typeof caller?.endpoint && caller.endpoint ? caller.endpoint : null;
		const activeWindowIds = new Set(Array.isArray(caller?.activeWindowIds) ? caller.activeWindowIds.filter(id => 'string' === typeof id && id) : []);
		return {activeWindowIds, endpoint, profileId, windowId};
	}
	/**
	 * @used-by {@link FolderViewStateStore#save}
	 */
	pruneInactive(instances, ctx) {
		const inactive = Object.entries(instances)
			.filter(([key, entry]) => key !== ctx.windowId && entry.profileId === ctx.profileId && !ctx.activeWindowIds.has(key))
			.sort((a, b) => (Date.parse(b[1].updatedAt || '') || 0) - (Date.parse(a[1].updatedAt || '') || 0));
		for (const [key] of inactive.slice(MAX_INACTIVE_PER_PROFILE)) {
			delete instances[key];
		}
	}
	/**
	 * @used-by {@link FolderViewStateStore#load}
	 * @used-by {@link FolderViewStateStore#save}
	 */
	readState({strict = false} = {}) {
		const raw = readJsonSafe(this.filename);
		// 2026-12-29
		// "Enforce crash-safe CDP companion lifecycle in Antigravity Addons":
		// https://github.com/dmitry-ai/antigravity-addons/issues/99
		if (strict && null === raw && fs.existsSync(this.filename)) {
			throw Error('Cannot overwrite unreadable folder view state');
		}
		const instances = {};
		if (3 === raw?.schemaVersion && raw.instances && 'object' === typeof raw.instances && !Array.isArray(raw.instances)) {
			for (const [key, entry] of Object.entries(raw.instances)) {
				if (entry && 'object' === typeof entry && Array.isArray(entry.expanded) && entry.expanded.every(item => 'string' === typeof item)) {
					instances[key] = {
						expanded: [...entry.expanded],
						endpoint: 'string' === typeof entry.endpoint && entry.endpoint ? entry.endpoint : null,
						profileId: 'string' === typeof entry.profileId && entry.profileId ? entry.profileId : 'default',
						updatedAt: 'string' === typeof entry.updatedAt ? entry.updatedAt : ''
					};
				}
			}
		}
		return {instances, schemaVersion: 3};
	}
	/**
	 * @used-by {@link createFoldersRuntime}
	 */
	save(caller = {}, expanded) {
		if (!Array.isArray(expanded) || expanded.some(key => 'string' !== typeof key)) {
			throw Error('Invalid folder view state');
		}
		const ctx = this.normalizeCaller(caller);
		// 2026-12-29
		// "Enforce crash-safe CDP companion lifecycle in Antigravity Addons":
		// https://github.com/dmitry-ai/antigravity-addons/issues/99
		const state = this.readState({strict: true});
		const nextExpanded = [...expanded];
		state.instances[ctx.windowId] = {expanded: nextExpanded, endpoint: ctx.endpoint, profileId: ctx.profileId, updatedAt: new Date().toISOString()};
		this.pruneInactive(state.instances, ctx);
		this.writeState(state);
		return {expanded: nextExpanded, schemaVersion: 3};
	}
	/**
	 * @used-by {@link FolderViewStateStore#load}
	 * @used-by {@link FolderViewStateStore#save}
	 */
	writeState(state) {
		writeFileAtomic(this.filename, JSON.stringify(state));
	}
}
// 2026-11-14
// "Unify Folders domain validation, tree traversal helpers, store checks, and CLI listing/mutations around folders-model.js":
// https://github.com/dmitry-ai/antigravity-addons/issues/31
class FoldersStore extends EventEmitter {
	/**
	 * @used-by {@link createFoldersRuntime}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-storage.test.js')}
	 */
	constructor(filename) {
		super();
		Object.assign(this, {filename: path.resolve(filename), data: null, revision: '', statSignature: null, error: null});
		// 2026-12-30
		// "Relocate runtime Folders state out of Git repository into meta data directory":
		// https://github.com/dmitry-ai/antigravity-addons/issues/104
		if (this.filename === path.resolve(DEFAULT_CONFIG_PATH)) {
			ensureMigratedConfig(this.filename);
		}
		fs.mkdirSync(path.dirname(this.filename), {recursive: true});
		this.reload();
		this.watcher = fs.watch(path.dirname(this.filename), (_event, name) => {
			if (null === name || path.basename(this.filename) === String(name)) {
				clearTimeout(this.timer);
				this.timer = setTimeout(() => this.reload(), 75);
			}
		});
		this.watcher.on('error', error => {
			this.error = error.message;
			this.emit('change', this.snapshot());
		});
	}
	// 2026-11-14
	// "Consolidate Folders module loader, tree indexer, declarative DOM helper, and CAS store/CLI wrappers":
	// https://github.com/dmitry-ai/antigravity-addons/issues/44
	/**
	 * @used-by {@link createFoldersRuntime}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	dispatch(body) {
		this.reloadIfChanged();
		if (this.error) {
			throw Error(this.error);
		}
		if (body.revision && body.revision !== this.revision) {
			throw Error('Folders configuration changed concurrently; reload it and retry');
		}
		const data = applyAction(this.data, body);
		this.revision = persistConfig(this.filename, data, {expectedHash: this.revision, validate: false});
		Object.assign(this, {data, statSignature: this.statKey(), error: null});
		const snap = this.snapshot();
		this.emit('change', snap);
		return {success: true, ...snap};
	}
	/**
	 * @used-by {@link createFoldersRuntime}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-storage.test.js')}
	 */
	dispose() {
		clearTimeout(this.timer);
		this.watcher.close();
		this.removeAllListeners();
	}
	/**
	 * @used-by {@link FoldersStore#constructor}
	 * @used-by {@link FoldersStore#reloadIfChanged}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	reload() {
		const previousRevision = this.revision;
		const previousError = this.error;
		try {
			// 2026-12-30
			// "Relocate runtime Folders state out of Git repository into meta data directory":
			// https://github.com/dmitry-ai/antigravity-addons/issues/104
			let primaryRaw = null;
			let loaded;
			try {
				primaryRaw = fs.existsSync(this.filename) ? fs.readFileSync(this.filename, 'utf8') : '';
				if (0 === primaryRaw.length || primaryRaw.includes('\u0000')) {
					throw Error(`Folders configuration is empty or NUL-corrupted: ${this.filename}`);
				}
				const primaryData = JSON.parse(primaryRaw.replace(/^\uFEFF/, ''));
				validateConfig(primaryData);
				loaded = {data: primaryData, fromBackup: false, raw: primaryRaw};
			}
			catch (primaryError) {
				const canRecover = null === this.data || null === primaryRaw || 0 === primaryRaw.length || primaryRaw.includes('\u0000');
				if (!canRecover || !fs.existsSync(this.filename + '.bak')) {
					throw primaryError;
				}
				loaded = readRawConfigWithBackup(this.filename);
			}
			if (loaded.fromBackup) {
				writeFileAtomic(this.filename, loaded.raw, {sync: true});
			}
			Object.assign(this, {data: loaded.data, revision: crypto.createHash('sha256').update(loaded.raw).digest('hex'), statSignature: this.statKey(), error: null});
		}
		catch (error) {
			this.statSignature = null;
			this.error = error.message;
		}
		if (previousRevision !== this.revision || previousError !== this.error) {
			this.emit('change', this.snapshot());
		}
		return this.snapshot();
	}
	/**
	 * @used-by {@link FoldersStore#dispatch}
	 * @used-by {@link createFoldersRuntime}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	reloadIfChanged() {
		const signature = this.statKey();
		return !this.error && this.data && signature && signature === this.statSignature ? this.snapshot() : this.reload();
	}
	/**
	 * @used-by {@link FoldersStore#constructor}
	 * @used-by {@link FoldersStore#dispatch}
	 * @used-by {@link FoldersStore#reloadIfChanged}
	 * @used-by {@link FoldersStore#reload}
	 */
	snapshot() {
		return {schemaVersion: 2, revision: this.revision, data: this.data, error: this.error};
	}
	/**
	 * @used-by {@link FoldersStore#dispatch}
	 * @used-by {@link FoldersStore#reloadIfChanged}
	 * @used-by {@link FoldersStore#reload}
	 */
	statKey() {
		let r = null;
		try {
			const stat = fs.statSync(this.filename);
			r = `${stat.mtimeMs}:${stat.size}`;
		}
		catch {}
		return r;
	}
}
// 2026-10-28
// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
// https://github.com/dmitry-ai/antigravity-addons/issues/10
// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
/**
 * @used-by Folders/tool.json
 * @used-by {@link import('../Upgrade/cdp-companion.js').Companion#loadModules}
 * @used-by {@link import('../Upgrade/test-cdp-runtime.js')}
 * @used-by {@link import('./architecture.test.js')}
 * @used-by {@link import('./browser-fixture.js')}
 * @used-by {@link import('./folders-storage.test.js')}
 * @used-by {@link import('./verify.js')}
 * @uses {@link import('./folders-client.js').FoldersView#notifyUpdate}
 * @uses {@link import('./folders-client.js').FoldersView#reportAction}
 */
const createFoldersRuntime = ({broadcast, fetch, filename = DEFAULT_CONFIG_PATH, invalidate, report, stateRoot = path.join(__dirname, 'state')}) => {
	const store = new FoldersStore(filename);
	// 2026-12-14 "Implement per-instance FolderViewStateStore and companion caller context propagation": https://github.com/dmitry-ai/antigravity-addons/issues/83
	const viewStore = new FolderViewStateStore(path.join(stateRoot, 'folders-view.json'));
	const rpcProxy = new ProfileRpcProxy({broadcast, fetch});
	// 2026-11-13
	// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
	// https://github.com/dmitry-ai/antigravity-addons/issues/25
	const watchedNames = new Set([...filenames, 'folders-view.css']);
	let watchTimer;
	const assetWatcher = fs.watch(__dirname, (_event, name) => {
		if (null === name || watchedNames.has(String(name))) {
			clearTimeout(watchTimer);
			watchTimer = setTimeout(() => invalidate?.(), 75);
		}
	});
	assetWatcher.on('error', error => report?.(error.message));
	// 2026-11-14
	// "Merge Folders browser UI layer (folders-client.js + folders-view.js) and purge dead v1 Less selectors":
	// https://github.com/dmitry-ai/antigravity-addons/issues/34
	store.on('change', snapshot => {
		invalidate?.();
		broadcast(`window.__FOLDERS_REVISION__=${JSON.stringify(snapshot.revision)};window.__PROJECT_FOLDERS_VIEW__?.notifyUpdate(${JSON.stringify(snapshot.data || {folders: [], projectFolderMap: {}})},${JSON.stringify(snapshot.revision)});window.__PROJECT_FOLDERS_VIEW__?.reportAction(${JSON.stringify(snapshot.error)});`);
	});
	return {
		dispose: () => {
			clearTimeout(watchTimer);
			assetWatcher.close();
			rpcProxy.dispose();
			store.dispose();
		},
		disposeExpression,
		inspectExpression,
		reportExpression,
		// 2026-11-14
		// "Fix GET_VIEW_STATE persistence, synchronize Folders revisions, throttle runtime.json writes, and exclude data from runtimeVersion()":
		// https://github.com/dmitry-ai/antigravity-addons/issues/38
		// 2026-12-14 "Implement per-instance FolderViewStateStore and companion caller context propagation": https://github.com/dmitry-ai/antigravity-addons/issues/83
		// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
		request(message, caller) {
			let r;
			if ('GET_VIEW_STATE' === message.method) {
				r = viewStore.load(caller);
			}
			else if ('POST' === message.method) {
				r = store.dispatch(message.body);
			}
			else if ('GET' === message.method) {
				const result = store.reloadIfChanged();
				if (result.error) {
					throw Error(result.error);
				}
				r = message.knownRevision && message.knownRevision === result.revision
					? {schemaVersion: 2, notModified: true, revision: result.revision}
					: result;
			}
			else if ('SET_VIEW_STATE' === message.method) {
				r = viewStore.save(caller, message.body?.expanded);
			}
			else if ('RPC_SUBSCRIBE' === message.method) {
				r = rpcProxy.subscribe(caller, message.body);
			}
			else if ('RPC_READ_PROJECTS' === message.method) {
				r = rpcProxy.readProjects(caller, message.body);
			}
			else if ('RPC_CALL' === message.method) {
				r = rpcProxy.callRpc(caller, message.body);
			}
			else {
				throw Error('Unknown Folders storage request');
			}
			return r;
		},
		source: () => rendererSource(store.data || {folders: [], projectFolderMap: {}}, {error: store.error, revision: store.revision, rpcProxy: true}),
		styleSheet,
		syncProfiles: activeProfileIds => rpcProxy.syncProfiles(activeProfileIds)
	};
};
// 2026-11-14
// "Unify Folders domain validation, tree traversal helpers, store checks, and CLI listing/mutations around folders-model.js":
// https://github.com/dmitry-ai/antigravity-addons/issues/31
// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
/**
 * @used-by {@link createFoldersRuntime}
 * @used-by {@link import('./architecture.test.js')}
 * @used-by {@link import('./browser-fixture.js').openFixture}
 * @used-by {@link import('./browser-fixture.js')}
 * @used-by {@link import('./verify.js')}
 * @uses {@link import('./antigravity-adapter.js').AntigravityAdapter#syncProxy}
 * @uses {@link import('./folders-client.js').FoldersView#dispose}
 * @uses {@link import('./folders-client.js').FoldersView#notifyUpdate}
 * @uses {@link import('./folders-client.js').FoldersView#reportAction}
 * @uses {@link import('./folders-client.js').FoldersView#updateStatus}
 * @uses {@link import('./folders-client.js').installFoldersView}
 */
const rendererSource = (data, {error = null, revision = '', rpcProxy = false} = {}) => {
	// 2026-11-14
	// "Consolidate Folders module loader, tree indexer, declarative DOM helper, and CAS store/CLI wrappers":
	// https://github.com/dmitry-ai/antigravity-addons/issues/44
	const entries = filenames.map(name => `${JSON.stringify('./' + path.basename(name, '.js'))}:(module,exports,require)=>{\n${fs.readFileSync(path.join(__dirname, name), 'utf8')}\n}`).join(',');
	const bundle = `(()=>{const mods={${entries}},cache={},req=id=>{let m=cache[id];if(!m){m=cache[id]={exports:{}};mods[id](m,m.exports,req);}return m.exports;};req('./folders-client').installFoldersView();})()`;
	const version = crypto.createHash('sha256').update(`${bundle}\nproxy:${rpcProxy ? '1' : '0'}`).digest('hex');
	// 2026-11-14
	// "Fix GET_VIEW_STATE persistence, synchronize Folders revisions, throttle runtime.json writes, and exclude data from runtimeVersion()":
	// https://github.com/dmitry-ai/antigravity-addons/issues/38
	const revisionAssignment = revision ? `window.__FOLDERS_REVISION__=${JSON.stringify(revision)};` : '';
	// 2026-11-14
	// "Decompose Folders/folders-client.js into FolderStorageClient, FolderTreeRenderer, and folder-drag.js, narrow MutationObserver, and stop idle polling":
	// https://github.com/dmitry-ai/antigravity-addons/issues/46
	const errorAssignment = `window.__FOLDERS_CONFIG_ERROR__=${JSON.stringify(error)};`;
	const proxyAssignment = `window.__FOLDERS_RPC_PROXY__=${rpcProxy ? 'true' : 'false'};`;
	const resyncProxy = rpcProxy ? "window.__PROJECT_FOLDERS_VIEW__?.adapter?.syncProxy?.().catch?.(error=>window.__PROJECT_FOLDERS_VIEW__?.updateStatus?.('projects',error.message));" : '';
	return `(() => {let r;if('/onboarding'===location.pathname||location.pathname.startsWith('/onboarding/')){window.__PROJECT_FOLDERS_VIEW__?.dispose();delete window.__FOLDERS_RUNTIME_VERSION__;r={attached:false,reason:'onboarding'};}else if(${JSON.stringify(version)}===window.__FOLDERS_RUNTIME_VERSION__){${revisionAssignment}${errorAssignment}${proxyAssignment}window.__PROJECT_FOLDERS_VIEW__?.notifyUpdate(${JSON.stringify(data)},${JSON.stringify(revision)});window.__PROJECT_FOLDERS_VIEW__?.reportAction(${JSON.stringify(error)});${resyncProxy}r={attached:true};}else if(window.__PROJECT_FOLDERS_VIEW__?.activeModal||window.__PROJECT_FOLDERS_VIEW__?.activeMenu){r={attached:false,reason:'user-dialog'};}else{window.__PROJECT_FOLDERS_VIEW__?.dispose();${revisionAssignment}${errorAssignment}${proxyAssignment}window.__PROJECT_FOLDERS_DATA__=${JSON.stringify(data)};\n${bundle}\n;window.__FOLDERS_RUNTIME_VERSION__=${JSON.stringify(version)};r={attached:true};}return r;})()`;
};
/**
 * @used-by {@link createFoldersRuntime}
 * @uses {@link import('./folders-client.js').FoldersView#reportAction}
 */
const reportExpression = message => `window.__PROJECT_FOLDERS_VIEW__?.reportAction(${JSON.stringify(message)});`;
// 2026-11-14
// "Replace Less build pipeline and tracked CSS/style.css with native Chromium CSS concatenated in memory":
// https://github.com/dmitry-ai/antigravity-addons/issues/43
/**
 * @used-by {@link createFoldersRuntime}
 * @used-by {@link import('./browser-fixture.js').openFixture}
 * @used-by {@link import('./browser-fixture.js')}
 */
const styleSheet = () => fs.readFileSync(path.join(__dirname, 'folders-view.css'), 'utf8');
Object.assign(createFoldersRuntime, {FolderViewStateStore, FoldersStore, disposeExpression, filenames, inspectExpression, rendererSource, reportExpression, styleSheet});
module.exports = createFoldersRuntime;
