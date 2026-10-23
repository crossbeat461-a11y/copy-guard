import { App, Notice, normalizePath, TFile, TFolder } from "obsidian";
import {
	stripOfficialSyncHyphenConflict,
	stripProtonDriveSuffixes,
} from "./conflict-names";
import {
	shouldListEmptyFolder,
	shouldListEmptyShellFile,
	uniqueTrashDest,
} from "./empty-shells";
import { formatAge, t } from "./i18n";
import type { CopyGuardSettings } from "./settings";
import {
	isTrashIndexPath,
	loadTrashIndex,
	saveTrashIndex,
	trashIndexPath,
} from "./trashIndex";

export type CandidateType = "conflict" | "empty" | "temp" | "shell";

export interface ScanCandidate {
	type: CandidateType;
	path: string;
	file?: TFile;
	folder?: TFolder;
	reason: string;
	/** For conflicts, the vault-relative path of the original file it was matched against. */
	pairPath?: string;
	/** True when pairPath exists and both files have the same bytes. */
	sameContent?: boolean;
}

export function candidatePath(c: ScanCandidate): string {
	return c.path;
}

export function candidateItem(c: ScanCandidate): TFile | TFolder | undefined {
	return c.file ?? c.folder;
}

interface ConflictPattern {
	id: string;
	risky: boolean;
	label: () => string;
	/** Returns the stripped base name (without extension) if the basename matches, else null. */
	strip: (basename: string) => string | null;
}

/** `Note (…keyword…)` / `Note（…keyword…）` — account name may come before the keyword. */
function stripParenKeyword(basename: string, keyword: RegExp): string | null {
	const m = basename.match(/^(.*?)[（(]([^）)]*)[）)]\s*$/);
	if (!m || m[1].trim().length === 0) return null;
	if (!keyword.test(m[2])) return null;
	return m[1].trim();
}

const CONFLICT_PATTERNS: ConflictPattern[] = [
	{
		id: "proton-drive",
		risky: false,
		label: () => t("protonDriveConflict"),
		strip: stripProtonDriveSuffixes,
	},
	{
		id: "official-sync-hyphen",
		risky: false,
		label: () => t("officialSyncConflict"),
		strip: stripOfficialSyncHyphenConflict,
	},
	{
		id: "conflicted-copy-en",
		risky: false,
		label: () => t("conflictedCopyEn"),
		// Dropbox / Nextcloud EN: `Note (Alice's conflicted copy 2026-08-31)`
		strip: (basename) => stripParenKeyword(basename, /conflicted copy/i),
	},
	{
		id: "conflicted-copy-ja",
		risky: false,
		label: () => t("conflictCopyJa"),
		// Dropbox JA: `Note (Alice の競合コピー 2026-08-31)`
		strip: (basename) => stripParenKeyword(basename, /競合コピー/),
	},
	{
		id: "conflicted-copy-de",
		risky: false,
		label: () => t("conflictCopyDe"),
		strip: (basename) =>
			stripParenKeyword(basename, /konfliktkopie|in konflikt stehende kopie/i),
	},
	{
		id: "conflicted-copy-ko",
		risky: false,
		label: () => t("conflictCopyKo"),
		strip: (basename) => stripParenKeyword(basename, /충돌하는 사본|충돌하는 복사본|충돌 복사본/),
	},
	{
		id: "conflicted-copy-zh",
		risky: false,
		label: () => t("conflictCopyZh"),
		strip: (basename) => stripParenKeyword(basename, /冲突的副本|衝突的複本/),
	},
	{
		id: "conflicted-copy-es",
		risky: false,
		label: () => t("conflictCopyEs"),
		strip: (basename) => stripParenKeyword(basename, /copia en conflicto/i),
	},
	{
		id: "conflicted-copy-pt",
		risky: false,
		label: () => t("conflictCopyPt"),
		strip: (basename) => stripParenKeyword(basename, /c[oó]pia em conflito/i),
	},
	{
		id: "official-sync-conflict",
		risky: false,
		label: () => t("officialSyncConflict"),
		// Official Sync leftover: `Note (conflict 2026-08-31 1234)`
		strip: (basename) => {
			const m = basename.match(
				/^(.*?)\s*[（(]\s*conflict\s+\d{4}[-./]\d{1,2}[-./]\d{1,2}[^）)]*[）)]\s*$/i
			);
			return m && m[1].trim().length > 0 ? m[1].trim() : null;
		},
	},
	{
		id: "nextcloud-conflict",
		risky: false,
		label: () => t("nextcloudConflict"),
		strip: (basename) => {
			const m = basename.match(/^(.*?)_conflict-\d{8}(?:-\d{6})?$/);
			return m && m[1].trim().length > 0 ? m[1].trim() : null;
		},
	},
	{
		id: "sync-conflict",
		risky: false,
		label: () => t("syncConflict"),
		strip: (basename) => {
			const m = basename.match(/^(.*?)\.sync-conflict-\d{8}-\d{6}-[a-z0-9]+$/i);
			return m && m[1].trim().length > 0 ? m[1].trim() : null;
		},
	},
	{
		id: "numbered-duplicate",
		risky: true,
		label: () => t("numberedDuplicate"),
		strip: (basename) => {
			const m1 = basename.match(/^(.*?)\s+\d+$/);
			if (m1 && m1[1].trim().length > 0) return m1[1].trim();
			const m2 = basename.match(/^(.*?)\s*\(\d+\)$/);
			if (m2 && m2[1].trim().length > 0) return m2[1].trim();
			return null;
		},
	},
];

const TEMP_NAME_PATTERNS: RegExp[] = [
	/\.tmp$/i,
	/~$/,
	/^~\$/,
	/\.crdownload$/i,
	/\.part$/i,
];

function isPlaceholderOrHidden(file: TFile): boolean {
	if (file.extension.toLowerCase() === "icloud") return true;
	if (file.name.startsWith(".")) return true;
	return false;
}

function getOpenFilePaths(app: App): Set<string> {
	const paths = new Set<string>();
	app.workspace.iterateAllLeaves((leaf) => {
		const file = (leaf.view as { file?: TFile }).file;
		if (file?.path) paths.add(file.path);
	});
	return paths;
}

function folderPath(file: TFile): string {
	return file.parent ? file.parent.path : "";
}

function normalizeFolder(path: string): string {
	return normalizePath(path).replace(/\/+$/, "");
}

function isWithinFolder(filePath: string, folder: string): boolean {
	const f = normalizeFolder(folder);
	if (f === "" || f === "/") return true;
	return filePath === f || filePath.startsWith(f + "/");
}

/** Applies scope + exclude folder settings to the full file list. */
export function getScopedFiles(app: App, settings: CopyGuardSettings): TFile[] {
	const trash = normalizeFolder(settings.trashFolderName);
	const excludes = [
		trash,
		...settings.excludeFolders.map(normalizeFolder),
		...settings.skipScanPaths.map(normalizeFolder),
	];
	const scopes = settings.scanFolders.map(normalizeFolder);

	return app.vault.getFiles().filter((file) => {
		const path = file.path;
		if (excludes.some((ex) => isWithinFolder(path, ex))) return false;
		if (scopes.length > 0 && !scopes.some((sc) => isWithinFolder(path, sc))) return false;
		return true;
	});
}

function collectFoldersRecursive(folder: TFolder, out: TFolder[]): void {
	for (const child of folder.children) {
		if (child instanceof TFolder) {
			out.push(child);
			collectFoldersRecursive(child, out);
		}
	}
}

/** Applies scope + exclude folder settings to every folder except the vault root. */
export function getScopedFolders(app: App, settings: CopyGuardSettings): TFolder[] {
	const trash = normalizeFolder(settings.trashFolderName);
	const excludes = [
		trash,
		...settings.excludeFolders.map(normalizeFolder),
		...settings.skipScanPaths.map(normalizeFolder),
	];
	const scopes = settings.scanFolders.map(normalizeFolder);
	const folders: TFolder[] = [];
	collectFoldersRecursive(app.vault.getRoot(), folders);
	return folders.filter((folder) => {
		const path = folder.path;
		if (path === "" || path === "/" || path === ".") return false;
		if (excludes.some((ex) => isWithinFolder(path, ex))) return false;
		if (scopes.length > 0 && !scopes.some((sc) => isWithinFolder(path, sc))) return false;
		return true;
	});
}

export function scanConflicts(settings: CopyGuardSettings, files: TFile[]): ScanCandidate[] {
	const candidates: ScanCandidate[] = [];
	const patterns = CONFLICT_PATTERNS.filter((p) => settings.includeNumberedDuplicates || !p.risky);

	const byFolder = new Map<string, TFile[]>();
	for (const f of files) {
		const folder = folderPath(f);
		const list = byFolder.get(folder);
		if (list) list.push(f);
		else byFolder.set(folder, [f]);
	}

	for (const f of files) {
		for (const pattern of patterns) {
			const strippedBase = pattern.strip(f.basename);
			if (!strippedBase) continue;
			const siblings = byFolder.get(folderPath(f)) ?? [];
			const pair = siblings.find(
				(s) => s.path !== f.path && s.basename === strippedBase && s.extension === f.extension
			);
			if (pair) {
				candidates.push({
					type: "conflict",
					path: f.path,
					file: f,
					reason: `${pattern.label()} → ${t("original")}: ${pair.name}`,
					pairPath: pair.path,
				});
				break;
			}
			if (!pattern.risky) {
				candidates.push({
					type: "conflict",
					path: f.path,
					file: f,
					reason: `${pattern.label()} → ${t("noOriginal")}`,
				});
				break;
			}
		}
	}
	return candidates;
}

function buffersEqual(a: ArrayBuffer, b: ArrayBuffer): boolean {
	if (a.byteLength !== b.byteLength) return false;
	const va = new Uint8Array(a);
	const vb = new Uint8Array(b);
	for (let i = 0; i < va.length; i++) {
		if (va[i] !== vb[i]) return false;
	}
	return true;
}

/** When a conflict has an original in the same folder, mark whether the bytes match. */
export async function annotateSameContent(app: App, candidates: ScanCandidate[]): Promise<void> {
	for (const candidate of candidates) {
		if (candidate.type !== "conflict" || !candidate.pairPath || !candidate.file) continue;
		const pair = app.vault.getAbstractFileByPath(candidate.pairPath);
		if (!(pair instanceof TFile)) continue;
		if (candidate.file.stat.size !== pair.stat.size) {
			candidate.sameContent = false;
			continue;
		}
		try {
			const left = await app.vault.readBinary(candidate.file);
			const right = await app.vault.readBinary(pair);
			candidate.sameContent = buffersEqual(left, right);
		} catch {
			/* leave sameContent unset when a file cannot be read */
		}
	}
}

export function scanEmptyFiles(app: App, settings: CopyGuardSettings, files: TFile[]): ScanCandidate[] {
	const now = Date.now();
	const thresholdMs = settings.emptyMinAgeDays * 24 * 60 * 60 * 1000;
	const extensions = new Set(settings.emptyExtensions.map((e) => e.toLowerCase()));
	const openPaths = getOpenFilePaths(app);

	return files
		.filter((f) => extensions.has(f.extension.toLowerCase()))
		.filter((f) => f.stat.size === 0)
		.filter((f) => now - f.stat.mtime >= thresholdMs)
		.filter((f) => !openPaths.has(f.path))
		.map((f) => ({
			type: "empty" as const,
			path: f.path,
			file: f,
			reason: t("emptyFileReason", { age: formatAge(now - f.stat.mtime) }),
		}));
}

export function scanTempFiles(app: App, settings: CopyGuardSettings, files: TFile[]): ScanCandidate[] {
	const now = Date.now();
	const thresholdMs = settings.tempMinAgeDays * 24 * 60 * 60 * 1000;
	const openPaths = getOpenFilePaths(app);

	return files
		.filter((f) => !isPlaceholderOrHidden(f))
		.filter((f) => TEMP_NAME_PATTERNS.some((re) => re.test(f.name)))
		.filter((f) => now - f.stat.mtime >= thresholdMs)
		.filter((f) => !openPaths.has(f.path))
		.map((f) => ({
			type: "temp" as const,
			path: f.path,
			file: f,
			reason: t("tempFileReason", { age: formatAge(now - f.stat.mtime) }),
		}));
}

export function scanEmptyShells(app: App, settings: CopyGuardSettings, files: TFile[]): ScanCandidate[] {
	const openPaths = getOpenFilePaths(app);
	const listed = new Set<string>();
	const candidates: ScanCandidate[] = [];

	for (const f of files) {
		if (
			!shouldListEmptyShellFile({
				size: f.stat.size,
				name: f.name,
				extension: f.extension,
				isOpen: openPaths.has(f.path),
				alreadyListed: listed.has(f.path),
			})
		) {
			continue;
		}
		listed.add(f.path);
		candidates.push({
			type: "shell",
			path: f.path,
			file: f,
			reason: t("emptyShellFileReason"),
		});
	}

	for (const folder of getScopedFolders(app, settings)) {
		if (
			!shouldListEmptyFolder({
				path: folder.path,
				name: folder.name,
				childCount: folder.children.length,
				scopes: settings.scanFolders.map(normalizeFolder),
				excludes: [
					normalizeFolder(settings.trashFolderName),
					...settings.excludeFolders.map(normalizeFolder),
					...settings.skipScanPaths.map(normalizeFolder),
				],
			})
		) {
			continue;
		}
		candidates.push({
			type: "shell",
			path: folder.path,
			folder,
			reason: t("emptyShellFolderReason"),
		});
	}

	return candidates;
}

export interface RunScanOptions {
	includeConflict: boolean;
	includeEmpty: boolean;
	includeEmptyShells: boolean;
	includeTemp: boolean;
	includeNumberedDuplicates: boolean;
}

export function runScan(app: App, settings: CopyGuardSettings, options: RunScanOptions): ScanCandidate[] {
	const effectiveSettings: CopyGuardSettings = {
		...settings,
		includeNumberedDuplicates: options.includeNumberedDuplicates,
	};
	const files = getScopedFiles(app, effectiveSettings);
	const results: ScanCandidate[] = [];
	if (options.includeConflict) results.push(...scanConflicts(effectiveSettings, files));
	if (options.includeEmpty) results.push(...scanEmptyFiles(app, effectiveSettings, files));
	if (options.includeTemp) results.push(...scanTempFiles(app, effectiveSettings, files));
	if (options.includeEmptyShells) {
		const listed = new Set(results.map((c) => c.path));
		for (const candidate of scanEmptyShells(app, effectiveSettings, files)) {
			if (listed.has(candidate.path)) continue;
			listed.add(candidate.path);
			results.push(candidate);
		}
	}
	return results;
}

async function ensureFolder(app: App, folderPath: string): Promise<void> {
	const normalized = normalizeFolder(folderPath);
	if (normalized === "" || normalized === "." || normalized === "/") return;
	const parts = normalized.split("/");
	let acc = "";
	for (const part of parts) {
		acc = acc ? `${acc}/${part}` : part;
		const existing = app.vault.getAbstractFileByPath(acc);
		if (existing instanceof TFolder) continue;
		if (existing) {
			throw new Error(`Cannot create folder; a file occupies ${acc}`);
		}
		await app.vault.createFolder(acc);
	}
}

function nextTrashDest(app: App, trashPath: string, item: TFile | TFolder): string {
	if (item instanceof TFile) {
		let destName = item.name;
		let dest = normalizePath(`${trashPath}/${destName}`);
		let counter = 1;
		while (app.vault.getAbstractFileByPath(dest)) {
			destName = `${item.basename} (${counter}).${item.extension}`;
			dest = normalizePath(`${trashPath}/${destName}`);
			counter++;
		}
		return dest;
	}
	const occupied = new Set(app.vault.getAllLoadedFiles().map((f) => f.path));
	return uniqueTrashDest(occupied, trashPath, item.name);
}

/** Ensures the trash folder exists and moves the given files or empty folders into it. */
export async function moveToTrash(
	app: App,
	trashFolderName: string,
	items: Array<TFile | TFolder>
): Promise<{ moved: number; failed: Array<TFile | TFolder>; indexSaved: boolean }> {
	const trashPath = normalizeFolder(trashFolderName);
	const existing = app.vault.getAbstractFileByPath(trashPath);
	if (!existing) {
		await app.vault.createFolder(trashPath);
	}

	let moved = 0;
	const failed: Array<TFile | TFolder> = [];
	const index = await loadTrashIndex(app, trashFolderName);

	for (const item of items) {
		if (isTrashIndexPath(item.path, trashFolderName)) continue;
		if (item.path === "" || item.path === "/" || item.path === ".") {
			failed.push(item);
			continue;
		}
		if (item instanceof TFolder && item.children.length !== 0) {
			failed.push(item);
			continue;
		}
		const originalPath = item.path;
		const dest = nextTrashDest(app, trashPath, item);
		try {
			await app.fileManager.renameFile(item, dest);
			index.set(dest, originalPath);
			moved++;
		} catch {
			failed.push(item);
		}
	}

	let indexSaved = true;
	try {
		await saveTrashIndex(app, trashFolderName, index);
	} catch {
		indexSaved = false;
	}

	return { moved, failed, indexSaved };
}

function collectFilesRecursive(folder: TFolder, out: TFile[]): void {
	for (const child of folder.children) {
		if (child instanceof TFile) out.push(child);
		else if (child instanceof TFolder) collectFilesRecursive(child, out);
	}
}

function collectFoldersIn(folder: TFolder, out: TFolder[]): void {
	for (const child of folder.children) {
		if (child instanceof TFolder) {
			out.push(child);
			collectFoldersIn(child, out);
		}
	}
}

export function getTrashFolder(app: App, trashFolderName: string): TFolder | null {
	const abstract = app.vault.getAbstractFileByPath(normalizeFolder(trashFolderName));
	return abstract instanceof TFolder ? abstract : null;
}

function collectUserTrashFiles(app: App, trashFolderName: string): TFile[] {
	const folder = getTrashFolder(app, trashFolderName);
	if (!folder) return [];
	const files: TFile[] = [];
	collectFilesRecursive(folder, files);
	return files.filter((file) => !isTrashIndexPath(file.path, trashFolderName));
}

function collectUserTrashItems(app: App, trashFolderName: string): Array<TFile | TFolder> {
	const folder = getTrashFolder(app, trashFolderName);
	if (!folder) return [];
	const files = collectUserTrashFiles(app, trashFolderName);
	const folders: TFolder[] = [];
	collectFoldersIn(folder, folders);
	return [...files, ...folders];
}

export function countTrashFiles(app: App, trashFolderName: string): number {
	return collectUserTrashItems(app, trashFolderName).length;
}

export async function emptyTrashFolder(app: App, trashFolderName: string): Promise<number> {
	const folder = getTrashFolder(app, trashFolderName);
	if (!folder) return 0;
	const files = collectUserTrashFiles(app, trashFolderName);
	let deleted = 0;
	for (const file of files) {
		try {
			await app.fileManager.trashFile(file);
			deleted++;
		} catch {
			/* skip files the app cannot trash */
		}
	}
	const leftoverFolders: TFolder[] = [];
	collectFoldersIn(folder, leftoverFolders);
	leftoverFolders.sort((a, b) => b.path.length - a.path.length);
	for (const leftover of leftoverFolders) {
		try {
			await app.fileManager.trashFile(leftover);
			deleted++;
		} catch {
			/* skip folders the app cannot trash */
		}
	}
	const indexFile = app.vault.getAbstractFileByPath(trashIndexPath(trashFolderName));
	if (indexFile instanceof TFile) {
		try {
			await app.fileManager.trashFile(indexFile);
		} catch {
			/* index is removed last; a leftover index is not user data */
		}
	}
	return deleted;
}

export interface RestoreResult {
	restored: number;
	occupied: number;
	failed: number;
	unindexed: number;
	empty: boolean;
}

export async function restoreFromTrash(app: App, trashFolderName: string): Promise<RestoreResult> {
	const userItems = collectUserTrashItems(app, trashFolderName);
	if (userItems.length === 0) {
		return { restored: 0, occupied: 0, failed: 0, unindexed: 0, empty: true };
	}

	const index = await loadTrashIndex(app, trashFolderName);
	const remaining = new Map(index);
	const result: RestoreResult = {
		restored: 0,
		occupied: 0,
		failed: 0,
		unindexed: 0,
		empty: false,
	};

	for (const item of userItems) {
		if (!index.has(item.path)) result.unindexed++;
	}

	for (const [trashPath, originalPath] of index) {
		const file = app.vault.getAbstractFileByPath(trashPath);
		if (!(file instanceof TFile) && !(file instanceof TFolder)) {
			remaining.delete(trashPath);
			continue;
		}
		const occupied = app.vault.getAbstractFileByPath(originalPath);
		if (occupied) {
			result.occupied++;
			continue;
		}
		const slash = originalPath.lastIndexOf("/");
		const parent = slash >= 0 ? originalPath.slice(0, slash) : "";
		try {
			if (parent) await ensureFolder(app, parent);
			await app.fileManager.renameFile(file, originalPath);
			remaining.delete(trashPath);
			result.restored++;
		} catch {
			result.failed++;
		}
	}

	try {
		await saveTrashIndex(app, trashFolderName, remaining);
	} catch {
		/* occupied / failed entries stay in the live map; next load may miss them */
	}

	return result;
}

export function noticeRestoreResult(result: RestoreResult): void {
	if (result.empty) {
		new Notice(t("restoreEmpty"));
		return;
	}
	if (result.restored > 0) new Notice(t("restoredCount", { count: result.restored }));
	if (result.occupied > 0) new Notice(t("restoreOccupied", { count: result.occupied }));
	if (result.failed > 0) new Notice(t("restoreFailed", { count: result.failed }));
	if (result.unindexed > 0) new Notice(t("restoreUnindexed", { count: result.unindexed }));
	if (result.restored === 0 && result.occupied === 0 && result.failed === 0 && result.unindexed === 0) {
		new Notice(t("restoreNothing"));
	}
}
