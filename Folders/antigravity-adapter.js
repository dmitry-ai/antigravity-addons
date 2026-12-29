// 2026-10-28 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const defaultModel = require('./folders-model');
// 2026-10-28
// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
// https://github.com/dmitry-ai/antigravity-addons/issues/10
// 2026-11-14
// "Convert createAdapter in Folders/antigravity-adapter.js into ConnectSummaryStream and AntigravityAdapter ES6 classes":
// https://github.com/dmitry-ai/antigravity-addons/issues/36
class AntigravityAdapter {
	// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
	/**
	 * @used-by {@link createAdapter}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	constructor({window: win, fetch: explicitFetch, model = defaultModel, onProjects = () => {}, onSummaries = () => {}, onSummaryDelta = () => {}, onStatus = () => {}}) {
		this.contract = 'antigravity-local-rpc-v2';
		this.service = '/exa.language_server_pb.LanguageServerService/';
		this.lifetime = new AbortController();
		this.summaries = new Map();
		const request = explicitFetch || ('function' === typeof win?.fetch ? (...args) => win.fetch(...args) : null);
		const useProxy = true === win?.__FOLDERS_RPC_PROXY__ && 'function' === typeof win?.__ANTIGRAVITY_TOOLS_REQUEST__ && undefined === explicitFetch;
		Object.assign(this, {
			cachedIdsKey: null,
			cachedPolls: 0,
			cachedProjects: null,
			model,
			onProjects,
			onStatus,
			onSummaries,
			onSummaryDelta,
			poll: null,
			projectsPromise: null,
			request,
			stopped: false,
			useProxy,
			win
		});
		this.stream = new ConnectSummaryStream({
			headers: type => this.headers(type),
			lifetime: this.lifetime,
			model,
			onStatus,
			onSummaries: next => {
				this.summaries = next;
				onSummaries(next);
			},
			onSummaryDelta,
			request,
			url: this.service + 'JetboxSubscribeToSummaries'
		});
	}
	// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
	/**
	 * @used-by {@link import('./profile-rpc-proxy.js').ProfileRpcProxy#emitProfileEvent}
	 */
	applyProxyEvent(event) {
		if (!this.stopped && event && 'object' === typeof event) {
			if ('projects' === event.type && Array.isArray(event.projects)) {
				this.cachedProjects = event.projects;
				this.onProjects(event.projects);
				this.onStatus('projects', null);
			}
			else if ('summary-delta' === event.type && event.message) {
				this.summaries = this.model.applySummaryUpdate(event.reset ? new Map() : this.summaries, event.message);
				this.onSummaries(this.summaries);
				this.onStatus('conversations', null);
			}
			else if ('status' === event.type && 'string' === typeof event.channel) {
				this.onStatus(event.channel, event.error || null);
			}
		}
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openCreateProject}
	 */
	async createProject({id, name, resources = []}) {
		if (!id || !name.trim()) {
			throw Error('Project id and name are required');
		}
		if (!(await this.hasProject(id))) {
			let verified = false;
			try {
				await this.rpc('CreateProject', {project: {id, name: name.trim(), projectResources: {resources}, settings: {}}});
			}
			catch (error) {
				verified = await this.hasProject(id);
				if (!verified) {
					throw error;
				}
			}
			if (!verified && !(await this.hasProject(id))) {
				throw Error(`CreateProject: exact project ${id} is missing after creation`);
			}
		}
		return id;
	}
	/**
	 * @used-by {@link import('../Upgrade/test-cdp-runtime.js')}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-client.js').FoldersView#dispose}
	 * @used-by {@link import('./profile-rpc-proxy.js').ProfileRpcProxy#ensureSession}
	 */
	dispose() {
		this.stopped = true;
		this.stream.dispose();
		this.lifetime.abort();
		clearInterval(this.poll);
	}
	/**
	 * @used-by {@link AntigravityAdapter#readProjects}
	 */
	async fetchProjects(force = false) {
		const ids = this.validateProjectIds(await this.rpc('ListProjects', {}));
		const idsKey = JSON.stringify(ids);
		let projects;
		if (!force && this.cachedProjects && idsKey === this.cachedIdsKey && 12 > this.cachedPolls) {
			this.cachedPolls++;
			projects = this.cachedProjects;
		}
		else {
			const result = ids.length ? await this.rpc('ReadProjects', {ids}) : {projects: []};
			projects = this.validateProjects(ids, result);
			this.cachedIdsKey = idsKey;
			this.cachedProjects = projects;
			this.cachedPolls = 0;
		}
		if (!this.stopped) {
			this.onProjects(projects);
			this.onStatus('projects', null);
		}
		return projects;
	}
	/**
	 * @used-by {@link AntigravityAdapter#createProject}
	 */
	async hasProject(id) {
		return (await this.readProjects()).some(project => id === project.id);
	}
	/**
	 * @used-by {@link AntigravityAdapter#constructor}
	 * @used-by {@link AntigravityAdapter#rpc}
	 */
	headers(type) {
		if ('string' !== typeof this.win.__APP_CONFIG__?.csrfToken) {
			throw Error('Antigravity API contract: csrfToken is unavailable');
		}
		return {'content-type': type, 'x-codeium-csrf-token': this.win.__APP_CONFIG__.csrfToken, 'connect-protocol-version': '1'};
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openCreateProject}
	 * @used-by {@link import('./folder-menu.js').FolderMenuController#openConversationMenu}
	 * @used-by {@link import('./folder-menu.js').openProjectContextMenu}
	 * @used-by {@link import('./folders-client.js').FolderTreeRenderer#renderConversationRow}
	 * @used-by {@link import('./folders-client.js').FolderTreeRenderer#renderProjectRow}
	 */
	navigate({projectId, conversationId}) {
		this.pushUrl(url => {
			url.pathname = conversationId ? '/c/' + encodeURIComponent(conversationId) : '/';
			url.searchParams.delete('cascadeId');
			url.searchParams.delete('section');
			// 2026-11-19
			// "Support Hub 2.33.0 project query parameter in Folders navigation adapter":
			// https://github.com/dmitry-ai/antigravity-addons/issues/54
			url.searchParams.delete('project');
			if (projectId) {
				url.searchParams.set('project', projectId);
			}
		});
	}
	// 2026-10-31
	// "Add Project settings action to project context menu in Folders":
	// https://github.com/dmitry-ai/antigravity-addons/issues/17
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-menu.js').openProjectContextMenu}
	 */
	openProjectSettings(projectId, screen) {
		if (!projectId || 'string' !== typeof projectId) {
			throw Error('Project id is required');
		}
		this.pushUrl(url => {
			url.searchParams.set('settingsOpen', 'true');
			url.searchParams.set('settingsProjectId', projectId);
			screen ? url.searchParams.set('settingsScreen', screen) : url.searchParams.delete('settingsScreen');
			url.searchParams.delete('settingsSection');
		});
	}
	// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
	/**
	 * @used-by {@link AntigravityAdapter#readProjects}
	 * @used-by {@link AntigravityAdapter#rpc}
	 * @used-by {@link AntigravityAdapter#syncProxy}
	 */
	proxyCredentials() {
		const csrfToken = this.win?.__APP_CONFIG__?.csrfToken;
		if ('string' !== typeof csrfToken || !csrfToken) {
			throw Error('Antigravity API contract: csrfToken is unavailable');
		}
		const origin = this.win?.location?.origin || new URL(this.win.location.href).origin;
		return {csrfToken, origin};
	}
	// 2026-11-14
	// "Consolidate Folders module loader, tree indexer, declarative DOM helper, and CAS store/CLI wrappers":
	// https://github.com/dmitry-ai/antigravity-addons/issues/44
	/**
	 * @used-by {@link AntigravityAdapter#navigate}
	 * @used-by {@link AntigravityAdapter#openProjectSettings}
	 */
	pushUrl(mutate) {
		const url = new URL(this.win.location.href);
		mutate(url);
		this.win.history.pushState(null, '', url.pathname + url.search);
		this.win.dispatchEvent(new this.win.PopStateEvent('popstate', {state: null}));
	}
	// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
	/**
	 * @used-by {@link AntigravityAdapter#hasProject}
	 * @used-by {@link AntigravityAdapter#start}
	 * @used-by {@link import('../Upgrade/test-cdp-runtime.js')}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openRenameProject}
	 * @used-by {@link import('./profile-rpc-proxy.js').ProfileRpcProxy#readProjects}
	 */
	readProjects({force = false} = {}) {
		let r;
		if (this.useProxy) {
			const creds = this.proxyCredentials();
			r = this.win.__ANTIGRAVITY_TOOLS_REQUEST__('folders', {body: {...creds, force: Boolean(force)}, method: 'RPC_READ_PROJECTS'}).then(({projects}) => {
				if (!this.stopped) {
					this.cachedProjects = projects;
					this.onProjects(projects);
					this.onStatus('projects', null);
				}
				return projects;
			});
		}
		else {
			if (!this.projectsPromise || force) {
				const prev = this.projectsPromise;
				const run = (prev ? prev.catch(() => {}).then(() => this.fetchProjects(true)) : this.fetchProjects(force)).finally(() => {
					if (run === this.projectsPromise) {
						this.projectsPromise = null;
					}
				});
				this.projectsPromise = run;
			}
			r = this.projectsPromise;
		}
		return r;
	}
	// 2026-12-24 "Surface failing RPC method and multi-window socket pressure in Folders status": https://github.com/dmitry-ai/antigravity-addons/issues/95
	// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
	/**
	 * @used-by {@link AntigravityAdapter#createProject}
	 * @used-by {@link AntigravityAdapter#fetchProjects}
	 * @used-by {@link AntigravityAdapter#updateConversation}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openRenameProject}
	 * @used-by {@link import('./profile-rpc-proxy.js').ProfileRpcProxy#callRpc}
	 */
	async rpc(method, body) {
		let result;
		if (this.useProxy) {
			const creds = this.proxyCredentials();
			const reply = await this.win.__ANTIGRAVITY_TOOLS_REQUEST__('folders', {body: {...creds, body, method}, method: 'RPC_CALL'});
			result = reply.result;
		}
		else {
			const started = Date.now();
			const timeout = AbortSignal.timeout(15000);
			const signal = AbortSignal.any([this.lifetime.signal, timeout]);
			try {
				const response = await this.request(this.service + method, {
					method: 'POST',
					headers: this.headers('application/json'),
					body: JSON.stringify(body),
					signal
				});
				if (!response.ok) {
					throw Error(`${method}: HTTP ${response.status}`);
				}
				result = await response.json();
			}
			catch (error) {
				if (!this.lifetime.signal.aborted && ('TimeoutError' === error?.name || timeout.aborted)) {
					throw Error(`${method}: timed out after ${Date.now() - started}ms`);
				}
				throw error;
			}
			if (!result || 'object' !== typeof result || Array.isArray(result)) {
				throw Error(`${method}: invalid response schema`);
			}
			if ('CreateProject' === method || 'UpdateProject' === method) {
				this.cachedProjects = null;
			}
		}
		return result;
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-client.js').FolderTreeRenderer#detectCurrentFolderId}
	 * @used-by {@link import('./folders-client.js').FolderTreeRenderer#renderRow}
	 */
	selection() {
		const url = new URL(this.win.location.href);
		const match = /^\/c\/([^/]+)\/?$/.exec(url.pathname);
		// 2026-11-19
		// "Support Hub 2.33.0 project query parameter in Folders navigation adapter":
		// https://github.com/dmitry-ai/antigravity-addons/issues/54
		return {projectId: url.searchParams.get('project') || url.searchParams.get('section'), conversationId: match ? decodeURIComponent(match[1]) : null};
	}
	// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
	/**
	 * @used-by {@link import('../Upgrade/test-cdp-runtime.js')}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-client.js').FoldersView#start}
	 * @used-by {@link import('./profile-rpc-proxy.js').ProfileRpcProxy#ensureSession}
	 */
	async start() {
		if (this.useProxy) {
			await this.syncProxy();
		}
		else {
			await this.readProjects({force: true});
			// 2026-12-29
			// "Enforce crash-safe CDP companion lifecycle in Antigravity Addons":
			// https://github.com/dmitry-ai/antigravity-addons/issues/99
			if (!this.stopped) {
				void this.stream.watch();
				this.poll = setInterval(() => {
					if (!this.stopped) {
						this.readProjects().catch(error => {
							if (!this.stopped) {
								this.onStatus('projects', error.message);
							}
						});
					}
				}, 5000);
			}
		}
	}
	// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
	/**
	 * @used-by {@link AntigravityAdapter#start}
	 * @used-by {@link import('./cdp-runtime.js').rendererSource}
	 */
	async syncProxy() {
		if (this.useProxy && !this.stopped) {
			const creds = this.proxyCredentials();
			const snapshot = await this.win.__ANTIGRAVITY_TOOLS_REQUEST__('folders', {body: creds, method: 'RPC_SUBSCRIBE'});
			if (!this.stopped) {
				if (snapshot.haveProjects && Array.isArray(snapshot.projects)) {
					this.cachedProjects = snapshot.projects;
					this.onProjects(snapshot.projects);
				}
				if (snapshot.haveSummaries && Array.isArray(snapshot.summaries)) {
					this.summaries = new Map(snapshot.summaries);
					this.onSummaries(this.summaries);
				}
				const errors = snapshot.errors || {};
				for (const channel of new Set(['projects', 'conversations', ...Object.keys(errors)])) {
					this.onStatus(channel, errors[channel] || null);
				}
			}
		}
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-menu.js').FolderMenuController#openConversationMenu}
	 */
	async updateConversation(id, annotations) {
		if (!this.summaries.get(id)) {
			throw Error('Conversation is not present in the current snapshot');
		}
		await this.rpc('UpdateConversationAnnotations', {cascadeIds: [id], annotations, mergeAnnotations: true});
		const latest = this.summaries.get(id);
		if (latest) {
			const summary = {...structuredClone(latest), annotations: {...structuredClone(latest.annotations || {}), ...annotations}};
			this.summaries = this.model.applySummaryUpdate(this.summaries, {updates: {[id]: summary}});
			this.onSummaries(this.summaries);
		}
	}
	/**
	 * @used-by {@link AntigravityAdapter#fetchProjects}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	validateProjectIds(listed) {
		const ids = listed.projectIds || [];
		if (!Array.isArray(ids) || ids.some(id => 'string' !== typeof id || !id)) {
			throw Error('ListProjects: projectIds contract changed');
		}
		if (ids.length !== new Set(ids).size) {
			throw Error('ListProjects: duplicate project IDs');
		}
		if (!ids.length && Object.keys(listed).some(key => 'projectIds' !== key)) {
			throw Error('ListProjects: unknown project list schema');
		}
		return ids;
	}
	/**
	 * @used-by {@link AntigravityAdapter#fetchProjects}
	 */
	validateProjects(ids, result) {
		const projects = result.projects || [];
		if (!Array.isArray(projects) || projects.some(project => !project || 'string' !== typeof project.id || !project.id || (undefined !== project.name && 'string' !== typeof project.name))) {
			throw Error('ReadProjects: project schema changed');
		}
		if (ids.length !== projects.length) {
			throw Error(`ReadProjects: expected ${ids.length} projects, received ${projects.length}; refusing to hide missing projects`);
		}
		if (ids.length !== new Set(projects.map(project => project.id)).size || projects.some(project => !ids.includes(project.id))) {
			throw Error('ReadProjects: project IDs do not match the request');
		}
		return projects;
	}
}
// 2026-11-14
// "Convert createAdapter in Folders/antigravity-adapter.js into ConnectSummaryStream and AntigravityAdapter ES6 classes":
// https://github.com/dmitry-ai/antigravity-addons/issues/36
class ConnectSummaryStream {
	// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
	/**
	 * @used-by {@link AntigravityAdapter#constructor}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	constructor({headers, lifetime, model, onStatus, onSummaries, onSummaryDelta = () => {}, request, url}) {
		Object.assign(this, {headers, lifetime, model, onStatus, onSummaries, onSummaryDelta, request, retryDelay: 1000, stopped: false, url});
	}
	/**
	 * @used-by {@link ConnectSummaryStream#readOnce}
	 */
	appendChunk(pending, value) {
		const buffer = new Uint8Array(pending.length + value.length);
		buffer.set(pending);
		buffer.set(value, pending.length);
		return buffer;
	}
	/**
	 * @used-by {@link ConnectSummaryStream#readOnce}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	decodeFrames(pending, onFrame) {
		let r = pending;
		while (5 <= r.length) {
			const size = new DataView(r.buffer, r.byteOffset).getUint32(1);
			if (32 * 1024 * 1024 < size) {
				throw Error('Conversation stream frame exceeds contract limit');
			}
			if (5 + size > r.length) {
				break;
			}
			const flags = r[0];
			const message = JSON.parse(new TextDecoder().decode(r.subarray(5, 5 + size)));
			r = r.subarray(5 + size);
			if (0 !== flags) {
				throw Error(message.error?.message || 'Conversation stream ended or changed encoding');
			}
			onFrame(message);
		}
		return r;
	}
	/**
	 * @used-by {@link AntigravityAdapter#dispose}
	 */
	dispose() {
		this.stopped = true;
	}
	/**
	 * @used-by {@link ConnectSummaryStream#watch}
	 */
	async readOnce() {
		const response = await this.request(this.url, {
			method: 'POST',
			headers: this.headers('application/connect+json'),
			body: ConnectSummaryStream.encodeFrame(),
			signal: this.lifetime.signal
		});
		if (!response.ok || !response.headers.get('content-type')?.startsWith('application/connect+json')) {
			throw Error(`Conversation stream: HTTP ${response.status}, incompatible content type`);
		}
		const reader = response.body.getReader();
		let firstFrame = true;
		let incoming = new Map();
		let pending = new Uint8Array(0);
		try {
			while (!this.stopped) {
				const {done, value} = await reader.read();
				if (done) {
					throw Error('Conversation stream disconnected');
				}
				pending = this.decodeFrames(this.appendChunk(pending, value), message => {
					if (!this.stopped) {
						incoming = this.model.applySummaryUpdate(incoming, message);
						this.retryDelay = 1000;
						this.onSummaries(incoming);
						this.onSummaryDelta(message, firstFrame);
						firstFrame = false;
						this.onStatus('conversations', null);
					}
				});
			}
		}
		finally {
			await reader.cancel().catch(() => {});
		}
	}
	/**
	 * @used-by {@link ConnectSummaryStream#watch}
	 */
	waitRetry() {
		return this.lifetime.signal.aborted ? Promise.resolve() : new Promise(resolve => {
			const guard = new AbortController();
			const timer = setTimeout(() => (guard.abort(), resolve()), this.retryDelay);
			this.lifetime.signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), {once: true, signal: guard.signal});
		});
	}
	/**
	 * @used-by {@link AntigravityAdapter#start}
	 */
	async watch() {
		while (!this.stopped) {
			try {
				await this.readOnce();
			}
			catch (error) {
				if (this.stopped) {
					break;
				}
				this.onStatus('conversations', error.message);
			}
			await this.waitRetry();
			this.retryDelay = Math.min(this.retryDelay * 2, 30000);
		}
	}
	/**
	 * @used-by {@link ConnectSummaryStream#readOnce}
	 * @used-by {@link import('../Upgrade/test-helpers.js').encodeConnectFrame}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	static encodeFrame(value = {}) {
		const data = 'string' === typeof value ? new TextEncoder().encode(value) : value instanceof Uint8Array ? value : new TextEncoder().encode(JSON.stringify(value));
		const frame = new Uint8Array(5 + data.length);
		new DataView(frame.buffer).setUint32(1, data.length);
		frame.set(data, 5);
		return frame;
	}
}
/**
 * @used-by {@link import('../Upgrade/test-cdp-runtime.js')}
 * @used-by {@link import('../Upgrade/test-helpers.js')}
 * @used-by {@link import('./architecture.test.js')}
 * @used-by {@link import('./folders-client.js').FoldersView#constructor}
 * @used-by {@link import('./folders-client.js')}
 * @used-by {@link import('./profile-rpc-proxy.js').ProfileRpcProxy#ensureSession}
 * @used-by {@link import('./profile-rpc-proxy.js')}
 */
const createAdapter = options => new AntigravityAdapter(options);
Object.assign(createAdapter, {AntigravityAdapter, ConnectSummaryStream});
module.exports = createAdapter;
