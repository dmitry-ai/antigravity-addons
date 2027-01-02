// 2026-11-13 Dmitrii Fediuk https://github.com/dmitrii-fediuk
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
// 2026-11-13
// "Decouple Upgrade host from Folders and Multi-Account internals, extract shared CDP/OS primitives, and unify npm test":
// https://github.com/dmitry-ai/antigravity-addons/issues/25
/**
 * @used-by {@link import('../Multi-Account/update-runner.js').UpdateRunner#constructor}
 * @used-by {@link import('../Multi-Account/update-runner.js').UpdateRunner#run}
 * @used-by {@link import('../Multi-Account/update-runner.js')}
 * @used-by {@link import('../Multi-Account/update-state.js').activeSiblingProfiles}
 * @used-by {@link import('../Multi-Account/update-state.js')}
 * @used-by {@link import('./cdp-companion.js').Companion#start}
 * @used-by {@link import('./cdp-companion.js')}
 * @used-by {@link import('./profile-endpoints.js')}
 * @used-by {@link import('./runtime-control.js').alive}
 * @used-by {@link import('./runtime-control.js')}
 */
const isPidAlive = pid => {
	let r = false;
	if (Number.isInteger(pid) && 0 < pid) {
		try {
			process.kill(pid, 0);
			r = true;
		}
		catch (error) {
			r = 'EPERM' === error?.code;
		}
	}
	return r;
};
// 2026-12-14 "Implement per-instance FolderViewStateStore and companion caller context propagation": https://github.com/dmitry-ai/antigravity-addons/issues/83
/**
 * @used-by {@link import('../Folders/cdp-runtime.js').FolderViewStateStore#readState}
 * @used-by {@link import('../Folders/cdp-runtime.js')}
 * @used-by {@link import('../Multi-Account/launcher.js').activateExisting}
 * @used-by {@link import('../Multi-Account/launcher.js').readChromeShortcut}
 * @used-by {@link import('../Multi-Account/launcher.js')}
 * @used-by {@link import('../Multi-Account/main-bootstrap.js').bootstrap}
 * @used-by {@link import('../Multi-Account/main-bootstrap.js').configureSecondaryProfile}
 * @used-by {@link import('../Multi-Account/main-bootstrap.js')}
 * @used-by {@link import('../Multi-Account/update-guard.js')}
 * @used-by {@link import('../Multi-Account/update-guard.js')} (UpdateGuard#resolveInstaller)
 * @used-by {@link import('../Multi-Account/update-state.js').activeSiblingProfiles}
 * @used-by {@link import('../Multi-Account/update-state.js').readDeferredManifest}
 * @used-by {@link import('../Multi-Account/update-state.js')}
 * @used-by {@link import('./cdp-companion.js').Companion#dispose}
 * @used-by {@link import('./cdp-companion.js').Companion#start}
 * @used-by {@link import('./cdp-companion.js').Companion#tick}
 * @used-by {@link import('./cdp-companion.js')}
 * @used-by {@link import('./profile-endpoints.js').probeProfileEndpoint}
 * @used-by {@link import('./profile-endpoints.js')}
 * @used-by {@link import('./runtime-control.js').readState}
 * @used-by {@link import('./runtime-control.js')}
 */
const readJsonSafe = (filename, fileSystem = fs) => {
	let r = null;
	try {
		r = JSON.parse(fileSystem.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
	}
	catch {
		r = null;
	}
	return r;
};
// 2026-12-14 "Implement per-instance FolderViewStateStore and companion caller context propagation": https://github.com/dmitry-ai/antigravity-addons/issues/83
const RETRYABLE_RENAME_CODES = new Set(['EACCES', 'EBUSY', 'EPERM']);
// 2026-12-29
// "Enforce crash-safe CDP companion lifecycle in Antigravity Addons":
// https://github.com/dmitry-ai/antigravity-addons/issues/99
/**
 * @used-by {@link writeFileAtomic}
 */
const renameWithRetry = (fileSystem, temporary, filename, retryMs) => {
	const buf = 0 < retryMs ? new Int32Array(new SharedArrayBuffer(4)) : null;
	for (let attempt = 0; 5 > attempt; attempt++) {
		try {
			fileSystem.renameSync(temporary, filename);
			break;
		}
		catch (error) {
			if (4 === attempt || !RETRYABLE_RENAME_CODES.has(error?.code)) {
				throw error;
			}
			if (buf) {
				Atomics.wait(buf, 0, 0, retryMs * (attempt + 1));
			}
		}
	}
};
// 2026-12-30
// "Enforce fsync-by-default atomic writes and LKG boot recovery in Antigravity Addons":
// https://github.com/dmitry-ai/antigravity-addons/issues/103
/**
 * @used-by {@link writeFileAtomic}
 */
const writeTempContent = (fileSystem, temporary, content, sync) => {
	if (!sync) {
		fileSystem.writeFileSync(temporary, content);
	}
	else {
		const descriptor = fileSystem.openSync(temporary, 'wx');
		try {
			fileSystem.writeFileSync(descriptor, content);
			fileSystem.fsyncSync(descriptor);
		}
		finally {
			fileSystem.closeSync(descriptor);
		}
	}
};
/**
 * @used-by {@link import('../Folders/cdp-runtime.js').FolderViewStateStore#writeState}
 * @used-by {@link import('../Folders/cdp-runtime.js').FoldersStore#reload}
 * @used-by {@link import('../Folders/cdp-runtime.js')}
 * @used-by {@link import('../Folders/folders-manager.js').FoldersCliManager#readConfig}
 * @used-by {@link import('../Folders/folders-manager.js').FoldersCliManager#setEnabled}
 * @used-by {@link import('../Folders/folders-manager.js').ensureMigratedConfig}
 * @used-by {@link import('../Folders/folders-manager.js').persistConfig}
 * @used-by {@link import('../Folders/folders-manager.js')}
 * @used-by {@link import('../Folders/folders-storage.test.js')}
 * @used-by {@link import('../Multi-Account/durability.test.js')}
 * @used-by {@link import('../Multi-Account/main-bootstrap.js').bootstrap}
 * @used-by {@link import('../Multi-Account/main-bootstrap.js').configureSecondaryProfile}
 * @used-by {@link import('../Multi-Account/main-bootstrap.js')}
 * @used-by {@link import('../Multi-Account/profile-manager.js').ProfileRepository#save}
 * @used-by {@link import('../Multi-Account/profile-manager.js')}
 * @used-by {@link import('../Multi-Account/skills-manifest.js').ensureSharedSkills}
 * @used-by {@link import('../Multi-Account/skills-manifest.js')}
 * @used-by {@link import('../Multi-Account/update-state.js').writeDeferredManifest}
 * @used-by {@link import('../Multi-Account/update-state.js')}
 * @used-by {@link import('./cdp-companion.js').Companion#writeState}
 * @used-by {@link import('./cdp-companion.js')}
 * @used-by {@link import('./runtime-control.js').stopRuntime}
 * @used-by {@link import('./runtime-control.js')}
 * @used-by {@link import('./test-cdp-runtime.js')}
 */
const writeFileAtomic = (filename, content, {backup = false, beforeRename, fs: fileSystem = fs, renameRetryMs = 15, sync = true} = {}) => {
	const dir = path.dirname(filename);
	fileSystem.mkdirSync(dir, {recursive: true});
	// 2026-12-30
	// "Enforce fsync-by-default atomic writes and LKG boot recovery in Antigravity Addons":
	// https://github.com/dmitry-ai/antigravity-addons/issues/103
	if (backup && fileSystem.existsSync(filename)) {
		const prev = fileSystem.readFileSync(filename);
		if (0 < prev.length && -1 === prev.indexOf(0)) {
			const bakTmp = path.join(dir, `.${path.basename(filename)}.bak.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
			try {
				writeTempContent(fileSystem, bakTmp, prev, sync);
				renameWithRetry(fileSystem, bakTmp, filename + '.bak', renameRetryMs);
			}
			finally {
				fileSystem.rmSync(bakTmp, {force: true});
			}
		}
	}
	const temporary = path.join(dir, `.${path.basename(filename)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
	try {
		writeTempContent(fileSystem, temporary, content, sync);
		beforeRename?.();
		renameWithRetry(fileSystem, temporary, filename, renameRetryMs);
	}
	finally {
		fileSystem.rmSync(temporary, {force: true});
	}
};
// 2026-11-19
// "Fail closed when active Antigravity profiles lack a reachable inspector endpoint":
// https://github.com/dmitry-ai/antigravity-addons/issues/53
/**
 * @used-by {@link import('../Multi-Account/launcher.js').activateExisting}
 * @used-by {@link import('../Multi-Account/launcher.js')}
 * @used-by {@link import('../Multi-Account/update-state.js').activeSiblingProfiles}
 * @used-by {@link import('../Multi-Account/update-state.js')}
 * @used-by {@link import('./profile-endpoints.js')}
 * @used-by {@link import('./test-cdp-runtime.js')}
 */
const isLockfileHeld = (userDataDir, fileSystem = fs) => {
	let r = false;
	if (userDataDir) {
		const lockfile = path.join(userDataDir, 'lockfile');
		let fd;
		try {
			fd = fileSystem.openSync(lockfile, 'r+');
		}
		catch (error) {
			r = ['EBUSY', 'EPERM', 'EACCES'].includes(error?.code);
		}
		finally {
			if (undefined !== fd) {
				try {
					fileSystem.closeSync(fd);
				}
				catch {}
			}
		}
	}
	return r;
};
// 2026-12-17 "Replace hardcoded legacy powershell.exe calls with PowerShell 7": https://github.com/dmitry-ai/antigravity-addons/issues/91
/**
 * @used-by {@link import('../Multi-Account/launcher.js').readChromeShortcut}
 * @used-by {@link import('../Multi-Account/launcher.js')}
 * @used-by {@link import('../Multi-Account/launcher.js')} (refreshWindowsPath)
 * @used-by {@link import('../Multi-Account/launcher.test.js')}
 * @used-by {@link import('../Multi-Account/profile-manager.js').ProfileProvisioner#add}
 * @used-by {@link import('../Multi-Account/profile-manager.js')}
 * @used-by {@link import('../Multi-Account/update-runner.js').repairShortcuts}
 * @used-by {@link import('../Multi-Account/update-runner.js')}
 * @used-by {@link import('./runtime-control.js').installStartup}
 * @used-by {@link import('./runtime-control.js')}
 * @used-by {@link import('./upgrade-runtime.js').run}
 * @used-by {@link import('./upgrade-runtime.js')}
 */
const resolvePwsh = (fileSystem = fs, env = process.env) => {
	const primary = path.join(env?.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe');
	return fileSystem.existsSync(primary) ? primary : 'pwsh';
};
module.exports = {isLockfileHeld, isPidAlive, readJsonSafe, resolvePwsh, writeFileAtomic};
