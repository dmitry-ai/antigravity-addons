// 2026-12-24 Dmitrii Fediuk https://github.com/dmitrii-fediuk
// 2026-12-24 "Move Folders LanguageServer RPC multiplexing to profile-scoped companion proxy": https://github.com/dmitry-ai/antigravity-addons/issues/94
const createAdapter = require('./antigravity-adapter');
const defaultModel = require('./folders-model');
const ALLOWED_RPC_METHODS = new Set(['CreateProject', 'ListProjects', 'ReadProjects', 'UpdateConversationAnnotations', 'UpdateProject']);
/**
 * @used-by {@link ProfileRpcProxy#ensureSession}
 * @used-by {@link import('./profile-rpc-proxy.js')}
 */
const isLoopbackOrigin = origin => {
	let r = false;
	if ('string' === typeof origin && origin) {
		try {
			const url = new URL(origin);
			r = ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost'].includes(url.hostname) && Boolean(url.port) && url.origin === origin;
		}
		catch {
			r = false;
		}
	}
	return r;
};
class ProfileRpcProxy {
	/**
	 * @used-by {@link import('./cdp-runtime.js')} (createFoldersRuntime)
	 */
	constructor({broadcast = () => {}, fetch: request = globalThis.fetch, model = defaultModel} = {}) {
		Object.assign(this, {broadcast, model, request, sessions: new Map()});
	}
	/**
	 * @used-by {@link import('./cdp-runtime.js')} (createFoldersRuntime)
	 */
	async callRpc(caller, {body = {}, csrfToken, method, origin} = {}) {
		if (!ALLOWED_RPC_METHODS.has(method)) {
			throw Error(`Unsupported Folders RPC method: ${method}`);
		}
		const session = this.ensureSession(caller?.profileId, {csrfToken, origin});
		const result = await session.adapter.rpc(method, body);
		return {result};
	}
	/**
	 * @used-by {@link import('./cdp-runtime.js')} (createFoldersRuntime)
	 */
	dispose() {
		for (const session of this.sessions.values()) {
			session.adapter.dispose();
		}
		this.sessions.clear();
	}
	/**
	 * @used-by {@link ProfileRpcProxy#ensureSession}
	 * @uses {@link import('./antigravity-adapter.js').AntigravityAdapter#applyProxyEvent}
	 */
	emitProfileEvent(profileId, event) {
		this.broadcast(`window.__PROJECT_FOLDERS_VIEW__?.adapter?.applyProxyEvent?.(${JSON.stringify(event)});`, {profileId});
	}
	/**
	 * @used-by {@link ProfileRpcProxy#callRpc}
	 * @used-by {@link ProfileRpcProxy#readProjects}
	 * @used-by {@link ProfileRpcProxy#subscribe}
	 */
	ensureSession(profileId, {csrfToken, origin} = {}) {
		const id = 'string' === typeof profileId && profileId ? profileId : 'A0';
		if (!isLoopbackOrigin(origin)) {
			throw Error('Invalid LanguageServer origin');
		}
		if ('string' !== typeof csrfToken || !csrfToken) {
			throw Error('Antigravity API contract: csrfToken is unavailable');
		}
		const existing = this.sessions.get(id);
		let r = existing;
		if (!existing || existing.origin !== origin || existing.csrfToken !== csrfToken) {
			existing?.adapter?.dispose();
			const session = {
				adapter: null,
				csrfToken,
				errors: new Map(),
				haveProjects: false,
				haveSummaries: false,
				origin,
				projects: [],
				startPromise: null,
				summaries: new Map()
			};
			session.adapter = createAdapter({
				fetch: (url, options) => this.request(new URL(url, origin).href, options),
				model: this.model,
				onProjects: projects => {
					if (session === this.sessions.get(id)) {
						session.haveProjects = true;
						session.projects = projects;
						this.emitProfileEvent(id, {projects, type: 'projects'});
					}
				},
				onStatus: (channel, error) => {
					if (session === this.sessions.get(id)) {
						error ? session.errors.set(channel, error) : session.errors.delete(channel);
						this.emitProfileEvent(id, {channel, error, type: 'status'});
					}
				},
				onSummaries: summaries => {
					if (session === this.sessions.get(id)) {
						session.haveSummaries = true;
						session.summaries = summaries;
					}
				},
				onSummaryDelta: (message, reset) => {
					if (session === this.sessions.get(id)) {
						this.emitProfileEvent(id, {message, reset, type: 'summary-delta'});
					}
				},
				window: {__APP_CONFIG__: {csrfToken}, location: {href: origin + '/', origin}}
			});
			this.sessions.set(id, session);
			const startPromise = session.adapter.start().catch(error => {
				session.adapter.dispose();
				if (session === this.sessions.get(id)) {
					this.sessions.delete(id);
				}
				throw error;
			});
			startPromise.catch(() => {});
			session.startPromise = startPromise;
			r = session;
		}
		return r;
	}
	/**
	 * @used-by {@link import('./cdp-runtime.js')} (createFoldersRuntime)
	 */
	async readProjects(caller, {csrfToken, force = false, origin} = {}) {
		const session = this.ensureSession(caller?.profileId, {csrfToken, origin});
		const projects = await session.adapter.readProjects({force: Boolean(force)});
		return {projects};
	}
	/**
	 * @used-by {@link import('./cdp-runtime.js')} (createFoldersRuntime)
	 */
	async subscribe(caller, {csrfToken, origin} = {}) {
		const session = this.ensureSession(caller?.profileId, {csrfToken, origin});
		await session.startPromise;
		return {
			errors: Object.fromEntries(session.errors),
			haveProjects: session.haveProjects,
			haveSummaries: session.haveSummaries,
			projects: session.projects,
			summaries: [...session.summaries.entries()]
		};
	}
	/**
	 * @used-by {@link import('../Upgrade/cdp-companion.js').Companion#tick}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./cdp-runtime.js')} (createFoldersRuntime)
	 */
	syncProfiles(activeProfileIds) {
		const active = activeProfileIds instanceof Set ? activeProfileIds : new Set(activeProfileIds || []);
		for (const [profileId, session] of [...this.sessions.entries()]) {
			if (!active.has(profileId)) {
				session.adapter.dispose();
				this.sessions.delete(profileId);
			}
		}
	}
}
module.exports = {ALLOWED_RPC_METHODS, ProfileRpcProxy, isLoopbackOrigin};