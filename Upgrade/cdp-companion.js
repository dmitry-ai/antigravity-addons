// 2026-10-28 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {openTargetSession} = require('./cdp-client');
const {isPidAlive, readJsonSafe, writeFileAtomic} = require('./process-io');
const registry = require('./registry');
const {shellProbe, isShell} = require('./antigravity-shell');
const {discoverEndpoints} = require('./profile-endpoints');
// 2026-10-28
// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
// https://github.com/dmitry-ai/antigravity-addons/issues/10
// 2026-11-26 "Isolate launcher test state and block worktree companion hijacking": https://github.com/dmitry-ai/antigravity-addons/issues/74
// 2026-12-14 "Default resolveStateRoot and createTempDir to Upgrade/state instead of APPDATA/TEMP": https://github.com/dmitry-ai/antigravity-addons/issues/90
/**
 * @used-by {@link import('./cdp-companion.js')}
 * @used-by {@link import('./runtime-control.js').ensureRunning}
 * @used-by {@link import('./runtime-control.js').stopRuntime}
 * @used-by {@link import('./runtime-control.js')}
 * @used-by {@link import('./test-cdp-runtime.js')}
 */
const resolveStateRoot = (env = process.env) => {
	const explicit = String(env?.ANTIGRAVITY_TOOLS_STATE_DIR || '').trim();
	return explicit ? path.resolve(explicit) : path.join(__dirname, 'state');
};
const stateRoot = resolveStateRoot();
const binding = '__antigravityToolsCall';
// 2026-10-28
// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
// https://github.com/dmitry-ai/antigravity-addons/issues/10
/**
 * @used-by {@link Companion#constructor}
 * @used-by {@link import('../Multi-Account/launcher.test.js')}
 * @used-by {@link import('./runtime-control.js').ensureRunning}
 * @used-by {@link import('./runtime-control.js')}
 * @used-by {@link import('./test-cdp-runtime.js')}
 */
const runtimeVersion = () => {
	// 2026-11-13
	// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
	// https://github.com/dmitry-ai/antigravity-addons/issues/25
	// 2026-11-14
	// "Fix GET_VIEW_STATE persistence, synchronize Folders revisions, throttle runtime.json writes, and exclude data from runtimeVersion()":
	// https://github.com/dmitry-ai/antigravity-addons/issues/38
	// 2026-11-14
	// "Break Upgrade and Multi-Account circular dependency, replace bootstrap.toString() with require, and split update-guard.js":
	// https://github.com/dmitry-ai/antigravity-addons/issues/40
	// 2026-11-19
	// "Bridge Upgrade and OAuth renderer attach through main-process WebContents debugger":
	// https://github.com/dmitry-ai/antigravity-addons/issues/52
	const core = ['antigravity-shell.js', 'cdp-client.js', 'cdp-companion.js', 'main-debugger-bridge.js', 'process-io.js', 'profile-endpoints.js', 'profiles.js', 'registry.js', 'runtime-health.js'].map(filename => path.join(__dirname, filename));
	// 2026-11-14
	// "Replace Less build pipeline and tracked CSS/style.css with native Chromium CSS concatenated in memory":
	// https://github.com/dmitry-ai/antigravity-addons/issues/43
	const modules = registry.discover().flatMap(tool => [tool.manifest, tool.cdp, ...(tool.runtimeFiles || [])].filter(Boolean));
	return crypto.createHash('sha256').update([...new Set([...core, ...modules])].map(filename => filename + '\n' + fs.readFileSync(filename, 'utf8')).join('\n')).digest('hex');
};
// 2026-10-28
// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
// https://github.com/dmitry-ai/antigravity-addons/issues/10
// 2026-10-31
// "Add Project settings action to project context menu in Folders":
// https://github.com/dmitry-ai/antigravity-addons/issues/17
// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
const bridgeSource = `(() => {
if(window.__ANTIGRAVITY_TOOLS_BRIDGE_VERSION__===2){window.__ANTIGRAVITY_TOOLS_RETRY__?.();return;}
const pending=window.__ANTIGRAVITY_TOOLS_PENDING__||(window.__ANTIGRAVITY_TOOLS_PENDING__=new Map());let sequence=window.__ANTIGRAVITY_TOOLS_SEQ__||0;
window.__ANTIGRAVITY_TOOLS_REQUEST__=(tool,message)=>new Promise((resolve,reject)=>{const id=++sequence;window.__ANTIGRAVITY_TOOLS_SEQ__=sequence;const timeout=String(message?.method||'').startsWith('RPC_')?35000:15000;const timer=setTimeout(()=>{pending.delete(id);reject(Error('Tools storage did not respond; run Upg to reconnect'));},timeout);pending.set(id,{resolve,reject,timer,tool,message});window.${binding}(JSON.stringify({id,tool,message}));});
window.__ANTIGRAVITY_TOOLS_RETRY__=()=>{for(const [id,item] of pending)if(item.tool)window.${binding}(JSON.stringify({id,tool:item.tool,message:item.message}));};
window.__ANTIGRAVITY_TOOLS_DELIVER__=reply=>{const request=pending.get(reply.id);if(!request)return;pending.delete(reply.id);clearTimeout(request.timer);reply.error?request.reject(Error(reply.error)):request.resolve(reply.result);};
window.__ANTIGRAVITY_TOOLS_BRIDGE_VERSION__=2;
})()`;
// 2026-10-28
// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
// https://github.com/dmitry-ai/antigravity-addons/issues/10
class Companion {
	// 2026-11-26 "Isolate launcher test state and block worktree companion hijacking": https://github.com/dmitry-ai/antigravity-addons/issues/74
	/**
	 * @used-by {@link import('./cdp-companion.js')}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 */
	constructor({root = resolveStateRoot()} = {}) {
		this.root = root;
		this.connections = new Map();
		this.modules = new Map();
		this.errors = {};
		// 2026-11-13
		// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
		// https://github.com/dmitry-ai/antigravity-addons/issues/25
		this.generation = 1;
		this.instance = crypto.randomUUID();
		// 2026-11-14
		// "Fix GET_VIEW_STATE persistence, synchronize Folders revisions, throttle runtime.json writes, and exclude data from runtimeVersion()":
		// https://github.com/dmitry-ai/antigravity-addons/issues/38
		this.lastStateSignature = '';
		this.lastStateWriteTime = 0;
		this.version = runtimeVersion();
		this.ownsLock = false;
		this.stopped = false;
	}
	// 2026-10-28
	// "Implement same-user isolated profile A6 with headless file-based token storage, OAuth callback bridge, window-identity badge icon, and sidebar section filters":
	// https://github.com/dmitry-ai/antigravity-addons/issues/12
	/**
	 * @used-by {@link Companion#tick}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 */
	async attach(target) {
		const key = target.key || target.id;
		// 2026-11-19
		// "Bridge Upgrade and OAuth renderer attach through main-process WebContents debugger":
		// https://github.com/dmitry-ai/antigravity-addons/issues/52
		const cdp = await openTargetSession(target, {ownerKey: 'companion:' + key});
		const r = {
			cdp,
			id: key,
			profileId: target.profileId || 'A0',
			endpoint: target.endpoint,
			email: target.email,
			sources: new Map(),
			sheets: new Map(),
			// 2026-11-13
			// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
			// https://github.com/dmitry-ai/antigravity-addons/issues/25
			pending: [],
			bootstrappedGeneration: 0,
			shell: false,
			booting: false
		};
		this.connections.set(key, r);
		try {
			const frame = await cdp.call('Page.getFrameTree');
			r.frameId = frame.frameTree.frame.id;
			cdp.on('close', () => {
				if (this.connections.get(key) === r) {
					this.connections.delete(key);
				}
				delete this.errors[key];
			});
			cdp.on('Runtime.executionContextCreated', ({context}) => {
				if (context.auxData?.isDefault && context.auxData?.frameId === r.frameId) {
					r.contextId = context.id;
				}
			});
			cdp.on('Runtime.executionContextsCleared', () => {
				r.contextId = null;
				r.sources.clear();
				r.sheets.clear();
				r.pending = [];
				r.bootstrappedGeneration = 0;
				r.shell = false;
			});
			cdp.on('Page.frameNavigated', ({frame: nextFrame}) => {
				if (!nextFrame.parentId) {
					r.frameId = nextFrame.id;
					r.sources.clear();
					r.sheets.clear();
					r.pending = [];
					r.bootstrappedGeneration = 0;
				}
			});
			cdp.on('Page.domContentEventFired', () => {
				void this.bootstrap(r).catch(error => {
					this.errors[key] = error.message;
				});
			});
			cdp.on('Runtime.bindingCalled', event => {
				void this.handleRequest(r, event).catch(error => {
					this.errors[key] = error.message;
				});
			});
			await cdp.call('Runtime.enable');
			await cdp.call('Page.enable');
			await cdp.call('DOM.enable');
			await cdp.call('CSS.enable');
			await cdp.call('Runtime.addBinding', {name: binding});
			await this.bootstrap(r);
		}
		catch (error) {
			cdp.close();
			if (this.connections.get(key) === r) {
				this.connections.delete(key);
			}
			throw error;
		}
		return r;
	}
	// 2026-10-28
	// "Implement same-user isolated profile A6 with headless file-based token storage, OAuth callback bridge, window-identity badge icon, and sidebar section filters":
	// https://github.com/dmitry-ai/antigravity-addons/issues/12
	// 2026-11-13
	// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
	// https://github.com/dmitry-ai/antigravity-addons/issues/25
	/**
	 * @used-by {@link Companion#attach}
	 * @used-by {@link Companion#tick}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 */
	async bootstrap(connection) {
		if (!connection.booting && !connection.cdp.closed) {
			connection.booting = true;
			try {
				const info = await connection.cdp.evaluate(shellProbe);
				if (isShell(info)) {
					connection.shell = true;
					const activeIds = [...this.modules.keys()];
					await connection.cdp.evaluate(`window.__ANTIGRAVITY_TOOLS_PROFILE__=${JSON.stringify({id: connection.profileId, email: connection.email})};(()=>{const active=${JSON.stringify(activeIds)},unload=window.__ANTIGRAVITY_TOOLS_UNLOAD__;if(unload){for(const [id,fn] of Object.entries(unload)){if(!active.includes(id)){fn();delete unload[id];}}}})()`);
					await connection.cdp.evaluate(bridgeSource);
					const styles = [...this.modules.values()].filter(runtime => runtime.styleSheet).map(runtime => runtime.styleSheet()).join('\n');
					const styleHash = crypto.createHash('sha256').update(styles).digest('hex');
					if (connection.sources.get(':styles') !== styleHash) {
						let sheet = connection.sheets.get(':styles');
						if (!sheet) {
							sheet = (await connection.cdp.call('CSS.createStyleSheet', {frameId: connection.frameId, force: true})).styleSheetId;
							connection.sheets.set(':styles', sheet);
						}
						await connection.cdp.call('CSS.setStyleSheetText', {styleSheetId: sheet, text: styles});
						connection.sources.set(':styles', styleHash);
					}
					const pending = [];
					for (const [id, runtime] of this.modules) {
						if (runtime.source) {
							const source = runtime.source();
							const hash = crypto.createHash('sha256').update(source).digest('hex');
							if (connection.sources.get(id) !== hash) {
								const registerUnload = runtime.disposeExpression ? `;(window.__ANTIGRAVITY_TOOLS_UNLOAD__||={})[${JSON.stringify(id)}]=()=>{${runtime.disposeExpression}};` : '';
								const attached = await connection.cdp.evaluate(`window.__ANTIGRAVITY_TOOLS_INSPECTOR_STYLES__=true${registerUnload}\n${source}`);
								if (false === attached?.attached) {
									pending.push({id, reason: attached.reason});
								}
								else {
									connection.sources.set(id, hash);
								}
							}
						}
					}
					connection.pending = pending;
					connection.bootstrappedGeneration = this.generation;
					await connection.cdp.evaluate(`window.__ANTIGRAVITY_TOOLS_STATUS__=${JSON.stringify({architecture: 1, tools: activeIds, pending, stylesHash: styleHash})}`);
					delete this.errors[connection.id];
				}
			}
			finally {
				connection.booting = false;
			}
		}
	}
	// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
	/**
	 * @used-by {@link Companion#loadModules}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 */
	async broadcast(source, {profileId} = {}) {
		await Promise.allSettled([...this.connections.values()].filter(item => item.shell && (!profileId || item.profileId === profileId)).map(item => item.cdp.evaluate(source)));
	}
	/**
	 * @used-by {@link Companion#tick}
	 * @used-by {@link import('./cdp-companion.js')}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 */
	async dispose() {
		if (!this.stopped) {
			this.stopped = true;
			clearTimeout(this.timer);
			// 2026-12-29
			// "Enforce crash-safe CDP companion lifecycle in Antigravity Addons":
			// https://github.com/dmitry-ai/antigravity-addons/issues/99
			try {
				await Promise.allSettled([...this.connections.values()].filter(connection => connection.shell).map(async connection => {
					// 2026-10-31
					// "Add Project settings action to project context menu in Folders":
					// https://github.com/dmitry-ai/antigravity-addons/issues/17
					// 2026-11-13
					// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
					// https://github.com/dmitry-ai/antigravity-addons/issues/25
					await connection.cdp.evaluate('for(const fn of Object.values(window.__ANTIGRAVITY_TOOLS_UNLOAD__||{}))fn();delete window.__ANTIGRAVITY_TOOLS_UNLOAD__;delete window.__ANTIGRAVITY_TOOLS_BRIDGE_VERSION__;delete window.__ANTIGRAVITY_TOOLS_REQUEST__;delete window.__ANTIGRAVITY_TOOLS_RETRY__;delete window.__ANTIGRAVITY_TOOLS_DELIVER__;delete window.__ANTIGRAVITY_TOOLS_STATUS__;');
					const sheet = connection.sheets.get(':styles');
					if (sheet) {
						await connection.cdp.call('CSS.setStyleSheetText', {styleSheetId: sheet, text: ''});
					}
				}));
				for (const connection of this.connections.values()) {
					connection.cdp.close();
				}
				this.connections.clear();
				for (const runtime of this.modules.values()) {
					try {
						runtime.dispose?.();
					}
					catch {}
				}
				this.modules.clear();
				try {
					this.writeState('stopped');
				}
				catch {}
			}
			finally {
				if (this.ownsLock) {
					this.ownsLock = false;
					const lockfile = path.join(this.root, 'instance.lock');
					const current = readJsonSafe(lockfile);
					if (!current || current.instance === this.instance) {
						fs.rmSync(lockfile, {force: true});
					}
				}
			}
		}
	}
	/**
	 * @used-by {@link Companion#attach}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 */
	async handleRequest(connection, event) {
		if (event.name === binding && event.executionContextId === connection.contextId && connection.shell) {
			const request = JSON.parse(event.payload);
			if (!Number.isSafeInteger(request.id) || 0 >= request.id || 'string' !== typeof request.tool) {
				throw Error('Invalid Tools request envelope');
			}
			const reply = {id: request.id};
			try {
				const runtime = this.modules.get(request.tool);
				if (!runtime?.request) {
					throw Error('Unknown Tools storage channel');
				}
				// 2026-12-14 "Implement per-instance FolderViewStateStore and companion caller context propagation": https://github.com/dmitry-ai/antigravity-addons/issues/83
				reply.result = await runtime.request(request.message, {
					activeWindowIds: [...this.connections.keys()],
					endpoint: connection.endpoint || null,
					profileId: connection.profileId || 'A0',
					windowId: connection.id || null
				});
			}
			catch (error) {
				reply.error = error.message;
			}
			await connection.cdp.evaluate(`window.__ANTIGRAVITY_TOOLS_DELIVER__?.(${JSON.stringify(reply)})`);
		}
	}
	// 2026-11-13
	// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
	// https://github.com/dmitry-ai/antigravity-addons/issues/25
	/**
	 * @used-by {@link Companion#loadModules}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 */
	invalidate() {
		this.generation++;
	}
	// 2026-11-13
	// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
	// https://github.com/dmitry-ai/antigravity-addons/issues/25
	/**
	 * @used-by {@link Companion#start}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 * @uses {@link import('../CSS/cdp-runtime.js')} (createCssRuntime)
	 * @uses {@link import('../Folders/cdp-runtime.js')} (createFoldersRuntime)
	 * @uses {@link import('../Titlebar-Badges/cdp-runtime.js')} (createTitlebarBadgesRuntime)
	 */
	loadModules() {
		for (const tool of registry.discover()) {
			if (!tool.cdp) {
				throw Error(`Tool ${tool.id} has no CDP runtime adapter`);
			}
			const runtime = require(tool.cdp)({
				stateRoot: this.root,
				broadcast: (source, options) => this.broadcast(source, options),
				invalidate: () => this.invalidate(),
				report: message => {
					if (!message) {
						delete this.errors[tool.id];
					}
					else {
						this.errors[tool.id] = message;
					}
					for (const item of this.modules.values()) {
						if (item.reportExpression) {
							void this.broadcast(item.reportExpression(message));
						}
					}
				}
			});
			this.modules.set(tool.id, runtime);
		}
	}
	/**
	 * @used-by Upgrade/run-companion.ps1
	 * @used-by {@link import('./cdp-companion.js')}
	 * @used-by {@link import('./runtime-control.js').ensureRunning}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 */
	async start() {
		let r = false;
		result: {
			fs.mkdirSync(this.root, {recursive: true});
			const lockfile = path.join(this.root, 'instance.lock');
			const payload = JSON.stringify({pid: process.pid, instance: this.instance});
			// 2026-12-29
			// "Enforce crash-safe CDP companion lifecycle in Antigravity Addons":
			// https://github.com/dmitry-ai/antigravity-addons/issues/99
			const acquireLock = () => {
				let ok = false;
				try {
					fs.writeFileSync(lockfile, payload, {flag: 'wx'});
					ok = true;
				}
				catch (error) {
					if ('EEXIST' !== error?.code) {
						throw error;
					}
					const previous = readJsonSafe(lockfile);
					let ageMs = Infinity;
					try {
						ageMs = Date.now() - fs.statSync(lockfile).mtimeMs;
					}
					catch {}
					if (!(previous && isPidAlive(previous.pid)) && (previous || 2000 <= ageMs)) {
						try {
							const staleName = `${lockfile}.stale.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
							fs.renameSync(lockfile, staleName);
							fs.rmSync(staleName, {force: true});
						}
						catch {}
						try {
							fs.writeFileSync(lockfile, payload, {flag: 'wx'});
							ok = true;
						}
						catch (retryError) {
							if ('EEXIST' !== retryError?.code) {
								throw retryError;
							}
						}
					}
				}
				return ok;
			};
			if (!acquireLock()) {
				break result;
			}
			this.ownsLock = true;
			try {
				this.loadModules();
				this.writeState('starting');
			}
			catch (error) {
				for (const runtime of this.modules.values()) {
					try {
						runtime.dispose?.();
					}
					catch {}
				}
				this.modules.clear();
				this.errors.runtime = error.message;
				try {
					this.writeState('error');
				}
				catch {}
				this.ownsLock = false;
				fs.rmSync(lockfile, {force: true});
				throw error;
			}
			const cycle = async () => {
				if (!this.stopped) {
					try {
						await this.tick();
					}
					catch (error) {
						this.errors.runtime = error.message;
						try {
							this.writeState('error');
						}
						catch {}
					}
					if (!this.stopped) {
						this.timer = setTimeout(cycle, 1500);
					}
				}
			};
			await cycle();
			r = true;
		}
		return r;
	}
	/**
	 * @used-by {@link Companion#start}
	 * @used-by {@link import('./test-cdp-runtime.js')}
	 */
	async tick() {
		result: {
			const controlFile = path.join(this.root, 'control.json');
			// 2026-12-29
			// "Enforce crash-safe CDP companion lifecycle in Antigravity Addons":
			// https://github.com/dmitry-ai/antigravity-addons/issues/99
			if (fs.existsSync(controlFile)) {
				let control = null;
				try {
					control = readJsonSafe(controlFile);
				}
				finally {
					fs.rmSync(controlFile, {force: true});
				}
				if (control?.instance === this.instance && 'stop' === control.action) {
					await this.dispose();
					break result;
				}
			}
			// 2026-10-28
			// "Implement same-user isolated profile A6 with headless file-based token storage, OAuth callback bridge, window-identity badge icon, and sidebar section filters":
			// https://github.com/dmitry-ai/antigravity-addons/issues/12
			const profiles = await discoverEndpoints();
			const pages = profiles.flatMap(profile => profile.pages.map(page => ({
				...page,
				key: `${profile.id}:${page.id}`,
				profileId: profile.id,
				endpoint: profile.endpoint,
				email: profile.email
			})));
			const current = new Set(pages.map(page => page.key));
			delete this.errors.runtime;
			for (const id of Object.keys(this.errors)) {
				if (!current.has(id) && !this.modules.has(id)) {
					delete this.errors[id];
				}
			}
			for (const profile of profiles) {
				if (profile.error) {
					this.errors[profile.id] = profile.error;
				}
			}
			for (const [id, connection] of this.connections) {
				if (!current.has(id) || pages.find(page => page.key === id)?.endpoint !== connection.endpoint) {
					connection.cdp.close();
					this.connections.delete(id);
				}
			}
			await Promise.all(pages.map(async page => {
				try {
					const connection = this.connections.get(page.key);
					if (!connection || connection.cdp.closed) {
						await this.attach(page);
					}
					// 2026-11-13
					// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
					// https://github.com/dmitry-ai/antigravity-addons/issues/25
					else if (!connection.shell || connection.pending?.length || connection.bootstrappedGeneration !== this.generation) {
						await this.bootstrap(connection);
					}
				}
				catch (error) {
					this.errors[page.key] = error.message;
				}
			}));
			this.profileStates = profiles.map(({id, state, appVersion, error}) => ({
				id,
				state,
				appVersion,
				error,
				windows: [...this.connections.values()].filter(connection => connection.profileId === id && connection.shell).length
			}));
			// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
			const activeProfiles = new Set([...this.connections.values()].filter(connection => connection.shell).map(connection => connection.profileId));
			for (const runtime of this.modules.values()) {
				runtime.syncProfiles?.(activeProfiles);
			}
			// 2026-11-14
			// "Fix GET_VIEW_STATE persistence, synchronize Folders revisions, throttle runtime.json writes, and exclude data from runtimeVersion()":
			// https://github.com/dmitry-ai/antigravity-addons/issues/38
			this.writeState(Object.keys(this.errors).length ? 'error' : [...this.connections.values()].some(item => item.shell) ? 'connected' : pages.length ? 'waiting-for-shell' : 'waiting-for-antigravity', {}, {throttleMs: 10000});
		}
	}
	// 2026-10-28
	// "Implement same-user isolated profile A6 with headless file-based token storage, OAuth callback bridge, window-identity badge icon, and sidebar section filters":
	// https://github.com/dmitry-ai/antigravity-addons/issues/12
	// 2026-11-13
	// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
	// https://github.com/dmitry-ai/antigravity-addons/issues/25
	// 2026-11-14
	// "Fix GET_VIEW_STATE persistence, synchronize Folders revisions, throttle runtime.json writes, and exclude data from runtimeVersion()":
	// https://github.com/dmitry-ai/antigravity-addons/issues/38
	/**
	 * @used-by {@link Companion#dispose}
	 * @used-by {@link Companion#start}
	 * @used-by {@link Companion#tick}
	 */
	writeState(state, extra = {}, {throttleMs = 0} = {}) {
		const signature = JSON.stringify({
			state,
			windows: this.connections.size,
			profiles: this.profileStates || [],
			tools: [...this.modules.keys()],
			errors: this.errors,
			extra
		});
		const now = Date.now();
		if (0 >= throttleMs || signature !== this.lastStateSignature || throttleMs <= now - this.lastStateWriteTime) {
			const record = {
				schemaVersion: 1,
				instance: this.instance,
				version: this.version,
				pid: process.pid,
				runtimePath: __filename,
				state,
				updated: new Date(now).toISOString(),
				windows: this.connections.size,
				profiles: this.profileStates || [],
				tools: [...this.modules.keys()],
				errors: this.errors,
				...extra
			};
			writeFileAtomic(path.join(this.root, 'runtime.json'), JSON.stringify(record, null, 2));
			this.lastStateSignature = signature;
			this.lastStateWriteTime = now;
		}
	}
}
if (module === require.main) {
	const runtime = new Companion();
	runtime.start().catch(error => {
		console.error(error.stack);
		process.exitCode = 1;
	});
	process.on('SIGINT', () => runtime.dispose());
	process.on('SIGTERM', () => runtime.dispose());
}
// 2026-11-26 "Isolate launcher test state and block worktree companion hijacking": https://github.com/dmitry-ai/antigravity-addons/issues/74
module.exports = {Companion, bridgeSource, resolveStateRoot, runtimeVersion, stateRoot};
