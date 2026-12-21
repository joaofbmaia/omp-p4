import { describe, expect, test } from "bun:test";
import { bashChanges, mentionsP4, onlyToolCommands } from "../src/bash-line";

const tools = ["p4_opened", "p4_diff", "p4_unshelve"];

describe("onlyToolCommands", () => {
	test("p4 tools, alone or chained, with cd", () => {
		expect(onlyToolCommands("p4_opened", tools)).toBe(true);
		expect(onlyToolCommands("p4_opened --all && p4_diff --files a.sv", tools)).toBe(true);
		expect(onlyToolCommands("cd rtl && p4_diff --files fifo.sv", tools)).toBe(true);
	});

	test("anything else on the line snapshots as before", () => {
		expect(onlyToolCommands("cd rtl", tools)).toBe(false);
		expect(onlyToolCommands("p4_diff --files a.sv | tee out.txt", tools)).toBe(false);
		expect(onlyToolCommands("p4_diff > out.txt", tools)).toBe(false);
		expect(onlyToolCommands("p4_opened; sed -i s/8/32/ fifo.sv", tools)).toBe(false);
		expect(onlyToolCommands("p4 unshelve -s 4711", tools)).toBe(false);
		expect(onlyToolCommands("p4_diff --files $(ls)", tools)).toBe(false);
		expect(onlyToolCommands("p4_diff --files a.sv & rm -f rtl/fifo.sv", tools)).toBe(false);
	});
});

describe("mentionsP4", () => {
	test("the p4 CLI and p4 tools", () => {
		expect(mentionsP4("p4 sync ...")).toBe(true);
		expect(mentionsP4("cd rtl && p4 print -o x.sv //depot/x.sv")).toBe(true);
		expect(mentionsP4("p4_unshelve --change 4711")).toBe(true);
	});

	test("not other words containing p4", () => {
		expect(mentionsP4("python gen.py > mp4list.txt")).toBe(false);
		expect(mentionsP4("echo hi > notes.md")).toBe(false);
	});
});

describe("bashChanges", () => {
	test("reads omp's change cards", () => {
		const details = {
			changes: [
				{ tool: "write", mode: "execute", args: { path: "/ws/rtl/new.sv", content: "x" } },
				{ tool: "edit", mode: "execute", args: { path: "/ws/rtl/fifo.sv" } },
				{ tool: "edit", mode: "execute", args: { path: "/ws/rtl/old.sv", op: "delete" } },
				{ tool: "edit", mode: "execute", args: { path: "/ws/a.sv", rename: "/ws/b.sv" } },
			],
			changesOmitted: 3,
		};
		expect(bashChanges(details)).toEqual({
			created: ["/ws/rtl/new.sv", "/ws/b.sv"],
			deleted: ["/ws/rtl/old.sv", "/ws/a.sv"],
			modified: ["/ws/rtl/fifo.sv"],
			moved: [{ from: "/ws/a.sv", to: "/ws/b.sv" }],
			omitted: 3,
		});
	});

	test("older omp records nothing", () => {
		expect(bashChanges({ exitCode: 0 })).toEqual({ created: [], deleted: [], modified: [], moved: [], omitted: 0 });
		expect(bashChanges(undefined).created).toEqual([]);
	});
});
