/** Path scope helpers for empty-name files and empty folders. */

export function normalizeFolderPath(path: string): string {
	return path.replace(/\\/g, "/").replace(/\/+$/, "");
}

export function isWithinFolder(filePath: string, folder: string): boolean {
	const f = normalizeFolderPath(folder);
	if (f === "" || f === "/" || f === ".") return true;
	return filePath === f || filePath.startsWith(`${f}/`);
}

export function isScopedPath(path: string, scopes: string[], excludes: string[]): boolean {
	if (excludes.some((ex) => isWithinFolder(path, ex))) return false;
	if (scopes.length > 0 && !scopes.some((sc) => isWithinFolder(path, sc))) return false;
	return true;
}

export function isHiddenName(name: string): boolean {
	return name.startsWith(".");
}

export function isEmptyByteSize(size: number): boolean {
	return size === 0;
}

/** A folder is empty only when it has no children at all. */
export function isEmptyFolderChildCount(childCount: number): boolean {
	return childCount === 0;
}

export function shouldListEmptyFolder(opts: {
	path: string;
	name: string;
	childCount: number;
	scopes: string[];
	excludes: string[];
}): boolean {
	if (opts.path === "" || opts.path === "/" || opts.path === ".") return false;
	if (isHiddenName(opts.name)) return false;
	if (!isEmptyFolderChildCount(opts.childCount)) return false;
	return isScopedPath(opts.path, opts.scopes, opts.excludes);
}

export function shouldListEmptyShellFile(opts: {
	size: number;
	name: string;
	extension: string;
	isOpen: boolean;
	alreadyListed: boolean;
}): boolean {
	if (opts.alreadyListed) return false;
	if (opts.isOpen) return false;
	if (isHiddenName(opts.name)) return false;
	if (opts.extension.toLowerCase() === "icloud") return false;
	return isEmptyByteSize(opts.size);
}

export function uniqueTrashDest(occupied: Set<string>, trashFolder: string, name: string): string {
	const root = normalizeFolderPath(trashFolder);
	let dest = `${root}/${name}`;
	let n = 1;
	while (occupied.has(dest)) {
		const dot = name.lastIndexOf(".");
		if (dot > 0) {
			dest = `${root}/${name.slice(0, dot)} (${n})${name.slice(dot)}`;
		} else {
			dest = `${root}/${name} (${n})`;
		}
		n++;
	}
	return dest;
}
