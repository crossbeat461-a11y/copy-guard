import assert from "node:assert/strict";
import { LOCALES } from "../src/i18n/locales";
import type { MessageKey } from "../src/i18n/types";
import {
	isEmptyByteSize,
	isEmptyFolderChildCount,
	isHiddenName,
	isScopedPath,
	isSkippedPath,
	mergeSkipPaths,
	removeSkipPaths,
	shouldListEmptyFolder,
	shouldListEmptyShellFile,
	uniqueTrashDest,
} from "../src/empty-shells";

assert.equal(isEmptyByteSize(0), true);
assert.equal(isEmptyByteSize(1), false);
assert.equal(isEmptyFolderChildCount(0), true);
assert.equal(isEmptyFolderChildCount(1), false);
assert.equal(isHiddenName(".obsidian"), true);
assert.equal(isHiddenName("Notes"), false);

assert.equal(isScopedPath("Notes/empty", [], []), true);
assert.equal(isScopedPath("Notes/empty", ["Notes"], []), true);
assert.equal(isScopedPath("Archive/empty", ["Notes"], []), false);
assert.equal(isScopedPath("K-Tech Trash Box/empty", [], ["K-Tech Trash Box"]), false);
assert.equal(isScopedPath("templates/empty", ["Notes"], ["templates"]), false);

assert.equal(
	shouldListEmptyFolder({
		path: "Notes/empty",
		name: "empty",
		childCount: 0,
		scopes: [],
		excludes: [],
	}),
	true
);
assert.equal(
	shouldListEmptyFolder({
		path: "Notes/empty",
		name: "empty",
		childCount: 1,
		scopes: [],
		excludes: [],
	}),
	false
);
assert.equal(
	shouldListEmptyFolder({
		path: "",
		name: "",
		childCount: 0,
		scopes: [],
		excludes: [],
	}),
	false
);
assert.equal(
	shouldListEmptyFolder({
		path: "/",
		name: "",
		childCount: 0,
		scopes: [],
		excludes: [],
	}),
	false
);
assert.equal(
	shouldListEmptyFolder({
		path: ".obsidian",
		name: ".obsidian",
		childCount: 0,
		scopes: [],
		excludes: [],
	}),
	false
);
assert.equal(
	shouldListEmptyFolder({
		path: "K-Tech Trash Box",
		name: "K-Tech Trash Box",
		childCount: 0,
		scopes: [],
		excludes: ["K-Tech Trash Box"],
	}),
	false
);
assert.equal(
	shouldListEmptyFolder({
		path: "Archive/empty",
		name: "empty",
		childCount: 0,
		scopes: ["Notes"],
		excludes: [],
	}),
	false
);

assert.equal(
	shouldListEmptyShellFile({
		size: 0,
		name: "ghost.md",
		extension: "md",
		isOpen: false,
		alreadyListed: false,
	}),
	true
);
assert.equal(
	shouldListEmptyShellFile({
		size: 0,
		name: "ghost.png",
		extension: "png",
		isOpen: false,
		alreadyListed: false,
	}),
	true
);
assert.equal(
	shouldListEmptyShellFile({
		size: 12,
		name: "ghost.md",
		extension: "md",
		isOpen: false,
		alreadyListed: false,
	}),
	false
);
assert.equal(
	shouldListEmptyShellFile({
		size: 0,
		name: "ghost.md",
		extension: "md",
		isOpen: true,
		alreadyListed: false,
	}),
	false
);
assert.equal(
	shouldListEmptyShellFile({
		size: 0,
		name: "ghost.md",
		extension: "md",
		isOpen: false,
		alreadyListed: true,
	}),
	false
);
assert.equal(
	shouldListEmptyShellFile({
		size: 0,
		name: "ghost.md.icloud",
		extension: "icloud",
		isOpen: false,
		alreadyListed: false,
	}),
	false
);
assert.equal(
	shouldListEmptyShellFile({
		size: 0,
		name: ".hidden",
		extension: "",
		isOpen: false,
		alreadyListed: false,
	}),
	false
);

assert.equal(isSkippedPath("Scratch/todo.md", ["Scratch"]), true);
assert.equal(isSkippedPath("Scratch", ["Scratch"]), true);
assert.equal(isSkippedPath("Notes/keep.md", ["Scratch"]), false);
assert.equal(isSkippedPath("Notes/keep.md", ["Notes/keep.md"]), true);
assert.equal(isSkippedPath("Notes/other.md", ["Notes/keep.md"]), false);
assert.equal(isSkippedPath("Scratch/todo.md", [""]), false);

assert.deepEqual(mergeSkipPaths(["Scratch"], ["Scratch/todo.md", " Scratch "]), ["Scratch", "Scratch/todo.md"]);
assert.deepEqual(removeSkipPaths(["Scratch", "Notes/keep.md"], ["Scratch"]), ["Notes/keep.md"]);

assert.equal(
	shouldListEmptyFolder({
		path: "Scratch",
		name: "Scratch",
		childCount: 0,
		scopes: [],
		excludes: ["Scratch"],
	}),
	false
);

const occupied = new Set(["K-Tech Trash Box/empty", "K-Tech Trash Box/ghost.md"]);
assert.equal(uniqueTrashDest(occupied, "K-Tech Trash Box", "empty"), "K-Tech Trash Box/empty (1)");
assert.equal(uniqueTrashDest(occupied, "K-Tech Trash Box", "ghost.md"), "K-Tech Trash Box/ghost (1).md");
occupied.add("K-Tech Trash Box/ghost (1).md");
assert.equal(uniqueTrashDest(occupied, "K-Tech Trash Box", "ghost.md"), "K-Tech Trash Box/ghost (2).md");

const required: MessageKey[] = [
	"enableEmptyShells",
	"enableEmptyShellsDesc",
	"emptyShells",
	"emptyShellsDesc",
	"typeEmptyShell",
	"emptyShellFileReason",
	"emptyShellFolderReason",
	"skipScanHeading",
	"skipScanDesc",
	"skipScanEmpty",
	"skipScanToggleDesc",
	"skipFromNextScanBtn",
	"skippedCount",
	"skipScanNothing",
];
for (const locale of Object.keys(LOCALES) as Array<keyof typeof LOCALES>) {
	const table = LOCALES[locale];
	for (const key of required) {
		assert.equal(typeof table[key], "string", `${locale}.${key}`);
		assert.ok(table[key].trim().length > 0, `${locale}.${key} empty`);
	}
}

console.log("empty-shells: ok");
