import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "./handoff-load.mjs";

const SHA = "a".repeat(40);
const ctx = (text, { sha = SHA, head = sha, cap = 1500, branch = "main" } = {}) => ({
  config: { mainBranch: branch, tokens: { handoffBytes: cap } },
  readFile: (p) => (p.endsWith(".xworkflows/handoff.md") ? text : null),
  git: (...a) => (a.join(" ") === "rev-parse " + branch ? sha : a.join(" ") === "rev-parse HEAD" ? head : null),
});
const ev = (event, source) => ({ event, source, root: "/r" });
const file = `main: ${SHA}\ndone: batch x\nnext: T2 in docs/p.md\n`;

test("a fresh hand-off loads at startup and clear, not at resume or compact", () => {
  for (const s of ["startup", "clear"]) assert.deepEqual(decide(ev("sessionStart", s), ctx(file)), { decision: "allow", context: file, notice: `Hand-off loaded: main ${SHA.slice(0, 7)}.` });
  for (const s of ["resume", "compact"]) assert.deepEqual(decide(ev("sessionStart", s), ctx(file)), { decision: "allow" });
});

test("PreCompact gives the same text", () => {
  assert.equal(decide(ev("preCompact"), ctx(file)).context, file);
});

test("a stale, foreign or missing hand-off adds nothing", () => {
  assert.deepEqual(decide(ev("sessionStart", "startup"), ctx(file, { sha: "b".repeat(40) })), { decision: "allow" });
  assert.deepEqual(decide(ev("sessionStart", "startup"), ctx("done\n" + file)), { decision: "allow" });
  assert.deepEqual(decide(ev("sessionStart", "startup"), ctx(null)), { decision: "allow" });
  assert.deepEqual(decide(ev("sessionStart", "startup"), ctx(file, { sha: null })), { decision: "allow" });
});

test("a hand-off loads only while HEAD is also its sha, at session start and on PreCompact", () => {
  const other = { head: "c".repeat(40) };
  assert.deepEqual(decide(ev("sessionStart", "startup"), ctx(file, other)), { decision: "allow" });
  assert.deepEqual(decide(ev("preCompact"), ctx(file, other)), { decision: "allow" });
  assert.deepEqual(decide(ev("preCompact"), ctx(file, { head: null })), { decision: "allow" });
});

test("a stale hand-off is silent at any size, even over the cap", () => {
  assert.deepEqual(decide(ev("sessionStart", "startup"), ctx(file, { cap: 10, sha: "b".repeat(40) })), { decision: "allow" });
  assert.deepEqual(decide(ev("preCompact"), ctx(file, { cap: 10, head: "c".repeat(40) })), { decision: "allow" });
});

test("a cap that is not a whole number above zero is the default", () => {
  for (const cap of [0, -1, 1.5, "10", null, NaN]) assert.equal(decide(ev("sessionStart", "startup"), ctx(file, { cap })).context, file, String(cap));
  assert.match(decide(ev("sessionStart", "startup"), ctx(file + "x".repeat(1500), { cap: 0 })).context, /not loaded[^\n]*1500/);
});

test("a hand-off over the cap says so in one line", () => {
  const d = decide(ev("sessionStart", "startup"), ctx(file, { cap: 10 }));
  assert.match(d.context, /^[^\n]*not loaded[^\n]*10[^\n]*$/);
  assert.deepEqual(d, { decision: "allow", context: d.context, notice: d.context }); // the owner sees the same line, never "loaded"
});

test("the cap counts bytes, and the sha is read from the configured main branch", () => {
  assert.equal(decide(ev("sessionStart", "startup"), ctx(file, { cap: Buffer.byteLength(file) })).context, file);
  assert.equal(decide(ev("sessionStart", "startup"), ctx(file, { branch: "trunk" })).context, file);
});

test("other events and broken input let the call through", () => {
  assert.deepEqual(decide(ev("preTool"), ctx(file)), { decision: "allow" });
  const boom = { config: {}, readFile: () => { throw new Error("x"); }, git: () => { throw new Error("y"); } };
  assert.deepEqual(decide(ev("sessionStart", "startup"), boom), { decision: "allow" });
  assert.deepEqual(decide(ev("sessionStart", "startup"), { config: {}, readFile: () => file, git: () => { throw new Error("y"); } }), { decision: "allow" });
});

const mergeCtx = (text, { sha = SHA, head = sha, parent2 = "p".repeat(40), branch = "main", merged = "" } = {}) => {
  const st = new Map(merged ? [["handoffMerge", merged]] : []);
  return {
    st,
    config: { mainBranch: branch, tokens: { handoffBytes: 1500 } },
    readFile: (p) => (p.endsWith(".xworkflows/handoff.md") ? text : null),
    state: (k) => st.get(k) ?? null,
    save: (k, v) => st.set(k, String(v)),
    git: (...a) => {
      const s = a.join(" ");
      if (s === `rev-parse ${branch}`) return sha;
      if (s === "rev-parse HEAD") return head;
      if (s === "rev-parse -q --verify HEAD^2") return parent2;
      return null;
    },
  };
};

test("PostToolUse after git merge --no-ff into main records merge and reminds to run handoff", () => {
  const c = mergeCtx("main: " + "0".repeat(40) + "\n");
  const d = decide({ event: "postTool", root: "/r", input: { command: "git merge --no-ff tanda-1" } }, c);
  assert.equal(d.decision, "allow");
  assert.match(d.context, /handoff/);
  assert.match(d.context, /Next: \/clear/);
  assert.equal(c.st.get("handoffMerge"), SHA);
  // Antigravity CommandLine shape also matches
  const c2 = mergeCtx(null);
  const d2 = decide({ event: "postTool", root: "/r", input: { CommandLine: "cd /r && git -C /r merge --no-ff feat-2" } }, c2);
  assert.match(d2.context, /handoff/);
  assert.equal(c2.st.get("handoffMerge"), SHA);
});

test("PostToolUse ignores non-merge, failed merge, subagents, non-main HEAD, and already-fresh handoff", () => {
  for (const cmd of ["git commit -m 'merge --no-ff'", "git merge feat-1", "git status"]) {
    const c = mergeCtx(null);
    assert.deepEqual(decide({ event: "postTool", root: "/r", input: { command: cmd } }, c), { decision: "allow" }, cmd);
    assert.equal(c.st.get("handoffMerge"), undefined);
  }
  const cErr = mergeCtx(null);
  assert.deepEqual(decide({ event: "postTool", root: "/r", error: "exit status 1", input: { CommandLine: "git merge --no-ff x" } }, cErr), { decision: "allow" });
  const cSub = mergeCtx(null);
  assert.deepEqual(decide({ event: "postTool", root: "/r", isSubagent: true, input: { command: "git merge --no-ff x" } }, cSub), { decision: "allow" });
  const cOff = mergeCtx(null, { head: "b".repeat(40) });
  assert.deepEqual(decide({ event: "postTool", root: "/r", input: { command: "git merge --no-ff x" } }, cOff), { decision: "allow" });
  const cNoP2 = mergeCtx(null, { parent2: null });
  assert.deepEqual(decide({ event: "postTool", root: "/r", input: { command: "git merge --no-ff x" } }, cNoP2), { decision: "allow" });
  const cFresh = mergeCtx(file, { merged: SHA });
  assert.deepEqual(decide({ event: "postTool", root: "/r", input: { command: "git merge --no-ff x" } }, cFresh), { decision: "allow" });
  assert.equal(cFresh.st.get("handoffMerge"), "");
});

test("Stop blocks once when a merge happened without updating handoff.md, clears on continuation/stale-sha/single-block, and PostToolUse ignores quoted grep or other -C repos", () => {
  const stale = mergeCtx("main: " + "0".repeat(40) + "\n", { merged: SHA });
  const b = decide({ event: "stop", root: "/r", terminationReason: "NO_TOOL_CALL" }, stale);
  assert.equal(b.decision, "block");
  assert.match(b.reason, /handoff/);
  // after blocking once, handoffMerge is cleared so skipping handoff does not block forever
  assert.equal(stale.st.get("handoffMerge"), "");
  assert.deepEqual(decide({ event: "stop", root: "/r", terminationReason: "NO_TOOL_CALL" }, stale), { decision: "allow" });

  // continuationActive clears handoffMerge once handoff.md is fresh so a later normal commit does not false-block
  const cont = mergeCtx(file, { merged: SHA });
  assert.deepEqual(decide({ event: "stop", root: "/r", continuationActive: true }, cont), { decision: "allow" });
  assert.equal(cont.st.get("handoffMerge"), "");

  // stale handoffMerge from an older sha clears without blocking a newer normal commit on main
  const newer = mergeCtx("main: " + "0".repeat(40) + "\n", { sha: "c".repeat(40), merged: SHA });
  assert.deepEqual(decide({ event: "stop", root: "/r", terminationReason: "NO_TOOL_CALL" }, newer), { decision: "allow" });
  assert.equal(newer.st.get("handoffMerge"), "");

  // grep mentioning git merge --no-ff or merging in another -C repo never arms handoffMerge
  const cGrep = mergeCtx(null);
  assert.deepEqual(decide({ event: "postTool", root: "/r", input: { command: "git grep 'use git merge --no-ff here'" } }, cGrep), { decision: "allow" });
  assert.equal(cGrep.st.get("handoffMerge"), undefined);
  const cOther = mergeCtx(null);
  assert.deepEqual(decide({ event: "postTool", root: "/r", input: { command: "git -C /other-repo merge --no-ff feat-1" } }, cOther), { decision: "allow" });
  assert.equal(cOther.st.get("handoffMerge"), undefined);
  assert.match(b.reason, /Next: \/clear/);
  // Loop & abort guards let stop through
  for (const over of [
    { continuationActive: true },
    { stopHookActive: true },
    { terminationReason: "USER_CANCELED" },
    { isSubagent: true },
  ]) assert.deepEqual(decide({ event: "stop", root: "/r", ...over }, mergeCtx("main: " + "0".repeat(40) + "\n", { merged: SHA })), { decision: "allow" });
  // No merge recorded -> allow
  assert.deepEqual(decide({ event: "stop", root: "/r" }, mergeCtx(null)), { decision: "allow" });
  // Updated handoff -> allow and clear state
  const fresh = mergeCtx(file, { merged: SHA });
  assert.deepEqual(decide({ event: "stop", root: "/r" }, fresh), { decision: "allow" });
  assert.equal(fresh.st.get("handoffMerge"), "");
});
