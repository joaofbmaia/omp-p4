import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// The extension's bash tool_result hook, driven through a stand-in for omp's `pi` and the fake p4
// (which only answers `p4 info`, for a client rooted at FAKE_P4_ROOT). No p4 server needed.

let base: string;
const dir = (...p: string[]) => path.join(base, ...p);
type Handler = (event: unknown, ctx: unknown) => unknown;
const handlers = new Map<string, Handler[]>();
const savedPath = process.env.PATH;

/** Anything: callable, any property, chains forever (arktype schemas, ui, …). */
const anything: unknown = new Proxy(function () {}, { get: (_t, p) => (p === "then" ? undefined : anything), apply: () => anything });

const pi = new Proxy(
	{
		on: (name: string, h: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), h]),
		getActiveTools: () => [],
		pi: { getAgentDir: () => dir("agent") },
	} as Record<string, unknown>,
	{ get: (t, p: string) => (p in t ? t[p] : anything) },
);

const ctx = () => ({
	cwd: dir("client"),
	hasUI: false,
	mode: "print",
	sessionManager: { getHeader: () => undefined, getBranch: () => [] },
	ui: anything,
});

async function bashResult(command: string, changes: unknown[], changesOmitted?: number): Promise<string> {
	const details = { changes, ...(changesOmitted ? { changesOmitted } : {}) };
	const event = { type: "tool_result", toolName: "bash", toolCallId: `c${Math.random()}`, input: { command }, details, isError: false, content: [] };
	const out: string[] = [];
	for (const h of handlers.get("tool_result") ?? []) {
		const r = (await h(event, ctx())) as { additionalContext?: string } | undefined;
		if (r?.additionalContext) out.push(r.additionalContext);
	}
	return out.join("\n");
}

const write = (p: string) => ({ tool: "write", mode: "execute", args: { path: p, content: "x" } });

beforeAll(async () => {
	base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "omp-p4-bash-")));
	for (const d of ["client/rtl", "client/tools/gen/.git", "agent"]) fs.mkdirSync(dir(d), { recursive: true });
	process.env.FAKE_P4_ROOT = dir("client");
	process.env.PATH = `${path.join(import.meta.dir, "fixtures")}${path.delimiter}${process.env.PATH}`;
	const { default: p4Extension } = await import("../index");
	await p4Extension(pi as never);
});

afterAll(() => {
	process.env.PATH = savedPath;
	delete process.env.FAKE_P4_ROOT;
});

describe("files bash created", () => {
	test("a new file in the client is pointed out once", async () => {
		fs.writeFileSync(dir("client/rtl/gen.sv"), "x");
		const first = await bashResult("python gen.py", [write(dir("client/rtl/gen.sv"))]);
		expect(first).toContain("new      rtl/gen.sv");
		expect(first).toContain("p4_reconcile");
		expect(await bashResult("python gen.py", [write(dir("client/rtl/gen.sv"))])).toBe("");
	});

	test("a deleted file is pointed out", async () => {
		const out = await bashResult("rm rtl/old.sv", [{ tool: "edit", mode: "execute", args: { path: dir("client/rtl/old.sv"), op: "delete" } }]);
		expect(out).toContain("deleted  rtl/old.sv");
	});

	test("files p4 wrote are left alone", async () => {
		fs.writeFileSync(dir("client/rtl/synced.sv"), "x");
		expect(await bashResult("p4 sync //depot/rtl/...", [write(dir("client/rtl/synced.sv"))])).toBe("");
	});

	test("a nested git checkout is git's", async () => {
		fs.writeFileSync(dir("client/tools/gen/out.txt"), "x");
		expect(await bashResult("make", [write(dir("client/tools/gen/out.txt"))])).toBe("");
	});

	test("files past omp's list are pointed out once per prompt", async () => {
		fs.writeFileSync(dir("client/rtl/build1.sv"), "x");
		fs.writeFileSync(dir("client/rtl/build2.sv"), "x");
		expect(await bashResult("make", [write(dir("client/rtl/build1.sv"))], 40)).toContain("40 not shown");
		expect(await bashResult("make", [write(dir("client/rtl/build2.sv"))], 40)).not.toContain("not shown");
	});

	test("a file changed in place gets no notice", async () => {
		fs.writeFileSync(dir("client/rtl/fifo.sv"), "x");
		expect(await bashResult("sed -i s/8/32/ rtl/fifo.sv", [{ tool: "edit", mode: "execute", args: { path: dir("client/rtl/fifo.sv") } }])).toBe("");
	});
});
