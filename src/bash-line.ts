/**
 * What a bash call did, read without p4: whether its command line only runs this
 * extension's tools, whether it involves Perforce at all, and the files omp saw it
 * change (`details.changes` on the bash result, omp 19.4 and later).
 */

/**
 * True when every command on the line is one of `tools` (run as omp tool commands) or a `cd`.
 * Such a line changes files only through those tools, which never took rewind snapshots as
 * top-level tools either. Anything unusual (redirects, substitutions, other programs) is false.
 */
export function onlyToolCommands(command: string, tools: readonly string[]): boolean {
	if (/[<>`]|\$\(/.test(command)) return false;
	let ran = false;
	for (const segment of command.split(/&&|\|\||[;|&\n]/)) {
		const word = /^\s*(\S+)/.exec(segment)?.[1];
		if (word === undefined) continue;
		if (word === "cd") continue;
		if (!tools.includes(word)) return false;
		ran = true;
	}
	return ran;
}

/**
 * True when the line may run p4 (the CLI or a p4_* tool). Files such a line creates or deletes
 * can come from Perforce itself (sync, unshelve, print -o), so they are not the agent's new work.
 */
export function mentionsP4(command: string): boolean {
	return /(?:^|[^\w])p4(?:[^\w]|_|$)/.test(command);
}

export interface BashChanges {
	/** Files the call created (including move targets). */
	created: string[];
	/** Files the call deleted (including move sources). */
	deleted: string[];
	/** Files that existed before and still exist, with new content. */
	modified: string[];
	/** Moves (also in `deleted` and `created`): omp pairs a deleted file with a new one of the same content. */
	moved: { from: string; to: string }[];
	/** Changed files omp counted but did not list (past its per-call cap). */
	omitted: number;
}

/**
 * The files a bash result's `details.changes` lists: each is the card of the write (created) or
 * edit (changed, `op: "delete"`, or `rename` for a move) that would have made the change. Absolute
 * paths. Empty for older omp, which records nothing.
 */
export function bashChanges(details: unknown): BashChanges {
	const out: BashChanges = { created: [], deleted: [], modified: [], moved: [], omitted: 0 };
	if (typeof details !== "object" || details === null) return out;
	const d = details as { changes?: unknown; changesOmitted?: unknown };
	if (typeof d.changesOmitted === "number") out.omitted = d.changesOmitted;
	if (!Array.isArray(d.changes)) return out;
	for (const change of d.changes) {
		const c = change as { tool?: unknown; args?: { path?: unknown; op?: unknown; rename?: unknown } } | null;
		const p = c?.args?.path;
		if (typeof p !== "string" || !p) continue;
		if (c?.tool === "write") out.created.push(p);
		else if (c?.tool !== "edit") continue;
		else if (typeof c.args?.rename === "string" && c.args.rename) {
			out.deleted.push(p);
			out.created.push(c.args.rename);
			out.moved.push({ from: p, to: c.args.rename });
		} else if (c.args?.op === "delete") out.deleted.push(p);
		else out.modified.push(p);
	}
	return out;
}
