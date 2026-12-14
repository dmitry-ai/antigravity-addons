// 2026-10-12 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const createAdapter = require('./antigravity-adapter');
const {FolderDialogController} = require('./folder-dialogs');
const {SidebarDragController} = require('./folder-drag');
const {FolderMenuController} = require('./folder-menu');
const defaultModel = require('./folders-model');
// 2026-11-14
// "Decompose Folders/folders-client.js into FolderStorageClient, FolderTreeRenderer, and folder-drag.js, narrow MutationObserver, and stop idle polling":
// https://github.com/dmitry-ai/antigravity-addons/issues/46
class FolderStorageClient {
	// 2026-12-14 "Implement per-instance FolderViewStateStore and companion caller context propagation": https://github.com/dmitry-ai/antigravity-addons/issues/83
	/**
	 * @used-by {@link FoldersView#constructor}
	 * @used-by {@link createReadConfig}
	 */
	constructor({model = defaultModel, onActionError = () => {}, onStatus = () => {}, onUpdate = () => {}, state, window: win}) {
		Object.assign(this, {win, model, state, onActionError, onStatus, onUpdate, configPromise: null, ready: false});
	}
	// 2026-11-14
	// "Fix GET_VIEW_STATE persistence, synchronize Folders revisions, throttle runtime.json writes, and exclude data from runtimeVersion()":
	// https://github.com/dmitry-ai/antigravity-addons/issues/38
	/**
	 * @used-by {@link FolderStorageClient#readConfig}
	 */
	applyPayload(payload) {
		if (payload.error) {
			throw Error(payload.error);
		}
		if (payload.notModified) {
			this.state.haveConfig = true;
			if (payload.revision) {
				this.state.revision = payload.revision;
				this.win.__FOLDERS_REVISION__ = payload.revision;
			}
		}
		else {
			const data = 2 === payload.schemaVersion ? payload.data : payload;
			// 2026-11-14
			// "Unify Folders domain validation, tree traversal helpers, store checks, and CLI listing/mutations around folders-model.js":
			// https://github.com/dmitry-ai/antigravity-addons/issues/31
			this.model.validateConfig(data);
			this.state.haveConfig = true;
			if (payload.revision) {
				this.win.__FOLDERS_REVISION__ = payload.revision;
			}
			const revision = payload.revision || JSON.stringify(data);
			if (revision !== this.state.revision) {
				this.onUpdate(data, payload.revision || '');
				this.state.revision = revision;
			}
		}
		this.onStatus('folders', null);
	}
	// 2026-11-14
	// "Fix GET_VIEW_STATE persistence, synchronize Folders revisions, throttle runtime.json writes, and exclude data from runtimeVersion()":
	// https://github.com/dmitry-ai/antigravity-addons/issues/38
	/**
	 * @used-by {@link FoldersView#notifyUpdate}
	 * @used-by {@link import('../Multi-Account/launcher.test.js')}
	 * @used-by {@link import('../Multi-Account/update-guard.js')}
	 * @used-by {@link import('../Multi-Account/update-runner.js').parseCliOptions}
	 * @used-by {@link import('../Multi-Account/update-runner.js')}
	 */
	applyUpdate(view, newData, revision = '') {
		const alreadyApplied = Boolean(revision && revision === this.state.revision);
		view.data = newData;
		this.state.haveConfig = true;
		const nextRevision = revision || this.win?.__FOLDERS_REVISION__ || '';
		if (nextRevision) {
			this.state.revision = nextRevision;
		}
		if (this.win) {
			this.win.__PROJECT_FOLDERS_DATA__ = newData;
			if (revision) {
				this.win.__FOLDERS_REVISION__ = revision;
			}
		}
		if (!alreadyApplied) {
			view.schedule();
		}
	}
	/**
	 * @used-by {@link FoldersView#loadViewState}
	 */
	async loadViewState() {
		const saved = 'function' === typeof this.win?.__ANTIGRAVITY_TOOLS_REQUEST__ ? await this.win.__ANTIGRAVITY_TOOLS_REQUEST__('folders', {method: 'GET_VIEW_STATE'}) : {};
		if (undefined === saved?.collapsed) {
			for (const project of this.state.projects) {
				this.state.collapsed.add(`project:${project.id}`);
			}
		}
		else {
			if (!Array.isArray(saved.collapsed) || saved.collapsed.some(key => 'string' !== typeof key)) {
				throw Error('Invalid saved folder view state');
			}
			this.state.collapsed = new Set(saved.collapsed);
			this.state.savedView = true;
		}
		this.ready = true;
		this.onStatus('view-state', null);
	}
	/**
	 * @used-by {@link FoldersView#persist}
	 */
	persistViewState() {
		if (this.ready && 'function' === typeof this.win?.__ANTIGRAVITY_TOOLS_REQUEST__) {
			this.win.__ANTIGRAVITY_TOOLS_REQUEST__('folders', {method: 'SET_VIEW_STATE', body: {collapsed: [...this.state.collapsed]}}).catch(error => this.onStatus('view-state', error.message));
		}
	}
	// 2026-10-28
	// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
	// https://github.com/dmitry-ai/antigravity-addons/issues/10
	/**
	 * @used-by {@link FoldersView#postAction}
	 */
	async postAction(action, payload = {}) {
		let r;
		try {
			if ('function' !== typeof this.win?.__ANTIGRAVITY_TOOLS_REQUEST__) {
				throw Error('Folder storage bridge is unavailable; run Upg to reconnect');
			}
			const result = await this.win.__ANTIGRAVITY_TOOLS_REQUEST__('folders', {method: 'POST', body: {action, ...payload, revision: this.state.revision || this.win.__FOLDERS_REVISION__}});
			if (result.revision) {
				this.win.__FOLDERS_REVISION__ = result.revision;
			}
			if (result.success && result.data && (!result.revision || result.revision !== this.state.revision)) {
				this.onUpdate(result.data, result.revision || '');
			}
			this.onActionError(result.success ? null : result.error || 'Folder action failed');
			r = result;
		}
		catch (err) {
			this.onActionError(err.message);
			r = {success: false, error: err.message};
		}
		return r;
	}
	/**
	 * @used-by {@link FoldersView#readConfig}
	 * @used-by {@link createReadConfig}
	 */
	readConfig() {
		if (!this.configPromise) {
			this.configPromise = (async () => {
				if ('function' !== typeof this.win?.__ANTIGRAVITY_TOOLS_REQUEST__) {
					throw Error('Folder storage bridge is unavailable; run Upg to reconnect');
				}
				const knownRevision = this.state.revision;
				this.applyPayload(await this.win.__ANTIGRAVITY_TOOLS_REQUEST__('folders', knownRevision ? {method: 'GET', knownRevision} : {method: 'GET'}));
			})().finally(() => {
				this.configPromise = null;
			});
		}
		return this.configPromise;
	}
}
// 2026-11-14
// "Decompose Folders/folders-client.js into FolderStorageClient, FolderTreeRenderer, and folder-drag.js, narrow MutationObserver, and stop idle polling":
// https://github.com/dmitry-ai/antigravity-addons/issues/46
class FolderTreeRenderer {
	/**
	 * @used-by {@link FoldersView#constructor}
	 */
	constructor(view) {
		this.view = view;
	}
	// 2026-11-13
	// "Consolidate Folders around standalone v2 architecture, delegated events, UMD test exports, and shared folders-model mutations":
	// https://github.com/dmitry-ai/antigravity-addons/issues/24
	/**
	 * @used-by {@link FolderTreeRenderer#buildPanel}
	 */
	bindRoot(root) {
		const v = this.view;
		v.rootAbort?.abort();
		v.rootAbort = new AbortController();
		const on = (type, listener, capture = false) => root.addEventListener(type, listener, {capture, signal: v.rootAbort.signal});
		on('mouseover', e => {
			const fid = e.target.closest?.('[data-folders-row^="folder:"]')?.dataset.folderId;
			if (fid) {
				Object.assign(v, {hoveredFolderId: fid, lastHoveredFolderId: fid, lastHoveredFolderTime: Date.now()});
			}
		});
		on('mouseout', e => {
			const folderRow = e.target.closest?.('[data-folders-row^="folder:"]');
			if (folderRow && !folderRow.contains(e.relatedTarget) && folderRow.dataset.folderId === v.hoveredFolderId) {
				v.hoveredFolderId = null;
			}
		});
		on('contextmenu', e => {
			const card = e.target.closest?.('button[data-project-card]');
			const folderRow = card ? null : e.target.closest?.('[data-folders-row^="folder:"]');
			if (card) {
				v.menus.openProjectMenu(e, card.dataset.projectId);
			}
			else if (folderRow) {
				const fid = folderRow.dataset.folderId;
				v.menus.openFolderMenu(e, folderRow, fid, v.getFolder(fid)?.name || '');
			}
		});
		on('click', e => {
			const card = e.target.closest?.('button[data-project-card]');
			const folderRow = card ? null : e.target.closest?.('[data-folders-row^="folder:"]');
			const pid = card?.dataset.projectId || (!folderRow ? e.target.closest?.("[data-testid^='conversation-row-']")?.closest('[data-group-id]')?.dataset.groupId : null);
			if (folderRow?.dataset.folderId) {
				v.lastActiveFolderId = folderRow.dataset.folderId;
			}
			else if (pid) {
				v.lastActiveProjectId = pid;
				v.lastActiveFolderId = v.getProjectFolderId(pid);
			}
		});
		v.drag.bind(root);
	}
	/**
	 * @used-by {@link FoldersView#mount}
	 */
	buildPanel(nativeList) {
		const v = this.view;
		Object.assign(v, {nativeList, nativePaddingTop: nativeList.style.paddingTop, canvas: v.element('div', 'fg-canvas')});
		v.scroll = v.element('div', 'fg-scroll', undefined, {attrs: {role: 'tree'}, children: [v.canvas]});
		v.scroll.addEventListener('scroll', () => v.schedule(), {passive: true});
		v.sizing?.observe(v.scroll);
		v.root = v.element('section', 'fg-panel', undefined, {
			attrs: {'aria-label': 'Folders and projects'},
			children: [this.buildToolbar(), v.element('div', 'fg-state', undefined, {attrs: {role: 'alert'}}), v.scroll],
			dataset: {foldersRoot: '2', testid: 'folders-tree'},
			on: {keydown: event => this.handleKeydown(event)}
		});
		nativeList.parentElement.append(v.root);
		this.hideNativeSidebar();
		v.retargetObserver();
		v.updateStatus('mount', null);
		this.render();
		this.bindRoot(v.root);
		if (Number.isFinite(v.win?.__FOLDERS_RESTORE_SCROLL__)) {
			v.scroll.scrollTop = v.win.__FOLDERS_RESTORE_SCROLL__;
			delete v.win.__FOLDERS_RESTORE_SCROLL__;
			this.render();
		}
	}
	/**
	 * @used-by {@link FolderTreeRenderer#buildPanel}
	 */
	buildToolbar() {
		const v = this.view;
		const folderButton = v.element('button', 'btn-create-folder', undefined, {
			attrs: {'aria-label': 'Create new folder'},
			children: ['📁', v.element('span', '', '+', {style: {cssText: 'font-size:10px;font-weight:bold;margin-left:1px;'}})],
			props: {type: 'button', title: 'Create new folder (defaults to active folder)', onclick: event => (event.stopPropagation(), v.dialogs.openCreateFolder())}
		});
		const nativeButton = v.element('button', 'fg-native', '⋯', {props: {title: 'List view', onclick: () => this.toggleNativeMode(nativeButton)}});
		// 2026-10-18
		// "Add folder-scoped project creation, 80%-height tree folder picker, multi-window UI injection (4th+ windows), and context-only action menus":
		// https://github.com/dmitry-ai/antigravity-addons/issues/8
		const projectButton = v.element('button', '', '+', {attrs: {'aria-label': 'Create project'}, props: {title: 'Create project', onclick: () => v.dialogs.openCreateProject(v.detectCurrentFolderId())}});
		return v.element('div', 'fg-toolbar', undefined, {children: [v.element('strong', '', 'Projects'), v.element('div', 'fg-actions', undefined, {children: [folderButton, nativeButton, projectButton]})]});
	}
	/**
	 * @used-by {@link FolderTreeRenderer#render}
	 */
	computeVisibleRange(totalRows) {
		const {rowHeight, scroll} = this.view;
		return {start: Math.max(0, Math.floor(scroll.scrollTop / rowHeight) - 8), end: Math.min(totalRows, Math.ceil((scroll.scrollTop + scroll.clientHeight) / rowHeight) + 8)};
	}
	// 2026-11-13
	// "Decompose enhanceSidebarElements and convert client controller into ES6 classes and methods in Folders/folders-client.js":
	// https://github.com/dmitry-ai/antigravity-addons/issues/27
	/**
	 * @used-by {@link FoldersView#detectCurrentFolderId}
	 */
	detectCurrentFolderId() {
		const v = this.view;
		const valid = id => id && v.getFolder(id) ? id : null;
		const projectFolder = pid => valid(pid ? v.getProjectFolderId(pid) : null);
		const activeEl = v.doc?.activeElement;
		const pCard = activeEl?.closest?.('[data-project-card]');
		const cRow = activeEl && !pCard ? activeEl.closest?.("[data-testid^='conversation-row-']") : null;
		const focusedFolder = valid(activeEl?.closest?.('[data-folder-id]')?.getAttribute('data-folder-id'))
			|| projectFolder(pCard ? pCard.getAttribute('data-project-id') : cRow?.closest('[data-group-id]')?.getAttribute('data-group-id'));
		const selection = v.adapter?.selection?.();
		const selectedPid = selection?.projectId
			|| (selection?.conversationId ? v.state.summaries.get(selection.conversationId)?.trajectoryMetadata?.projectId : null)
			|| v.doc?.querySelector?.("[data-testid^='conversation-row-'][data-selected='true']")?.closest?.('[data-group-id]')?.getAttribute('data-group-id');
		const hoverFolder = valid(v.hoveredFolderId) || (5000 > Date.now() - v.lastHoveredFolderTime ? valid(v.lastHoveredFolderId) : null);
		return hoverFolder || focusedFolder || projectFolder(selectedPid) || valid(v.lastActiveFolderId) || projectFolder(v.lastActiveProjectId);
	}
	/**
	 * @used-by {@link FolderTreeRenderer#buildPanel}
	 */
	handleKeydown(event) {
		const v = this.view;
		if (!event.target.matches('input,textarea')) {
			const index = Number(event.target.closest('[data-row-index]')?.dataset.rowIndex);
			if (Number.isInteger(index)) {
				if (('ArrowLeft' === event.key || 'ArrowRight' === event.key) && ['folder', 'project'].includes(v.state.rows[index]?.kind)) {
					event.preventDefault();
					const row = v.state.rows[index];
					if (row.expanded === ('ArrowLeft' === event.key)) {
						v.toggle(row);
					}
				}
				else if ('ArrowDown' === event.key || 'ArrowUp' === event.key) {
					event.preventDefault();
					const target = Math.max(0, Math.min(v.state.rows.length - 1, index + ('ArrowDown' === event.key ? 1 : -1)));
					const top = target * v.rowHeight;
					v.scroll.scrollTop = top < v.scroll.scrollTop ? top : top + v.rowHeight > v.scroll.scrollTop + v.scroll.clientHeight ? top + v.rowHeight - v.scroll.clientHeight : v.scroll.scrollTop;
					this.render();
					v.canvas.querySelector(`[data-row-index="${target}"] button`)?.focus({preventScroll: true});
				}
			}
		}
	}
	/**
	 * @used-by {@link FolderTreeRenderer#buildPanel}
	 * @used-by {@link FolderTreeRenderer#toggleNativeMode}
	 */
	hideNativeSidebar() {
		if (this.view.nativeList) {
			this.view.nativeList.style.paddingTop = this.view.nativePaddingTop;
			this.view.nativeList.style.setProperty('display', 'none', 'important');
			this.view.nativeList.setAttribute('aria-hidden', 'true');
		}
	}
	/**
	 * @used-by {@link FolderTreeRenderer#buildPanel}
	 * @used-by {@link FolderTreeRenderer#handleKeydown}
	 * @used-by {@link FolderTreeRenderer#reveal}
	 * @used-by {@link FolderTreeRenderer#toggleNativeMode}
	 */
	render() {
		const v = this.view;
		if (!v.disposed && v.root?.isConnected && v.scroll) {
			if (v.activeMenu || v.activeModal || v.isDragging) {
				v.schedule();
			}
			else {
				try {
					const appearance = v.win.getComputedStyle(v.root);
					v.rowHeight = parseFloat(appearance.getPropertyValue('--antigravity-tree-row-height')) || 16;
					v.state.rows = v.model.buildRows({
						data: v.data, projects: v.state.projects, summaries: v.state.summaries, collapsed: v.state.collapsed,
						hideOutsideProject: '1' === appearance.getPropertyValue('--antigravity-hide-outside-project').trim(),
						hideStandaloneConversations: '1' === appearance.getPropertyValue('--antigravity-hide-standalone-conversations').trim()
					});
					v.canvas.style.height = `${v.state.rows.length * v.rowHeight}px`;
					const {start, end} = this.computeVisibleRange(v.state.rows.length);
					const focused = v.root.contains(v.doc.activeElement) ? v.doc.activeElement : null;
					const focusKey = focused?.closest('[data-folders-row]')?.dataset.foldersRow;
					v.canvas.replaceChildren(...v.state.rows.slice(start, end).map((row, offset) => this.renderRow(row, start + offset)));
					this.restoreFocus(focused, focusKey);
					v.state.ready = true;
					v.updateStatus('tree', null);
				}
				catch (error) {
					v.updateStatus('tree', error.message);
				}
			}
		}
	}
	/**
	 * @used-by {@link FolderTreeRenderer#renderRow}
	 */
	renderConversationRow(el, row, selection) {
		const v = this.view;
		el.append(v.element('button', 'fg-label', undefined, {
			children: [v.element('span', row.running ? 'fg-icon fg-running' : 'fg-icon', row.running ? '●' : row.pinned ? '📌' : '◦'), v.element('span', 'truncate', row.name)],
			dataset: {testid: 'conversation-row-sidebar', cascadeId: row.id, selected: String(selection.conversationId === row.id)},
			props: {onclick: () => v.adapter.navigate({projectId: row.projectId, conversationId: row.id}), oncontextmenu: event => v.menus.openConversationMenu(event, row)}
		}));
	}
	/**
	 * @used-by {@link FolderTreeRenderer#renderRow}
	 */
	renderFolderRow(el, row) {
		const v = this.view;
		el.draggable = true;
		el.append(v.element('h2', undefined, undefined, {children: [v.element('button', 'fg-label', undefined, {
			attrs: {'aria-expanded': row.expanded},
			children: [v.element('span', row.running ? 'fg-icon fg-folder-running' : 'fg-icon', '📁'), v.element('span', 'truncate', row.name)],
			props: {onclick: () => v.toggle(row)}
		})]}));
	}
	/**
	 * @used-by {@link FolderTreeRenderer#renderRow}
	 */
	renderProjectRow(el, row) {
		const v = this.view;
		const icon = v.element('span', row.running ? 'fg-icon fg-project-running' : 'fg-icon', undefined, {html: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7V5h6l2 2h10v13H3z"/></svg>'});
		el.append(v.element('button', 'fg-label', undefined, {
			children: [icon, v.element('span', 'truncate', row.name)],
			dataset: {projectCard: 'true', projectId: row.id, ...(row.folderId ? {folderId: row.folderId} : {})},
			props: {draggable: true, title: 'Project: ' + row.name, onclick: () => v.adapter.navigate({projectId: row.id})}
		}));
	}
	/**
	 * @used-by {@link FolderTreeRenderer#render}
	 */
	renderRow(row, index) {
		const v = this.view;
		const selection = v.adapter.selection();
		const selected = ('conversation' === row.kind && selection.conversationId === row.id) || ('project' === row.kind && !selection.conversationId && selection.projectId === row.id);
		const expandable = 'folder' === row.kind || 'project' === row.kind;
		const el = v.element('div', 'fg-row', undefined, {
			attrs: {role: 'treeitem', 'aria-level': row.depth + 1, ...(selected ? {'aria-selected': 'true'} : {}), ...(expandable ? {'aria-expanded': row.expanded} : {})},
			children: expandable ? [v.element('button', 'fg-toggle', row.expanded ? '⌄' : '›', {attrs: {'aria-label': `${row.expanded ? 'Collapse' : 'Expand'} ${row.name}`}, props: {onclick: event => (event.stopPropagation(), v.toggle(row))}})] : [],
			dataset: {foldersRow: row.key, rowIndex: String(index), ...(row.folderId ? {folderId: row.folderId} : {}), ...(row.projectId ? {groupId: row.projectId} : {})},
			style: {top: `${index * v.rowHeight}px`}
		});
		el.style.setProperty('--fg-depth', row.depth);
		if ('folder' === row.kind) {
			this.renderFolderRow(el, row);
		}
		else if ('project' === row.kind) {
			this.renderProjectRow(el, row);
		}
		else if ('conversation' === row.kind) {
			this.renderConversationRow(el, row, selection);
		}
		else {
			el.append(v.element('span', 'empty' === row.kind ? 'fg-empty' : '', row.name));
		}
		return el;
	}
	/**
	 * @used-by {@link FolderTreeRenderer#render}
	 */
	restoreFocus(focused, focusKey) {
		if (focusKey && focused && !focused.isConnected) {
			const row = [...this.view.canvas.children].find(el => focusKey === el.dataset.foldersRow);
			row?.querySelector(focused.classList.contains('fg-toggle') ? '.fg-toggle' : '.fg-label')?.focus({preventScroll: true});
		}
	}
	/**
	 * @used-by {@link FolderTreeRenderer#toggleNativeMode}
	 * @used-by {@link FoldersView#dispose}
	 */
	restoreNativeSidebar(paddingTop = this.view.nativePaddingTop) {
		if (this.view.nativeList) {
			this.view.nativeList.style.paddingTop = paddingTop;
			this.view.nativeList.style.removeProperty('display');
			this.view.nativeList.removeAttribute('aria-hidden');
		}
	}
	/**
	 * @used-by {@link FoldersView#reveal}
	 */
	reveal(projectId, folderId) {
		const v = this.view;
		for (let folder = v.getFolder(folderId); folder; folder = v.getFolder(folder.parentId)) {
			v.state.collapsed.delete(`folder:${folder.id}`);
		}
		v.state.collapsed.delete(`project:${projectId}`);
		v.persist();
		this.render();
		const index = v.state.rows.findIndex(row => `project:${projectId}` === row.key);
		if (0 <= index && v.scroll) {
			v.scroll.scrollTop = index * v.rowHeight;
			this.render();
		}
	}
	/**
	 * @used-by {@link FoldersView#updateStatus}
	 */
	syncFaultBanner(message) {
		const v = this.view;
		const banner = v.root?.querySelector('.fg-state');
		const bannerText = message ? `Folders — compatibility or connection error. ${message}` : '';
		if (banner && bannerText !== banner.textContent) {
			banner.textContent = bannerText;
		}
		let fault = v.doc?.querySelector?.('.fg-fault');
		if (v.root?.isConnected || !message) {
			fault?.remove();
		}
		else if (v.doc?.body) {
			if (!fault) {
				fault = v.element('div', 'fg-fault', undefined, {attrs: {role: 'alert'}});
				v.doc.body.append(fault);
			}
			const faultText = `Folders: ${message}. Native interface preserved.`;
			if (faultText !== fault.textContent) {
				fault.textContent = faultText;
			}
		}
	}
	/**
	 * @used-by {@link FolderTreeRenderer#buildToolbar}
	 */
	toggleNativeMode(nativeButton) {
		const v = this.view;
		const native = !v.root.classList.contains('fg-native-mode');
		v.root.classList.toggle('fg-native-mode', native);
		v.root.style.bottom = native ? 'auto' : '0';
		v.scroll.style.display = native ? 'none' : '';
		if (native) {
			this.restoreNativeSidebar('20px');
			nativeButton.title = 'Restore folders';
		}
		else {
			this.hideNativeSidebar();
			nativeButton.title = 'Show native list';
			this.render();
		}
	}
}
// 2026-10-12
// "Add interactive GUI folder management (folders-client.js), nested parentId hierarchy, drag-and-drop, Windows Explorer sorting, and adaptive Light/Dark menus":
// https://github.com/dmitry-ai/antigravity-addons/issues/4
// 2026-11-14
// "Merge Folders browser UI layer (folders-client.js + folders-view.js) and purge dead v1 Less selectors":
// https://github.com/dmitry-ai/antigravity-addons/issues/34
class FoldersView {
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-picker.test.js')}
	 * @used-by {@link installFoldersView}
	 */
	constructor(win = 'undefined' !== typeof window ? window : undefined, options = {}) {
		this.win = win;
		this.doc = options.document || win?.document || ('undefined' !== typeof document ? document : undefined);
		this.model = options.model || defaultModel;
		const initialData = options.data || win?.__PROJECT_FOLDERS_DATA__;
		this.data = initialData || {folders: [], projectFolderMap: {}};
		this.state = {
			projects: [], projectRevision: '', collapsed: new Set(), rows: [], knownFolders: new Set(), knownProjects: new Set(),
			summaries: options.summaries || win?.__PROJECT_FOLDERS_VIEW__?.state?.summaries || new Map(),
			errors: new Map(win?.__FOLDERS_CONFIG_ERROR__ ? [['action', win.__FOLDERS_CONFIG_ERROR__]] : []),
			revision: initialData ? win?.__FOLDERS_REVISION__ || '' : '',
			ready: false, haveConfig: false, haveProjects: false, haveSummaries: false, savedView: false
		};
		Object.assign(this, {
			hoveredFolderId: null, lastHoveredFolderId: null, lastHoveredFolderTime: 0,
			lastActiveFolderId: null, lastActiveProjectId: null, draggedFolderId: null, draggedProjectId: null,
			isDragging: false, root: null, nativeList: null, nativePaddingTop: '', scroll: null, canvas: null,
			paintTimer: null, disposed: false, rowHeight: 16, lifetime: new AbortController(),
			rootAbort: null, observer: null, observedSubtree: false, mountDeadline: Date.now() + 15000,
			drag: new SidebarDragController(this), menus: new FolderMenuController(this),
			dialogs: new FolderDialogController(this), renderer: new FolderTreeRenderer(this)
		});
		this.storage = new FolderStorageClient({window: win, model: this.model, state: this.state, onActionError: error => this.reportAction(error), onStatus: (channel, error) => this.updateStatus(channel, error), onUpdate: (data, revision) => this.notifyUpdate(data, revision)});
		const ResizeObserverCtor = options.ResizeObserver || win?.ResizeObserver || ('undefined' !== typeof ResizeObserver ? ResizeObserver : null);
		this.sizing = 'function' === typeof ResizeObserverCtor ? new ResizeObserverCtor(() => this.schedule()) : null;
		this.adapter = options.adapter || ('function' === typeof win?.fetch ? createAdapter({window: win, model: this.model, onProjects: projects => this.handleProjects(projects), onSummaries: summaries => this.handleSummaries(summaries), onStatus: (channel, error) => this.updateStatus(channel, error)}) : win?.__PROJECT_FOLDERS_VIEW__?.adapter || null);
	}
	// 2026-11-14
	// "Extract FolderMenuController and FolderDialogController ES6 classes from FoldersView in Folders/folders-client.js":
	// https://github.com/dmitry-ai/antigravity-addons/issues/39
	/**
	 * @used-by {@link FolderTreeRenderer#render}
	 * @used-by {@link FoldersView#bindGlobalListeners}
	 * @used-by {@link import('./folder-picker.test.js')}
	 */
	get activeMenu() {
		return this.menus.activeMenu;
	}
	/**
	 * @used-by {@link FolderTreeRenderer#render}
	 * @used-by {@link FoldersView#bindGlobalListeners}
	 * @used-by {@link import('./folder-picker.test.js')}
	 */
	get activeModal() {
		return this.dialogs.activeModal;
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 */
	get storageReady() {
		return this.storage.ready;
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 */
	set storageReady(value) {
		this.storage.ready = Boolean(value);
	}
	/**
	 * @used-by {@link installFoldersView}
	 * @uses {@link import('./folder-dialogs.js').FolderDialogController#close}
	 */
	bindGlobalListeners() {
		const listen = (type, listener, capture = false) => this.win.addEventListener(type, listener, {capture, signal: this.lifetime.signal});
		listen('click', e => {
			if (this.activeMenu && !this.activeMenu.contains(e.target)) {
				this.menus.close();
			}
		});
		listen('keydown', e => {
			if ('Escape' === e.key) {
				this.menus.close();
				this.dialogs.close();
			}
			// 2026-10-31
			// "Integrate with universal dmitry-ai/harness, format codebase per P.md/P.ES6.md/P.Bash.md, and link source files to GitHub Issues":
			// https://github.com/dmitry-ai/antigravity-addons/issues/16
			else if (('Insert' === e.key || (e.altKey && ('KeyN' === e.code || 'n' === e.key || 'N' === e.key))) && !this.activeModal) {
				if (!(e.target && ('INPUT' === e.target.tagName || 'TEXTAREA' === e.target.tagName || e.target.isContentEditable))) {
					e.preventDefault();
					this.dialogs.openCreateFolder();
				}
			}
			else if ('F2' === e.key && !this.activeModal) {
				const renameId = this.doc?.activeElement?.closest?.('[data-folder-id]')?.getAttribute('data-folder-id') || this.hoveredFolderId;
				if (renameId && this.getFolder(renameId)) {
					e.preventDefault();
					this.dialogs.openRenameFolder(renameId);
				}
			}
		}, true);
	}
	// 2026-12-14 "Collapse unseen folders on initial load when no saved view state exists": https://github.com/dmitry-ai/antigravity-addons/issues/85
	/**
	 * @used-by {@link FoldersView#loadViewState}
	 * @used-by {@link FoldersView#notifyUpdate}
	 */
	collapseUnseenFolders() {
		if (!this.state.savedView) {
			const folders = Array.isArray(this.data?.folders) ? this.data.folders : [];
			for (const folder of folders) {
				if (folder?.id && !this.state.knownFolders.has(folder.id)) {
					this.state.collapsed.add(`folder:${folder.id}`);
				}
			}
			this.state.knownFolders = new Set(folders.filter(folder => folder?.id).map(folder => folder.id));
		}
	}
	/**
	 * @used-by {@link import('./folder-picker.test.js')}
	 * @uses {@link FolderTreeRenderer#detectCurrentFolderId}
	 */
	detectCurrentFolderId() {
		return this.renderer.detectCurrentFolderId();
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./cdp-runtime.js')} (rendererSource)
	 * @used-by {@link import('./folder-picker.test.js')}
	 * @uses {@link import('./folder-dialogs.js').FolderDialogController#close}
	 */
	dispose() {
		if (this.scroll && this.win) {
			this.win.__FOLDERS_RESTORE_SCROLL__ = this.scroll.scrollTop;
		}
		this.disposed = true;
		clearTimeout(this.paintTimer);
		this.lifetime.abort();
		this.rootAbort?.abort();
		this.drag.dispose();
		this.menus.close();
		this.dialogs.close();
		this.observer?.disconnect();
		this.sizing?.disconnect();
		this.adapter?.dispose?.();
		this.root?.remove();
		this.renderer.restoreNativeSidebar();
		if (this === this.win?.__PROJECT_FOLDERS_VIEW__) {
			delete this.win.__PROJECT_FOLDERS_VIEW__;
		}
	}
	// 2026-11-13
	// "Consolidate Folders UI layer (folders-client.js and folders-view.js) with unified modal builder, direct selection lookup, and removal of non-CDP fallbacks":
	// https://github.com/dmitry-ai/antigravity-addons/issues/30
	// 2026-11-14
	// "Consolidate Folders module loader, tree indexer, declarative DOM helper, and CAS store/CLI wrappers":
	// https://github.com/dmitry-ai/antigravity-addons/issues/44
	/**
	 * @used-by {@link FolderTreeRenderer#buildPanel}
	 * @used-by {@link FolderTreeRenderer#buildToolbar}
	 * @used-by {@link FolderTreeRenderer#renderConversationRow}
	 * @used-by {@link FolderTreeRenderer#renderFolderRow}
	 * @used-by {@link FolderTreeRenderer#renderProjectRow}
	 * @used-by {@link FolderTreeRenderer#renderRow}
	 * @used-by {@link FolderTreeRenderer#syncFaultBanner}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openCreateFolder}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openCreateProject}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openModal}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openText}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#populateFolderSelect}
	 * @used-by {@link import('./folder-menu.js').FolderMenuController#appendFolderTree}
	 * @used-by {@link import('./folder-menu.js').FolderMenuController#createFolderTreeRow}
	 * @used-by {@link import('./folder-menu.js').FolderMenuController#createMenuItemRow}
	 * @used-by {@link import('./folder-menu.js').FolderMenuController#show}
	 */
	element(tag, className, text, {attrs, children, dataset, html, on, props, style} = {}) {
		const el = this.doc.createElement(tag);
		if (className) {
			el.className = className;
		}
		if (undefined !== text && null !== text) {
			el.textContent = text;
		}
		if (undefined !== html) {
			el.innerHTML = html;
		}
		if (props) {
			Object.assign(el, props);
		}
		if (dataset) {
			Object.assign(el.dataset, dataset);
		}
		if (style) {
			Object.assign(el.style, style);
		}
		if (attrs) {
			for (const [k, v] of Object.entries(attrs)) {
				if (undefined !== v && null !== v) {
					el.setAttribute(k, v);
				}
			}
		}
		if (on) {
			for (const [k, v] of Object.entries(on)) {
				if (v) {
					el.addEventListener(k, v);
				}
			}
		}
		if (children?.length) {
			el.append(...children);
		}
		return el;
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openCreateFolder}
	 * @used-by {@link import('./folder-drag.js').SidebarDragController#executeDrop}
	 */
	expandFolder(folderId) {
		if (folderId && this.state.collapsed.delete(`folder:${folderId}`)) {
			this.persist();
			this.render();
		}
	}
	/**
	 * @used-by {@link FolderTreeRenderer#bindRoot}
	 * @used-by {@link FolderTreeRenderer#detectCurrentFolderId}
	 * @used-by {@link FolderTreeRenderer#reveal}
	 * @used-by {@link FoldersView#bindGlobalListeners}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openCreateFolder}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openCreateProject}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openRenameFolder}
	 * @used-by {@link import('./folder-drag.js').SidebarDragController#canDropOnTarget}
	 * @used-by {@link import('./folder-menu.js').FolderMenuController#openMoveFolderMenu}
	 */
	getFolder(id) {
		return Array.isArray(this.data?.folders) ? this.data.folders.find(f => id === f.id) || null : null;
	}
	/**
	 * @used-by {@link FolderTreeRenderer#bindRoot}
	 * @used-by {@link FolderTreeRenderer#detectCurrentFolderId}
	 * @used-by {@link import('./folder-dialogs.js').FolderDialogController#openCreateFolder}
	 * @used-by {@link import('./folder-menu.js').openProjectContextMenu}
	 */
	getProjectFolderId(projectId) {
		return this.data?.projectFolderMap?.[projectId] || null;
	}
	/**
	 * @used-by {@link FoldersView#constructor}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-picker.test.js')}
	 */
	handleProjects(projects) {
		if (!this.state.savedView) {
			for (const project of projects) {
				if (!this.state.knownProjects.has(project.id)) {
					this.state.collapsed.add(`project:${project.id}`);
				}
			}
		}
		this.state.knownProjects = new Set(projects.map(project => project.id));
		this.state.haveProjects = true;
		if (projects !== this.state.projects) {
			const revision = JSON.stringify(projects);
			if (revision !== this.state.projectRevision) {
				this.state.projects = projects;
				this.state.projectRevision = revision;
				this.schedule();
			}
		}
	}
	/**
	 * @used-by {@link FoldersView#constructor}
	 */
	handleSummaries(summaries) {
		this.state.haveSummaries = true;
		this.state.summaries = summaries;
		this.schedule();
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 */
	inspect() {
		return {...this.win?.__PROJECT_FOLDERS_STATUS__, rowCount: this.state.rows.length, renderedRows: this.canvas?.children.length || 0, collapsed: [...this.state.collapsed]};
	}
	/**
	 * @used-by {@link FoldersView#mount}
	 * @used-by {@link FoldersView#updateStatus}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	isOnboardingRoute() {
		return /^\/onboarding(?:\/|$)/.test(this.win?.location?.pathname || '');
	}
	/**
	 * @used-by {@link FoldersView#mount}
	 * @used-by {@link FoldersView#updateStatus}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	isStandaloneRoute() {
		return /^\/(?:artifact|s|settings-standalone|terminal-standalone)(?:\/|$)/.test(this.win?.location?.pathname || '');
	}
	// 2026-12-14 "Implement per-instance FolderViewStateStore and companion caller context propagation": https://github.com/dmitry-ai/antigravity-addons/issues/83
	// 2026-12-14 "Collapse unseen folders on initial load when no saved view state exists": https://github.com/dmitry-ai/antigravity-addons/issues/85
	/**
	 * @used-by {@link FoldersView#start}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	async loadViewState() {
		await this.storage.loadViewState();
		this.collapseUnseenFolders();
	}
	/**
	 * @used-by {@link FoldersView#start}
	 */
	mount() {
		if (!this.disposed && !this.root?.isConnected && this.state.haveConfig && this.state.haveProjects) {
			if (this.isOnboardingRoute() || this.isStandaloneRoute()) {
				this.updateStatus('mount', null);
			}
			else {
				const matches = [...this.doc.querySelectorAll('[data-testid="conversation-list-sidebar"]')].filter(el => el.closest('[role="navigation"]'));
				if (0 === matches.length && this.nativeSidebarPending()) {
					this.updateStatus('mount', null);
				}
				else if (1 !== matches.length) {
					this.updateStatus('mount', `Expected one native sidebar, found ${matches.length}`);
				}
				else {
					this.renderer.buildPanel(matches[0]);
				}
			}
		}
	}
	/**
	 * @used-by {@link FoldersView#mount}
	 */
	nativeSidebarPending() {
		return this.mountDeadline > Date.now() && ((!this.doc.querySelector('[role="navigation"]') && !this.doc.querySelector('.agy-shell')) || !!this.doc.querySelector('[role="navigation"] [data-testid="sidebar-list-skeleton"]'));
	}
	// 2026-12-14 "Collapse unseen folders on initial load when no saved view state exists": https://github.com/dmitry-ai/antigravity-addons/issues/85
	/**
	 * @used-by {@link FoldersView#constructor}
	 * @used-by {@link createReadConfig}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./cdp-runtime.js')} (createFoldersRuntime)
	 * @used-by {@link import('./cdp-runtime.js')} (rendererSource)
	 */
	notifyUpdate(newData, revision = '') {
		this.storage.applyUpdate(this, newData, revision);
		this.collapseUnseenFolders();
	}
	/**
	 * @used-by {@link FolderTreeRenderer#reveal}
	 * @used-by {@link FoldersView#expandFolder}
	 * @used-by {@link FoldersView#toggle}
	 */
	persist() {
		this.storage.persistViewState();
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-picker.test.js')}
	 */
	postAction(action, payload = {}) {
		return this.storage.postAction(action, payload);
	}
	/**
	 * @used-by {@link FoldersView#start}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	readConfig() {
		return this.storage.readConfig();
	}
	/**
	 * @used-by {@link FoldersView#expandFolder}
	 * @used-by {@link FoldersView#schedule}
	 * @used-by {@link FoldersView#toggle}
	 */
	render() {
		this.renderer.render();
	}
	/**
	 * @used-by {@link FoldersView#constructor}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./cdp-runtime.js')} (createFoldersRuntime)
	 * @used-by {@link import('./cdp-runtime.js')} (rendererSource)
	 * @used-by {@link import('./cdp-runtime.js')} (reportExpression)
	 */
	reportAction(error) {
		this.updateStatus('action', error);
	}
	// 2026-11-14
	// "Decompose Folders/folders-client.js into FolderStorageClient, FolderTreeRenderer, and folder-drag.js, narrow MutationObserver, and stop idle polling":
	// https://github.com/dmitry-ai/antigravity-addons/issues/46
	/**
	 * @used-by {@link FolderTreeRenderer#buildPanel}
	 * @used-by {@link FoldersView#start}
	 * @used-by {@link import('./folder-picker.test.js')}
	 */
	retargetObserver() {
		if (this.observer && this.doc?.documentElement) {
			this.observer.disconnect();
			if (!this.root?.isConnected || !this.nativeList?.isConnected || !this.nativeList.parentElement) {
				this.observer.observe(this.doc.documentElement, {childList: true, subtree: true});
				this.observedSubtree = true;
			}
			else {
				for (let node = this.nativeList.parentElement; node && node !== this.doc.documentElement; node = node.parentElement) {
					this.observer.observe(node, {childList: true});
				}
				this.observedSubtree = false;
			}
		}
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @uses {@link FolderTreeRenderer#reveal}
	 */
	reveal(projectId, folderId) {
		this.renderer.reveal(projectId, folderId);
	}
	/**
	 * @used-by {@link FoldersView#constructor}
	 * @used-by {@link FoldersView#handleProjects}
	 * @used-by {@link FoldersView#handleSummaries}
	 * @used-by {@link FoldersView#start}
	 * @used-by {@link import('./architecture.test.js')}
	 */
	schedule() {
		if (!this.paintTimer) {
			this.paintTimer = setTimeout(() => {
				this.paintTimer = null;
				this.render();
			}, 40);
		}
	}
	/**
	 * @used-by {@link import('./folder-picker.test.js')}
	 * @used-by {@link installFoldersView}
	 */
	async start() {
		this.win?.addEventListener?.('popstate', () => this.schedule(), {signal: this.lifetime.signal});
		const MutationObserverCtor = this.win?.MutationObserver || ('undefined' !== typeof MutationObserver ? MutationObserver : null);
		if ('function' === typeof MutationObserverCtor && this.doc?.documentElement) {
			this.observer = new MutationObserverCtor(() => {
				if (!this.root?.isConnected || !this.nativeList?.isConnected) {
					this.unmountDetached();
					this.retargetObserver();
					this.mount();
				}
			});
			this.retargetObserver();
		}
		try {
			await this.loadViewState();
		}
		catch (error) {
			this.updateStatus('view-state', error.message);
		}
		try {
			await this.readConfig();
			await this.adapter.start();
			this.mount();
		}
		catch (error) {
			this.updateStatus('startup', error.message);
		}
	}
	/**
	 * @used-by {@link FolderTreeRenderer#handleKeydown}
	 * @used-by {@link FolderTreeRenderer#renderFolderRow}
	 * @used-by {@link FolderTreeRenderer#renderRow}
	 * @used-by {@link FolderTreeRenderer#toggleNativeMode}
	 */
	toggle(row) {
		this.state.collapsed.has(row.key) ? this.state.collapsed.delete(row.key) : this.state.collapsed.add(row.key);
		this.persist();
		this.render();
	}
	/**
	 * @used-by {@link FoldersView#start}
	 * @used-by {@link import('./folder-picker.test.js')}
	 */
	unmountDetached() {
		if (this.root && (!this.root.isConnected || !this.nativeList?.isConnected)) {
			this.sizing?.unobserve?.(this.scroll);
			this.root.remove();
			this.root = null;
		}
	}
	/**
	 * @used-by {@link FolderTreeRenderer#buildPanel}
	 * @used-by {@link FolderTreeRenderer#render}
	 * @used-by {@link FoldersView#constructor}
	 * @used-by {@link FoldersView#mount}
	 * @used-by {@link FoldersView#reportAction}
	 * @used-by {@link FoldersView#start}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folder-menu.js').FolderMenuController#openConversationMenu}
	 */
	updateStatus(channel, error) {
		if (!this.disposed) {
			error ? this.state.errors.set(channel, error) : this.state.errors.delete(channel);
			const viewState = this.state.errors.size ? 'error' : this.isOnboardingRoute() ? 'deferred' : this.isStandaloneRoute() || (this.state.ready && this.state.haveSummaries) ? 'ready' : 'loading';
			if (this.win) {
				this.win.__PROJECT_FOLDERS_STATUS__ = {
					architecture: 2, state: viewState, ...(this.isOnboardingRoute() ? {reason: [{id: 'folders', reason: 'onboarding'}]} : {}),
					nativeContract: this.adapter?.contract, errors: Object.fromEntries(this.state.errors),
					folders: (this.data?.folders || []).length, projects: this.state.projects.length, conversations: this.state.summaries.size
				};
			}
			this.renderer.syncFaultBanner([...this.state.errors].map(([key, value]) => `${key}: ${value}`).join('\n'));
		}
	}
}
/**
 * @used-by {@link import('./architecture.test.js')}
 * @used-by {@link import('./folders-client.js')}
 */
const createReadConfig = ({model = defaultModel, onUpdate, state, status, view, window: win}) => {
	const client = new FolderStorageClient({model, onStatus: status, onUpdate: onUpdate || ((data, revision) => view?.notifyUpdate?.(data, revision)), state, window: win});
	return () => client.readConfig();
};
// 2026-11-14
// "Merge Folders browser UI layer (folders-client.js + folders-view.js) and purge dead v1 Less selectors":
// https://github.com/dmitry-ai/antigravity-addons/issues/34
/**
 * @used-by {@link import('./cdp-runtime.js')} (rendererSource)
 * @used-by {@link import('./folders-client.js')}
 */
const installFoldersView = () => {
	let r;
	if ('undefined' !== typeof window && !window.__PROJECT_FOLDERS_VIEW__) {
		const view = new FoldersView(window);
		view.bindGlobalListeners();
		window.__PROJECT_FOLDERS_VIEW__ = view;
		view.start();
		r = view;
	}
	return r;
};
// 2026-11-14
// "Consolidate Folders module loader, tree indexer, declarative DOM helper, and CAS store/CLI wrappers":
// https://github.com/dmitry-ai/antigravity-addons/issues/44
module.exports = {FolderStorageClient, FolderTreeRenderer, FoldersView, createReadConfig, installFoldersView};
