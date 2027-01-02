// 2026-10-11 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {writeFileAtomic} = require('../Upgrade/process-io');
const model = require('./folders-model');
// 2026-12-30
// "Relocate runtime Folders state out of Git repository into meta data directory":
// https://github.com/dmitry-ai/antigravity-addons/issues/104
/**
 * @used-by {@link import('./folders-manager.js')}
 * @used-by {@link import('./folders-storage.test.js')}
 */
const resolveDefaultConfigPath = (baseDir = __dirname, fileSystem = fs) => {
	let r = path.join(baseDir, 'folders.json').replace(/\\/g, '/');
	for (let cur = path.resolve(baseDir), depth = 0; 8 > depth; depth += 1) {
		const metaDir = path.join(cur, 'ꘖ');
		// 2027-01-02
		// "Resolve V3 folders.json and runtime-snapshots paths in Antigravity Addons":
		// https://github.com/dmitry-ai/antigravity-addons/issues/106
		if (fileSystem.existsSync(path.join(metaDir, 'Ⰿ', '♕', '.v3-layout.json'))) {
			r = path.join(metaDir, 'Ⰿ', '♕', 'folders.json').replace(/\\/g, '/');
			break;
		}
		if (fileSystem.existsSync(metaDir) && (fileSystem.existsSync(path.join(metaDir, 'data')) || fileSystem.existsSync(path.join(cur, 'Ⰿ', '≻', '♕', '⛯')))) {
			r = path.join(metaDir, 'data', 'folders.json').replace(/\\/g, '/');
			break;
		}
		const parent = path.dirname(cur);
		if (parent === cur) {
			break;
		}
		cur = parent;
	}
	return r;
};
const DEFAULT_CONFIG_PATH = resolveDefaultConfigPath();
const DEFAULT_PROJECTS_DIR = path.join(process.env.USERPROFILE || os.homedir(), '.gemini/config/projects').replace(/\\/g, '/');
// 2026-11-13
// "Consolidate Folders around standalone v2 architecture, delegated events, UMD test exports, and shared folders-model mutations":
// https://github.com/dmitry-ai/antigravity-addons/issues/24
const {getDescendantIds, getFolderPath, validateFolders: validateTree} = model;
// 2026-10-11
// "Implement left-sidebar project folders (Folders), CLI manager, installer scripts, and remove right-panel sidecar prototype":
// https://github.com/dmitry-ai/antigravity-addons/issues/3
// 2026-11-14
// "Extract FolderRowBuilder, FolderActionDispatcher, and FoldersCliManager ES6 classes in Folders/folders-model.js and folders-manager.js":
// https://github.com/dmitry-ai/antigravity-addons/issues/42
class FoldersCliManager {
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-manager.js')}
	 * @used-by {@link import('./folders-storage.test.js')}
	 */
	constructor({configPath = DEFAULT_CONFIG_PATH, fs: fileSystem = fs, logger = console, projectsDir = DEFAULT_PROJECTS_DIR} = {}) {
		Object.assign(this, {configPath, fs: fileSystem, logger, projectsDir, revisions: new WeakMap()});
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-manager.js')}
	 * @used-by {@link import('./folders-storage.test.js')}
	 */
	addFolder(input, parentQuery = null, color = '#10b981', configPath = this.configPath) {
		const isObject = 'object' === typeof input && null !== input;
		const name = String(isObject ? input.name : input).trim();
		const rawParent = isObject ? input.parentId || null : parentQuery;
		const folderColor = (isObject ? input.color : color) || '#10b981';
		return this.mutateConfig(isObject ? parentQuery || this.configPath : configPath, data => {
			let r;
			const parentId = rawParent ? this.findFolder(data.folders, rawParent)?.id || null : null;
			const sibling = data.folders.find(f => parentId === (f.parentId || null) && name.toLowerCase() === f.name.toLowerCase());
			if (sibling) {
				sibling.color = folderColor;
				this.logger.log(`✅ Folder "${name}" (${sibling.id}) under parent "${parentId || 'root'}" updated.`);
				r = {next: data, result: sibling};
			}
			else {
				const baseId = (isObject ? input.id : null) || slugify(name);
				let id = baseId;
				for (let seq = 1; data.folders.some(f => id === f.id); seq++) {
					id = `${baseId}-${seq}`;
				}
				const next = model.applyAction(data, {action: 'add-folder', id, name, parentId, color: folderColor});
				this.logger.log(`✅ Created folder "${name}" (ID: ${id}, Parent: ${parentId || 'root'}).`);
				r = {next, result: next.folders.find(f => id === f.id)};
			}
			return r;
		});
	}
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-manager.js')}
	 */
	assignProject(projQuery, folderQuery, configPath = this.configPath) {
		return this.mutateConfig(configPath, data => {
			const project = this.requireProject(projQuery);
			const folder = project ? this.requireFolder(data.folders, folderQuery, `❌ Folder "${folderQuery}" not found. Create it first: node folders-manager.js add-folder "${folderQuery}"`) : null;
			let r = {result: false};
			if (project && folder) {
				const next = model.applyAction(data, {action: 'assign-project', projectId: project.id, folderId: folder.id});
				this.logger.log(`✅ Project "${project.name}" added to folder "${folder.name}".`);
				r = {next, result: true};
			}
			return r;
		});
	}
	// 2026-10-12
	// "Add interactive GUI folder management (folders-client.js), nested parentId hierarchy, drag-and-drop, Windows Explorer sorting, and adaptive Light/Dark menus":
	// https://github.com/dmitry-ai/antigravity-addons/issues/4
	/**
	 * @used-by {@link FoldersCliManager#addFolder}
	 * @used-by {@link FoldersCliManager#requireFolder}
	 * @used-by {@link FoldersCliManager#resolveFolder}
	 */
	findFolder(folders = [], query) {
		let r = null;
		const qTrim = 'string' === typeof query ? query.trim() : '';
		if (qTrim && Array.isArray(folders)) {
			const qLower = qTrim.toLowerCase();
			const byId = folders.find(f => qTrim === f.id);
			if (byId) {
				r = byId;
			}
			else {
				let pathMatch = null;
				if (qTrim.includes('/')) {
					let parentId = null;
					for (const part of qTrim.split('/').map(p => p.trim().toLowerCase())) {
						pathMatch = folders.find(f => parentId === (f.parentId || null) && part === f.name.toLowerCase()) || null;
						if (!pathMatch) {
							break;
						}
						parentId = pathMatch.id;
					}
				}
				const exact = pathMatch ? null : folders.filter(f => qLower === f.name.toLowerCase());
				r = pathMatch || exact.find(f => null === (f.parentId || null)) || exact[0] || folders.find(f => f.name.toLowerCase().includes(qLower)) || null;
			}
		}
		return r;
	}
	// 2026-11-14
	// "Unify Folders domain validation, tree traversal helpers, store checks, and CLI listing/mutations around folders-model.js":
	// https://github.com/dmitry-ai/antigravity-addons/issues/31
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-manager.js')}
	 */
	listAll(configPath = this.configPath) {
		const data = this.readConfig(configPath);
		const projectMap = new Map();
		for (const p of [...this.loadAntigravityProjects(), ...Object.keys(data.projectFolderMap || {}).map(pid => ({id: pid, name: pid}))]) {
			if (p.id && model.INTERNAL_PROJECT_ID !== p.id && !projectMap.has(p.id)) {
				projectMap.set(p.id, p);
			}
		}
		const rows = model.buildRows({data, projects: [...projectMap.values()]});
		const directCounts = new Map();
		for (const row of rows) {
			if ('project' === row.kind && row.folderId) {
				directCounts.set(row.folderId, (directCounts.get(row.folderId) || 0) + 1);
			}
		}
		this.logger.log('\n📁 Antigravity 2.0 Folder Hierarchy:\n');
		for (const row of rows) {
			const indent = '    '.repeat(row.depth);
			if ('folder' === row.kind) {
				this.logger.log(`${indent}▾ 📁 ${row.name} [ID: ${row.id}] (${directCounts.get(row.id) || 0} projects)`);
			}
			else if ('project' === row.kind && row.folderId) {
				this.logger.log(`${indent}↳ 📂 ${row.name}`);
			}
			else if ('empty' === row.kind) {
				this.logger.log(`${indent}(empty folder)`);
			}
		}
		const unassigned = rows.filter(row => 'project' === row.kind && !row.folderId);
		if (0 < unassigned.length) {
			this.logger.log(`\n📂 Unassigned projects (at root, ${unassigned.length}):`);
			for (const row of unassigned) {
				this.logger.log(`    ↳ ${row.name}`);
			}
		}
		this.logger.log('');
	}
	// 2026-10-12
	// "Verify native multi-window architecture (Ctrl+Shift+N) for concurrent project workflows under shared folders.json":
	// https://github.com/dmitry-ai/antigravity-addons/issues/5
	/**
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-manager.js')}
	 */
	listProjects(configPath = this.configPath) {
		const data = this.readConfig(configPath);
		this.logger.log('\n📋 All Antigravity Projects:\n');
		for (const p of this.loadAntigravityProjects().filter(item => model.INTERNAL_PROJECT_ID !== item.id).sort(model.compare)) {
			const fId = data.projectFolderMap[p.id];
			this.logger.log(`- ${p.name.padEnd(38)} | Folder: ${fId ? `📁 ${getFolderPath(fId, data.folders)}` : '— (unassigned)'}`);
		}
		this.logger.log('');
	}
	/**
	 * @used-by {@link FoldersCliManager#listAll}
	 * @used-by {@link FoldersCliManager#listProjects}
	 * @used-by {@link FoldersCliManager#resolveProject}
	 */
	loadAntigravityProjects() {
		const r = [];
		try {
			if (this.fs.existsSync(this.projectsDir)) {
				for (const f of this.fs.readdirSync(this.projectsDir).filter(name => name.endsWith('.json'))) {
					try {
						const data = JSON.parse(this.fs.readFileSync(path.join(this.projectsDir, f), 'utf8'));
						if (data.id) {
							r.push({id: data.id, name: data.name || 'Untitled Project'});
						}
					}
					catch {}
				}
			}
		}
		catch (err) {
			this.logger.warn('[folders-manager] Could not read Antigravity projects:', err.message);
		}
		return r;
	}
	/**
	 * @used-by {@link import('./folders-manager.js')}
	 */
	moveFolder(query, newParentQuery, configPath = this.configPath) {
		return this.mutateConfig(configPath, data => {
			const folder = this.requireFolder(data.folders, query);
			const isRoot = !newParentQuery || 'root' === newParentQuery || 'null' === newParentQuery;
			const parentFolder = folder && !isRoot ? this.requireFolder(data.folders, newParentQuery, `❌ Target parent folder "${newParentQuery}" not found.`) : null;
			let r = {result: false};
			if (folder && (isRoot || parentFolder)) {
				const newParentId = isRoot ? null : parentFolder.id;
				const next = model.applyAction(data, {action: 'move-folder', id: folder.id, newParentId});
				this.logger.log(`✅ Folder "${folder.name}" moved: ${folder.parentId || 'root'} ➔ ${newParentId || 'root'}.`);
				r = {next, result: true};
			}
			return r;
		});
	}
	/**
	 * @used-by {@link FoldersCliManager#addFolder}
	 * @used-by {@link FoldersCliManager#assignProject}
	 * @used-by {@link FoldersCliManager#moveFolder}
	 * @used-by {@link FoldersCliManager#removeFolder}
	 * @used-by {@link FoldersCliManager#renameFolder}
	 * @used-by {@link FoldersCliManager#unassignProject}
	 */
	mutateConfig(configPath, step) {
		const data = this.readConfig(configPath);
		const outcome = step(data);
		if (outcome?.next) {
			this.writeConfig(outcome.next, configPath, {expectedHash: this.revisions.get(data)});
		}
		return outcome?.result;
	}
	// 2026-10-28
	// "Replace ASAR/AST patching with external CDP companion daemon, standalone virtualized Folders tree, and LanguageServer RPC adapter for Antigravity 2.27.0+":
	// https://github.com/dmitry-ai/antigravity-addons/issues/10
	/**
	 * @used-by {@link FoldersCliManager#listAll}
	 * @used-by {@link FoldersCliManager#listProjects}
	 * @used-by {@link FoldersCliManager#mutateConfig}
	 * @used-by {@link FoldersCliManager#resolveFolder}
	 * @used-by {@link import('./folders-manager.js')}
	 * @used-by {@link import('./folders-storage.test.js')}
	 */
	readConfig(configPath = this.configPath) {
		// 2026-12-30
		// "Relocate runtime Folders state out of Git repository into meta data directory":
		// https://github.com/dmitry-ai/antigravity-addons/issues/104
		if (path.resolve(configPath) === path.resolve(DEFAULT_CONFIG_PATH)) {
			ensureMigratedConfig(configPath, path.join(__dirname, 'folders.json'), this.fs);
		}
		let r = {folders: [], projectFolderMap: {}};
		if (this.fs.existsSync(configPath) || this.fs.existsSync(configPath + '.bak')) {
			const loaded = readRawConfigWithBackup(configPath, this.fs);
			if (loaded.fromBackup) {
				writeFileAtomic(configPath, loaded.raw, {fs: this.fs, sync: true});
			}
			r = loaded.data;
			this.revisions.set(r, crypto.createHash('sha256').update(loaded.raw).digest('hex'));
		}
		return r;
	}
	/**
	 * @used-by {@link import('./folders-manager.js')}
	 */
	removeFolder(query, configPath = this.configPath) {
		return this.mutateConfig(configPath, data => {
			const folder = this.requireFolder(data.folders, query);
			let r = {result: false};
			if (folder) {
				const promotedFolders = data.folders.filter(f => folder.id === f.parentId).length;
				const promotedProjects = Object.values(data.projectFolderMap).filter(fId => folder.id === fId).length;
				const next = model.applyAction(data, {action: 'remove-folder', id: folder.id});
				this.logger.log(`✅ Folder "${folder.name}" (${folder.id}) deleted. Promoted subfolders: ${promotedFolders}, projects: ${promotedProjects}.`);
				r = {next, result: true};
			}
			return r;
		});
	}
	/**
	 * @used-by {@link import('./folders-manager.js')}
	 */
	renameFolder(query, newName, configPath = this.configPath) {
		return this.mutateConfig(configPath, data => {
			const target = this.requireFolder(data.folders, query);
			const cleanName = String(newName || '').trim();
			let r = {result: false};
			if (target) {
				try {
					const next = model.applyAction(data, {action: 'rename-folder', id: target.id, newName: cleanName});
					this.logger.log(`✅ Folder "${target.name}" renamed to "${cleanName}" (ID: ${target.id}).`);
					r = {next, result: true};
				}
				catch (error) {
					if (!/collision/i.test(error.message)) {
						throw error;
					}
					this.logger.error(`❌ A folder named "${cleanName}" already exists in the same branch.`);
				}
			}
			return r;
		});
	}
	/**
	 * @used-by {@link FoldersCliManager#assignProject}
	 * @used-by {@link FoldersCliManager#moveFolder}
	 * @used-by {@link FoldersCliManager#removeFolder}
	 * @used-by {@link FoldersCliManager#renameFolder}
	 */
	requireFolder(folders, query, message = `❌ Folder "${query}" not found.`) {
		const r = this.findFolder(folders, query);
		if (!r) {
			this.logger.error(message);
		}
		return r;
	}
	/**
	 * @used-by {@link FoldersCliManager#assignProject}
	 * @used-by {@link FoldersCliManager#unassignProject}
	 */
	requireProject(query) {
		const r = this.resolveProject(query);
		if (!r) {
			this.logger.error(`❌ Project "${query}" not found.`);
		}
		return r;
	}
	/**
	 * @used-by {@link import('./folders-manager.js')}
	 */
	resolveFolder(query, configPath = this.configPath) {
		return query ? this.findFolder(this.readConfig(configPath).folders, query) : null;
	}
	/**
	 * @used-by {@link FoldersCliManager#requireProject}
	 * @used-by {@link import('./architecture.test.js')}
	 * @used-by {@link import('./folders-manager.js')}
	 */
	resolveProject(query) {
		let r = null;
		if (query) {
			const projects = this.loadAntigravityProjects();
			const qLower = query.toLowerCase().trim();
			const exact = projects.find(p => query === p.id) || projects.find(p => qLower === p.name.toLowerCase());
			if (exact) {
				r = exact;
			}
			else {
				const bySub = projects.filter(p => p.name.toLowerCase().includes(qLower));
				if (1 < bySub.length) {
					this.logger.warn(`Ambiguous project name "${query}". Matches:`, bySub.map(p => `"${p.name}" (${p.id})`));
				}
				r = bySub[0] || {id: query, name: query};
			}
		}
		return r;
	}
	// 2026-11-14
	// "Unify Folders domain validation, tree traversal helpers, store checks, and CLI listing/mutations around folders-model.js":
	// https://github.com/dmitry-ai/antigravity-addons/issues/31
	/**
	 * @used-by {@link import('./folders-manager.js')}
	 */
	setEnabled(enabled, toolPath = path.join(__dirname, 'tool.json')) {
		const tool = JSON.parse(this.fs.readFileSync(toolPath, 'utf8'));
		tool.enabled = Boolean(enabled);
		writeFileAtomic(toolPath, JSON.stringify(tool, null, '\t') + '\n', {sync: true});
		return tool.enabled;
	}
	/**
	 * @used-by {@link import('./folders-manager.js')}
	 */
	unassignProject(projQuery, configPath = this.configPath) {
		return this.mutateConfig(configPath, data => {
			const project = this.requireProject(projQuery);
			const oldFolderId = project ? data.projectFolderMap[project.id] : null;
			let r = {result: false};
			if (project && !oldFolderId) {
				this.logger.log(`ℹ️ Project "${project.name}" is not in any folder (already at root).`);
				r = {result: true};
			}
			else if (project) {
				const oldFolder = data.folders.find(f => oldFolderId === f.id);
				const next = model.applyAction(data, {action: 'unassign-project', projectId: project.id});
				this.logger.log(`✅ Project "${project.name}" removed from folder "${oldFolder?.name || oldFolderId}" (moved to root).`);
				r = {next, result: true};
			}
			return r;
		});
	}
	/**
	 * @used-by {@link FoldersCliManager#mutateConfig}
	 * @used-by {@link import('./folders-manager.js')}
	 */
	writeConfig(data, configPath = this.configPath, {expectedHash = this.revisions.get(data)} = {}) {
		this.revisions.set(data, persistConfig(configPath, data, {expectedHash, fs: this.fs}));
	}
}
// 2026-12-30
// "Relocate runtime Folders state out of Git repository into meta data directory":
// https://github.com/dmitry-ai/antigravity-addons/issues/104
/**
 * @used-by {@link FoldersCliManager#readConfig}
 * @used-by {@link import('./cdp-runtime.js').FoldersStore#constructor}
 * @used-by {@link import('./cdp-runtime.js')}
 * @used-by {@link import('./folders-storage.test.js')}
 * @used-by {@link import('./verify.js')}
 */
const ensureMigratedConfig = (targetPath = DEFAULT_CONFIG_PATH, legacyPath = path.join(__dirname, 'folders.json'), fileSystem = fs) => {
	let r = false;
	if (!fileSystem.existsSync(targetPath) && !fileSystem.existsSync(targetPath + '.bak') && path.resolve(targetPath) !== path.resolve(legacyPath) && fileSystem.existsSync(legacyPath)) {
		try {
			const rawBuf = fileSystem.readFileSync(legacyPath);
			if (0 < rawBuf.length && -1 === rawBuf.indexOf(0)) {
				const text = rawBuf.toString('utf8');
				const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
				model.validateConfig(parsed);
				writeFileAtomic(targetPath, text, {fs: fileSystem, sync: true});
				r = true;
			}
		}
		catch {}
	}
	return r;
};
// 2026-11-14
// "Consolidate Folders module loader, tree indexer, declarative DOM helper, and CAS store/CLI wrappers":
// https://github.com/dmitry-ai/antigravity-addons/issues/44
/**
 * @used-by {@link FoldersCliManager#writeConfig}
 * @used-by {@link import('./cdp-runtime.js').FoldersStore#dispatch}
 * @used-by {@link import('./cdp-runtime.js')}
 * @used-by {@link import('./folders-storage.test.js')}
 */
const persistConfig = (configPath, data, {expectedHash, fs: fileSystem = fs, validate = true} = {}) => {
	if (validate) {
		model.validateConfig(data);
	}
	const raw = fileSystem.existsSync(configPath) ? fileSystem.readFileSync(configPath) : null;
	if (expectedHash && (!raw || expectedHash !== crypto.createHash('sha256').update(raw).digest('hex'))) {
		throw Error('Folders configuration changed concurrently; reload it and retry');
	}
	const prev = raw ? raw.toString('utf8') : '';
	const eol = prev.includes('\r\n') ? '\r\n' : '\n';
	const text = (prev.startsWith('\uFEFF') ? '\uFEFF' : '') + JSON.stringify(data, null, '\t').replace(/\n/g, eol) + (prev.endsWith('\n') ? eol : '');
	// 2026-11-13
	// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
	// https://github.com/dmitry-ai/antigravity-addons/issues/25
	// 2026-12-30
	// "Relocate runtime Folders state out of Git repository into meta data directory":
	// https://github.com/dmitry-ai/antigravity-addons/issues/104
	let backupValid = false;
	if (raw && 0 < raw.length && -1 === raw.indexOf(0)) {
		try {
			model.validateConfig(JSON.parse(prev.replace(/^\uFEFF/, '')));
			backupValid = true;
		}
		catch {}
	}
	if (backupValid) {
		writeFileAtomic(configPath + '.bak', raw, {fs: fileSystem, sync: true});
	}
	writeFileAtomic(configPath, text, {fs: fileSystem, sync: true});
	return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
};
// 2026-12-30
// "Relocate runtime Folders state out of Git repository into meta data directory":
// https://github.com/dmitry-ai/antigravity-addons/issues/104
/**
 * @used-by {@link FoldersCliManager#readConfig}
 * @used-by {@link import('./cdp-runtime.js').FoldersStore#reload}
 * @used-by {@link import('./cdp-runtime.js')}
 * @used-by {@link import('./folders-storage.test.js')}
 * @used-by {@link import('./verify.js')}
 */
const readRawConfigWithBackup = (configPath, fileSystem = fs) => {
	const parse = file => {
		const raw = fileSystem.readFileSync(file, 'utf8');
		if (0 === raw.length || raw.includes('\u0000')) {
			throw Error(`Folders configuration is empty or NUL-corrupted: ${file}`);
		}
		const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
		model.validateConfig(data);
		return {data, raw};
	};
	let r;
	try {
		r = {...parse(configPath), fromBackup: false};
	}
	catch (error) {
		const backup = configPath + '.bak';
		if (!fileSystem.existsSync(backup)) {
			throw error;
		}
		r = {...parse(backup), fromBackup: true};
	}
	return r;
};
/**
 * @used-by {@link FoldersCliManager#addFolder}
 */
const slugify = name => 'folder-' + name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
const defaultManager = new FoldersCliManager();
/**
 * @uses {@link FoldersCliManager#addFolder}
 * @uses {@link FoldersCliManager#assignProject}
 * @uses {@link FoldersCliManager#listAll}
 * @uses {@link FoldersCliManager#listProjects}
 * @uses {@link FoldersCliManager#moveFolder}
 * @uses {@link FoldersCliManager#readConfig}
 * @uses {@link FoldersCliManager#removeFolder}
 * @uses {@link FoldersCliManager#renameFolder}
 * @uses {@link FoldersCliManager#resolveFolder}
 * @uses {@link FoldersCliManager#resolveProject}
 * @uses {@link FoldersCliManager#setEnabled}
 * @uses {@link FoldersCliManager#unassignProject}
 * @uses {@link FoldersCliManager#writeConfig}
 */
const bound = Object.fromEntries([
	'addFolder', 'assignProject', 'listAll', 'listProjects', 'moveFolder', 'readConfig',
	'removeFolder', 'renameFolder', 'resolveFolder', 'resolveProject', 'setEnabled', 'unassignProject', 'writeConfig'
].map(k => [k, (...args) => defaultManager[k](...args)]));
// 2026-11-14
// "Consolidate Folders module loader, tree indexer, declarative DOM helper, and CAS store/CLI wrappers":
// https://github.com/dmitry-ai/antigravity-addons/issues/44
const CLI_COMMANDS = {
	'add-folder': {min: 1, usage: 'add-folder <folder_name> [parent] [color] [configPath]', run: args => bound.addFolder(args[0], args[1], args[2], args[3])},
	assign: {min: 2, usage: 'assign <project_name> <folder_name>', run: args => bound.assignProject(args[0], args[1])},
	disable: {min: 0, run: () => bound.setEnabled(false)},
	enable: {min: 0, run: () => bound.setEnabled(true)},
	list: {min: 0, run: () => bound.listAll()},
	'move-folder': {min: 1, usage: 'move-folder <folder_id_or_name> <new_parent_or_root>', run: args => bound.moveFolder(args[0], args[1] || null)},
	projects: {min: 0, run: () => bound.listProjects()},
	'remove-folder': {min: 1, usage: 'remove-folder <folder_name_or_id>', run: args => bound.removeFolder(args[0])},
	'rename-folder': {min: 2, usage: 'rename-folder <old_name_or_id> <new_name>', run: args => bound.renameFolder(args[0], args[1])},
	unassign: {min: 1, usage: 'unassign <project_name>', run: args => bound.unassignProject(args[0])}
};
if (require.main === module) {
	const [,, cmd, ...args] = process.argv;
	const entry = CLI_COMMANDS[cmd];
	if (entry) {
		if (args.filter(Boolean).length < entry.min) {
			console.error(`Usage: node folders-manager.js ${entry.usage}`);
			process.exit(1);
		}
		entry.run(args);
	}
	else {
		console.log(['Folder management commands:', ...Object.entries(CLI_COMMANDS).map(([name, spec]) => `\tnode folders-manager.js ${spec.usage || name}`)].join('\n'));
		bound.listAll();
	}
}
module.exports = {DEFAULT_CONFIG_PATH, FoldersCliManager, ...bound, ensureMigratedConfig, getDescendantIds, getFolderPath, persistConfig, readRawConfigWithBackup, resolveDefaultConfigPath, validateTree};
