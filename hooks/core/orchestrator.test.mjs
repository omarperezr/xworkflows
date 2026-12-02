import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync as makeTmp, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "../../test-tmp.mjs";
import { join, posix } from "node:path";
import { decide } from "./orchestrator.mjs";
import { load } from "./config.mjs";
const madeTmp = [];
const mkdtempSync = (p) => { const d = makeTmp(p); madeTmp.push(d); return d; };
test.after(() => { for (const d of madeTmp) rmSync(d, { recursive: true, force: true }); });

const T0 = 1_000_000_000_000;
const base = load("/nonexistent", () => null);
const cfg = { ...base, owner: "Ana", paths: { ...base.paths, code: ["src/"], heavyRead: ["src/", "db/"] } };
const ev = (kind, extra = {}) => ({ event: "preTool", tool: "t", kind, session: "s", root: "/r", isSubagent: false, ...extra });
const agent = (type, extra = {}) => ev("agent", { agent: type, ...extra });
const read = (path, limit) => ev("read", { path, limit });
const sh = (command) => ev("shell", { command });
const SUMMARY = "/r/.xworkflows/summary.md";
// a ctx where the session is oriented: approved summary, orchestrate mark, every agent type defined, index fresh
function mk({ marks = ["orchestrate"], files = { [SUMMARY]: "status: approved\n" }, exist = [".claude/agents/", "graphify-out"], head = "h1", state = {}, config = cfg, home = "/h" } = {}) {
  const st = new Map(Object.entries({ index: T0 - 1000, qmd: T0 - 1000, ...state }));
  return {
    config, st, home,
    marked: (s) => marks.includes(s),
    readFile: (p) => files[p] ?? null,
    exists: (p) => exist.includes(p) || (p.startsWith(".claude/agents/") && exist.includes(".claude/agents/")),
    git: () => head,
    listDir: () => [],
    realPath: (p) => p,
    state: (k) => st.get(k) ?? null,
    save: (k, v) => st.set(k, v),
    now: () => T0,
  };
}
const denied = (d, re) => d.decision === "deny" && (!re || re.test(d.reason));
const allowed = (d) => d.decision === "allow";
const explore = agent("explore");

test("agent and workflow need the orchestrate skill mark (any of the five)", () => {
  assert.ok(denied(decide(explore, mk({ marks: [] })), /orchestrate/));
  assert.ok(denied(decide(ev("workflow"), mk({ marks: ["front"] }))));
  for (const m of ["orchestrate", "adapt", "full-review", "next-step", "dream"]) assert.ok(allowed(decide(explore, mk({ marks: [m] }))), m);
  assert.ok(allowed(decide(ev("workflow"), mk())));
});

test("rule 0: no approved summary denies agents, except under adapt", () => {
  for (const files of [{}, { [SUMMARY]: "status: draft\n" }]) {
    assert.ok(denied(decide(explore, mk({ files })), /summary\.md/));
    assert.ok(denied(decide(ev("workflow"), mk({ files })), /Ana/));
    assert.ok(allowed(decide(explore, mk({ files, marks: ["adapt"] }))));
  }
  assert.ok(allowed(decide(explore, mk({ files: { [SUMMARY]: "date: 2026-11-12\nstatus: approved\n" } }))));
});

test("agent without type or without a definition denies; built-in types pass", () => {
  assert.ok(denied(decide(agent(undefined), mk())));
  assert.ok(denied(decide(agent("general-purpose"), mk({ exist: ["graphify-out"] })), /\.claude\/agents/));
  assert.ok(allowed(decide(agent("general-purpose"), mk({ exist: [], config: { ...cfg, roles: { ...cfg.roles, builtIn: ["general-purpose"] } } }))));
});

test("web denied; read of png, jpg or pdf denied in any case", () => {
  assert.ok(denied(decide(ev("web"), mk())));
  assert.ok(allowed(decide(ev("web"), mk({ config: { ...cfg, mainSession: { ...cfg.mainSession, denyWeb: false } } }))));
  assert.ok(denied(decide(read("/r/x/a.PNG"), mk())));
  assert.ok(denied(decide(read("C:\\x\\a.pdf"), mk())));
  assert.ok(allowed(decide(read("/r/x/a.txt"), mk())));
});

test("read under heavyRead: no limit or above 40 denies, 40 passes; elsewhere passes", () => {
  assert.ok(denied(decide(read("/r/src/a.ts"), mk()), /40/));
  assert.ok(denied(decide(read("src/a.ts", 41), mk())));
  assert.ok(allowed(decide(read("src/a.ts", 40), mk())));
  assert.ok(denied(decide(read("/r/db/m.sql"), mk())));
  assert.ok(allowed(decide(read("/r/docs/a.md"), mk())));
  assert.ok(allowed(decide(read("/elsewhere/src/a.ts"), mk())));
});

test("heavyRead unset or limit from config", () => {
  const { heavyRead, ...p } = cfg.paths;
  assert.ok(allowed(decide(read("/r/src/a.ts"), mk({ config: { ...cfg, paths: p } }))));
  assert.ok(allowed(decide(sh("cat src/a.ts"), mk({ config: { ...cfg, paths: p } }))));
  assert.ok(allowed(decide(read("src/a.ts", 100), mk({ config: { ...cfg, limits: { ...cfg.limits, inlineReadLines: 100 } } }))));
});

test("shell: cat of heavyRead denies, git/wc/grep -c pass", () => {
  assert.ok(denied(decide(sh("cat src/a.ts"), mk())));
  assert.ok(denied(decide(sh("sed -n 1,5p db/x.sql"), mk())));
  assert.ok(allowed(decide(sh("git diff src/a.ts"), mk())));
  assert.ok(allowed(decide(sh("wc -l src/a.ts; grep -c x src/a.ts"), mk())));
});

test("a subagent write to a moved paths.business is denied, whatever curated lists", () => {
  const moved = { ...cfg, paths: { ...cfg.paths, business: "docs/B.md", curated: ["AGENTS.md"] } };
  const w = (path) => ev("write", { isSubagent: true, writes: [{ path, content: "x" }] });
  assert.ok(denied(decide(w("/r/docs/B.md"), mk({ config: moved })), /curated/));
  assert.ok(allowed(decide(w("/r/docs/OTHER.md"), mk({ config: moved }))));
});

test("subagent passes everything except a write under curated", () => {
  const sub = (kind, x = {}) => ev(kind, { isSubagent: true, ...x });
  for (const e of [sub("web"), sub("agent", { agent: "explore" }), sub("read", { path: "src/a.ts" })]) assert.ok(allowed(decide(e, mk({ marks: [], files: {} }))));
  assert.ok(allowed(decide(sub("write", { writes: [{ path: "/r/src/a.ts", content: "x" }] }), mk())));
  assert.ok(denied(decide(sub("write", { writes: [{ path: "/r/CLAUDE.md", content: "x" }] }), mk()), /report the change you wanted instead/));
  assert.ok(denied(decide(sub("write", { writes: [{ path: ".claude/rules/a.md", old: "a", new: "b" }] }), mk())));
  assert.ok(allowed(decide(ev("write", { writes: [{ path: "/r/CLAUDE.md", content: "x" }] }), mk())));
});

// a stand-in file system for the dream rule: files by absolute path; links by absolute path, null for one that leads nowhere (dangling, a loop)
function fsCtx({ files = {}, links = {}, config = cfg, names = {} } = {}) {
  const real = (p) => { for (const [k, v] of Object.entries(links)) if (p === k || p.startsWith(k + "/")) return v === null ? null : real(v + p.slice(k.length)); return p; };
  return {
    ...mk({ config }), ...names,
    readFile: (p) => files[p] ?? null,
    listDir: (p) => [...new Set(Object.keys(files).filter((f) => f.startsWith(p + "/")).map((f) => f.slice(p.length + 1).split("/")[0]))],
    realPath: (p) => (typeof p !== "string" || p.length > 4096 ? null : real(posix.resolve("/r", p))),
  };
}
// the shape open leaves: <common>/worktrees/<name>/gitdir names the worktree's .git file; dream-open beside it is the mark
const worktree = (common, name, gitdir, made = true) => ({ [`${common}/worktrees/${name}/gitdir`]: `${gitdir}\n`, ...(made && { [`${common}/worktrees/${name}/dream-open`]: "dream/x\n" }) });
const dreamWrite = (type, p, o = { content: "x" }, root = "/r") => ev("write", { root, isSubagent: true, agent: type, writes: [{ path: p, ...o }] });

test("the two dream agents write only in the memory folder of a worktree that open marked, found from the project's git folder", () => {
  for (const mem of ["docs/memory", "notes/kept"]) {
    const config = mem === "docs/memory" ? cfg : { ...cfg, memory: { ...cfg.memory, dir: mem } };
    const files = {
      ...worktree("/r/.git", "a", "/t/run-a/.git"),
      ...worktree("/r/.git", "b", "/t/run-b/.git", false), // not marked: not a run
      ...worktree("/r/.git", "c", "../../../../t/run-c/.git"), // a gitdir relative to its folder
      ...worktree("/r/.git", "d", "/t/run-d/.git"),
      "/r/.git/worktrees/e/dream-open": "", // marked, with no gitdir: names no worktree
    };
    const links = { "/t": "/pt", [`/pt/run-a/${mem}/out`]: "/o", [`/pt/run-a/${mem}/l.md`]: "/o/x.md", [`/pt/run-a/${mem}/gone.md`]: null, [`/pt/run-a/${mem}/loop`]: null, [`/pt/run-d/${mem}`]: "/notes" };
    const yes = [`/t/run-a/${mem}/note.md`, `/t/run-a/${mem}/new/deeper/n.md`, `/pt/run-a/${mem}/n.md`, `/t/run-c/${mem}/n.md`];
    const long = "/t/run-a/" + Array(10000).fill("x").join("/");
    const no = ["/r/src/a.mjs", `/r/${mem}/n.md`, ".git/hooks/pre-push", ".claude/settings.json", "/o/x.md", "/t/run-a/src/a.mjs", `/t/run-b/${mem}/n.md`, `/t/run-d/${mem}/n.md`,
      `/t/run-a/${mem}/out/x.md`, `/t/run-a/${mem}/l.md`, `/t/run-a/${mem}/gone.md`, `/t/run-a/${mem}/loop/n.md`, `/t/run-a/${mem}/out/../x.md`, `/t/run-a/${mem}/../../src/a.mjs`,
      `/t/run-a/${mem}`, `/t/run-a/${mem}x/n.md`, "/r/.git/worktrees/docs/memory/n.md", "", ".", "/", long];
    for (const [type, names] of [["dream-analyzer", {}], ["dream-organizer", {}], ["xwf-dream-analyzer", { agentName: (r) => `xwf-${r}` }]]) {
      const c = fsCtx({ files, links, config, names });
      for (const p of yes) assert.ok(allowed(decide(dreamWrite(type, p), c)), `${type} ${p}`);
      assert.ok(allowed(decide(dreamWrite(type, `/t/run-a/${mem}/note.md`, { old: "a", new: "b" }), c)));
      for (const p of no) assert.ok(denied(decide(dreamWrite(type, p), c), /is outside the memory folder of the run's branch/), `${type} ${p.slice(0, 80)}`);
    }
    const c = fsCtx({ files, links, config });
    for (const type of ["implement", "dream-other", undefined]) for (const p of [...yes, ...no]) assert.ok(allowed(decide(dreamWrite(type, p), c)), `${type} ${p.slice(0, 80)}`);
    assert.ok(allowed(decide(ev("write", { writes: [{ path: "/o/x.md", content: "x" }] }), c)));
  }
  for (const e of [{}, { writes: [{}] }, { writes: [{ path: 3 }] }])
    assert.ok(allowed(decide({ event: "preTool", kind: "write", root: "/r", isSubagent: true, agent: "dream-organizer", ...e }, fsCtx())), JSON.stringify(e));
});

test("a project whose root is a linked worktree finds the runs in its common git folder", () => {
  const files = { "/p/.git": "gitdir: ../m/.git/worktrees/p\n", "/m/.git/worktrees/p/commondir": "../..\n", ...worktree("/m/.git", "p", "/p/.git", false), ...worktree("/m/.git", "a", "/t/run-a/.git") };
  const c = fsCtx({ files });
  assert.ok(allowed(decide(dreamWrite("dream-analyzer", "/t/run-a/docs/memory/n.md", undefined, "/p"), c)));
  assert.ok(denied(decide(dreamWrite("dream-analyzer", "/p/docs/memory/n.md", undefined, "/p"), c), /is outside the memory folder/));
});

test("with no marked worktree the deny says no run is open and the main session must run open first", () => {
  for (const files of [{}, worktree("/r/.git", "b", "/t/run-b/.git", false), { "/r/.git": "gitdir: /m/.git/worktrees/r\n" }])
    for (const p of ["/t/run-b/docs/memory/n.md", "/r/src/a.mjs", ""])
      assert.ok(denied(decide(dreamWrite("dream-organizer", p), fsCtx({ files })), /no run is open: the main session must run `branch\.mjs open` first/), `${JSON.stringify(files)} ${p}`);
});

test("for any other agent and for the main session the dream rule reads nothing", () => {
  const boom = () => { throw new Error("read"); };
  const c = { ...fsCtx(), readFile: boom, listDir: boom, realPath: boom, agentName: boom };
  for (const type of ["implement", "dream-other", "analyzer", undefined]) assert.ok(allowed(decide(dreamWrite(type, "/t/run-a/docs/memory/n.md"), c)), String(type));
  assert.ok(denied(decide(dreamWrite("implement", "/r/CLAUDE.md"), c), /curated/));
});

test("the dream rule knows the two agents by their installed names only", () => {
  const w = (type, names) => decide(ev("write", { isSubagent: true, agent: type, writes: [{ path: "/r/reports/a.md", content: "x" }] }), { ...mk(), ...names });
  const renamed = { agentName: (r) => `xwf-${r}` };
  for (const id of ["dream-analyzer", "dream-organizer"]) {
    assert.ok(allowed(w(id, renamed)), `the project's own ${id} is any other agent`);
    assert.ok(denied(w(`xwf-${id}`, renamed), /only in the memory folder/), `ours, renamed xwf-${id}, is held`);
    assert.ok(denied(w(id, {}), /only in the memory folder/), `ours, installed as ${id}, is held`);
    assert.ok(allowed(w(`xwf-${id}`, {})), `xwf-${id} is not ours when ours is ${id}`);
  }
});

test("risk reviewer needs a plan or spec in the prompt", () => {
  assert.ok(denied(decide(agent("risk-review", { prompt: "review the diff" }), mk()), /plan or spec/));
  assert.ok(allowed(decide(agent("risk-review", { prompt: "against docs/superpowers/plans/x.md" }), mk())));
  assert.ok(allowed(decide(agent("risk-review", { prompt: "docs\\superpowers\\specs\\x.md" }), mk())));
});

test("risk reviewer runs once per batch (branch + plan/spec): same batch after a fix commit denies; new branch or plan passes", () => {
  const e = agent("risk-review", { prompt: "docs/superpowers/specs/x.md" });
  const gitFor = (branch, head) => (...a) => (a.includes("--abbrev-ref") ? branch : head);
  const c = { ...mk(), git: gitFor("tanda-1", "h1") };
  assert.ok(allowed(decide(e, c)));
  assert.equal(c.st.get("risk"), "tanda-1::docs/superpowers/specs/x.md");
  // Same branch + same spec denies even after a fix commit moves HEAD
  assert.ok(denied(decide(e, { ...c, git: gitFor("tanda-1", "h2") }), /confirm fixes with review/));
  // Different branch or different plan passes
  assert.ok(allowed(decide(e, { ...c, git: gitFor("tanda-2", "h2") })));
  assert.ok(allowed(decide(agent("risk-review", { prompt: "docs/superpowers/plans/other.md" }), { ...c, git: gitFor("tanda-2", "h2") })));
});

test("third agent denies; risk reviewer does not count; ask, user prompt or seal reset", () => {
  const impl = agent("implement");
  const c = mk();
  assert.ok(allowed(decide(ev("prompt", { event: "prompt", prompt: "go", fromUser: true }), c)));
  assert.ok(allowed(decide(impl, c)));
  assert.ok(allowed(decide(impl, c)));
  assert.ok(allowed(decide(agent("risk-review", { prompt: "docs/superpowers/plans/x.md" }), c)));
  assert.ok(denied(decide(impl, c), /Workflow/));
  assert.ok(allowed(decide(ev("ask"), c)));
  assert.ok(allowed(decide(impl, c)));
  assert.ok(allowed(decide(impl, c)));
  assert.ok(denied(decide(impl, c)));
  const seal = ev("write", { writes: [{ path: "/r/docs/superpowers/plans/p.md", old: "Status: draft", new: "review ok at abc1234" }] });
  assert.ok(allowed(decide(seal, c)));
  assert.ok(allowed(decide(impl, c)));
  assert.ok(allowed(decide(impl, c)));
});

test("a seal resets only when added, in plans or specs, with the configured roles", () => {
  const w = (path, o) => ev("write", { writes: [{ path, ...o }] });
  const run = (e, files = {}) => { const c = mk({ state: { agents: 2 }, files: { [SUMMARY]: "status: approved\n", ...files } }); decide(e, c); return c.st.get("agents"); };
  const p = "/r/docs/superpowers/specs/s.md";
  assert.equal(run(w(p, { old: "", new: "risk-review ok at abc1234" })), 0);
  assert.equal(run(w(p, { content: "- review ok at abc1234\n" })), 0);
  assert.equal(run(w(p, { content: "review-small ok at abc1234\n" })), 0);
  assert.equal(run(w(p, { content: "- review ok at abc1234\n" }), { [p]: "- review ok at abc1234\n" }), 2); // already there
  assert.equal(run(w("/r/src/a.md", { content: "review ok at abc1234" })), 2);
  assert.equal(run(w(p, { content: "reviewed ok at abc1234" })), 2);
  assert.equal(run(w(p, { content: "review ok at nothex" })), 2);
  assert.equal(run(w(p, { content: "Status: review ok at abc1234" })), 2); // mid-line is not a seal
  assert.equal(run(w(p, { content: "review ok at abc123" })), 2); // 6 characters
});

test("a prompt not from the user changes nothing", () => {
  const impl = agent("implement");
  const c = mk({ state: { agents: 2 } });
  assert.ok(allowed(decide(ev("other", { event: "prompt", prompt: "<task-notification>x", fromUser: false }), c)));
  assert.ok(denied(decide(impl, c)));
  assert.equal(c.st.get("index"), T0 - 1000);
  assert.equal(c.st.get("qmd"), T0 - 1000);
  decide(ev("other", { event: "prompt", prompt: "go", fromUser: true }), c);
  assert.ok(allowed(decide(impl, c)));
  assert.equal(c.st.get("index"), T0 - 1000);
  assert.equal(c.st.get("qmd"), T0 - 1000);
});

test("lookup agent: index folder missing, then no recent query", () => {
  assert.ok(denied(decide(explore, mk({ exist: [".claude/agents/"] })), /graphify update \./));
  assert.ok(denied(decide(explore, mk({ state: { index: T0 - 31 * 60000 } })), /graphify query/));
  assert.ok(denied(decide(explore, mk({ state: { index: null } }))));
  assert.ok(allowed(decide(explore, mk({ state: { index: T0 - 29 * 60000 } }))));
  assert.ok(allowed(decide(agent("review"), mk({ state: { index: null } }))));
});

test("lookup rule does not apply without paths.code or with it empty; command and minutes come from config", () => {
  const { code, ...p } = cfg.paths;
  const old = { index: T0 - 31 * 60000 };
  assert.ok(allowed(decide(explore, mk({ state: old, exist: [".claude/agents/"], config: { ...cfg, paths: p } }))));
  assert.ok(allowed(decide(explore, mk({ state: old, exist: [".claude/agents/"], config: { ...cfg, paths: { ...p, code: [] } } }))));
  const c2 = { ...cfg, lookup: { index: { command: "idx find", folder: "idx", minutes: 60 } } };
  assert.ok(denied(decide(explore, mk({ config: c2 })), /`idx update \.`/));
  assert.ok(allowed(decide(explore, mk({ config: c2, exist: [".claude/agents/", "idx"], state: old }))));
});

test("only a real index command stamps the time", () => {
  const q = (command) => { const c = mk({ state: { index: 0 } }); decide(sh(command), c); return c.st.get("index"); };
  for (const c of ['grep "graphify query" README.md', "echo graphify query x"]) assert.equal(q(c), 0, c);
  for (const c of ['graphify query "x"', 'cd /tmp && graphify query "x"', 'cd /p && (graphify query "x")', '(graphify query "x")', '/home/u/.local/bin/graphify query "x"'])
    assert.equal(q(c), T0, c);
});

test("a stamped query lets the lookup agent through", () => {
  const c = mk({ state: { index: null } });
  assert.ok(denied(decide(explore, c)));
  decide(sh('graphify query "sales"'), c);
  assert.ok(allowed(decide(explore, c)));
});

test("a real report does not reset; a message from the owner does", () => {
  const count = (fromUser) => { const c = mk({ state: { agents: 2 } }); decide(ev("other", { event: "prompt", fromUser }), c); return decide(agent("implement"), c).decision; };
  assert.equal(count(false), "deny");
  assert.equal(count(true), "allow");
});

test("unknown events and missing fields are allowed", () => {
  const c = mk({ marks: [], files: {} });
  for (const e of [ev("other"), { event: "sessionStart" }, { event: "postTool" }, ev("handback"), ev("write"), ev("shell"), ev("read"), { event: "preTool", isSubagent: true }])
    assert.ok(allowed(decide({ root: "/r", ...e }, c)), JSON.stringify(e));
});

test("through the real runner: denied, then allowed after the mark", () => {
  const dir = mkdtempSync(join(tmpdir(), "xwf-orch-"));
  const state = join(dir, "state");
  mkdirSync(state);
  mkdirSync(join(dir, ".xworkflows"));
  writeFileSync(join(dir, ".xworkflows", "summary.md"), "status: approved\n");
  const input = JSON.stringify({ session_id: "s1", cwd: dir, hook_event_name: "PreToolUse", tool_name: "WebSearch", tool_input: {} });
  const env = { ...process.env, XWORKFLOWS_STATE_DIR: state };
  for (const k of ["CLAUDE_PROJECT_DIR", "XWORKFLOWS_FREE", "XWORKFLOWS_RECORD"]) delete env[k];
  const go = (i) => spawnSync("node", [join(import.meta.dirname, "..", "run.mjs"), "claude", "orchestrator"], { input: i, env, encoding: "utf8" });
  assert.equal(JSON.parse(go(input).stdout).hookSpecificOutput.permissionDecision, "deny");
  const agentIn = JSON.stringify({ session_id: "s1", cwd: dir, hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: { subagent_type: "review" } });
  assert.match(JSON.parse(go(agentIn).stdout).hookSpecificOutput.permissionDecisionReason, /orchestrate/);
  const ask = JSON.stringify({ session_id: "s1", cwd: dir, hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: {} });
  assert.equal(go(ask).stdout, "");
  rmSync(dir, { recursive: true, force: true });
});

test("shell: a reader word is a command, not an argument or message text", () => {
  for (const c of ['grep -n "tail" src/a.ts', "rg -n cat src/", 'git commit -m "head of list in src/a.ts"']) assert.ok(allowed(decide(sh(c), mk())), c);
  for (const c of ["cat src/a.ts", "cd x && head -5 src/a.ts", "sed -n 1,200p src/a.ts", "/bin/cat src/a.ts"]) assert.ok(denied(decide(sh(c), mk())), c);
});

test("an installed (renamed) agent name counts as its role", () => {
  const names = { agentName: (r) => `xwf-${r}` };
  const c = (o) => ({ ...mk({ state: { index: null }, ...o }), ...names });
  assert.ok(denied(decide(agent("xwf-" + cfg.roles.lookup), c()), /index/));
  assert.ok(denied(decide(agent("xwf-" + cfg.roles.riskReviewer, { prompt: "none" }), c()), /plan or spec/));
});

test("shell: a write into a heavy folder is not a read; a here-document body is not searched", () => {
  const ok = ["cat > src/a.ts", "cat >> src/a.ts", "head -3 f > db/x.sql", "tail f >>src/a.ts", "cat <<EOF > src/a.ts\nuse src/b.ts\nEOF", "cat <<'EOF' >> /r/src/a.ts\nsrc/b.ts\nEOF", "cat <<EOF\ncat src/a.ts\nEOF", "cat docs/src/a.ts", "cat ./docs/src/a.ts"];
  for (const c of ok) assert.ok(allowed(decide(sh(c), mk())), c);
});

test("shell: a heavy folder matches at the root only, and a plain read still denies", () => {
  const no = ["cat src/a.ts", "cat ./src/a.ts", "cat /r/src/a.ts", 'cat "src/a.ts"', "head -5 src/a.ts > /tmp/o", "tail src/a.ts >> /tmp/o", "sed -n 1,5p src/a.ts", "cat <<EOF > /tmp/o\nx\nEOF\ncat src/a.ts", "cat src/a.ts 2>&1"];
  for (const c of no) assert.ok(denied(decide(sh(c), mk())), c);
});

test("shell: a long command stays fast", () => {
  const t = Date.now();
  for (const c of ["cat " + "a ".repeat(20000), "cat <<EOF\n" + "x\n".repeat(50000), "<<A ".repeat(20000), "env ".repeat(20000) + "x", "A=1 ".repeat(20000), "> ".repeat(20000)]) decide(sh(c), mk());
  assert.ok(Date.now() - t < 2000);
});

test("the index query counts behind env, -u and NAME=value words", () => {
  const q = (command) => { const c = mk({ state: { index: 0 } }); decide(sh(command), c); return c.st.get("index"); };
  for (const c of ['env graphify query "x"', 'env -u FOO graphify query "x"', 'env A=1 B=2 graphify query "x"', 'env -u A B=2 -u C graphify query "x"', 'A=1 graphify query "x"', 'cd p && A=1 B= graphify query "x"', 'FOO=1 /home/u/bin/graphify query "x"', '/usr/bin/env A=1 graphify query "x"'])
    assert.equal(q(c), T0, c);
  for (const c of ['echo A=1 graphify query x', 'env A=1 echo graphify query x', 'FOO=graphify query x', 'env -u graphify query x'])
    assert.equal(q(c), 0, c);
});

test("risk reviewer on detached HEAD keys on doc + commit ids cut to 7; on a named branch keys on branch + doc", () => {
  const p = (ids) => agent("risk-review", { prompt: `docs/superpowers/specs/x.md ${ids}` });
  const detached = (h) => ({ ...mk(), git: (...a) => (a.includes("--abbrev-ref") ? "HEAD" : h) });
  const c = detached("h000000");
  assert.ok(allowed(decide(p("abc1234 and def5678"), c)));
  assert.equal(c.st.get("risk"), "docs/superpowers/specs/x.md::abc1234,def5678,h000000");
  assert.ok(denied(decide(p("def5678 abc1234 abc1234"), c), /confirm fixes with review/));
  assert.ok(denied(decide(p("abc1234abcdef0123456789abcdef0123456789 def5678"), c)));
  assert.ok(allowed(decide(p("abc123"), c)));
  assert.ok(denied(decide(p("abc123"), c)));
  assert.ok(allowed(decide(p("abc123"), { ...c, git: (...a) => (a.includes("--abbrev-ref") ? "HEAD" : "h2") })));
});

test("on a named branch, a fix commit moving HEAD still denies a second risk-review on the same plan", () => {
  const p = (t) => agent("risk-review", { prompt: `docs/superpowers/plans/x.md ${t}` });
  const gitFor = (branch, head) => (...a) => (a.includes("--abbrev-ref") ? branch : head);
  const c = { ...mk(), git: gitFor("batch-1", "1d81d4e0000000000000000000000000000000aa") };
  assert.ok(allowed(decide(p("main...1d81d4e (reviewed sha 1d81d4e)"), c)));
  assert.ok(denied(decide(p("main...1d81d4e (reviewed sha 1d81d4e)"), c), /confirm fixes with review/));
  const moved = { ...c, git: gitFor("batch-1", "9999999ffffffffffffffffffffffffffffffffff") };
  assert.ok(denied(decide(p("findings; reviewed sha 1d81d4e, git diff 1d81d4e..HEAD"), moved), /confirm fixes with review/));
  // Next batch branch with the same plan is allowed
  const nextBatch = { ...c, git: gitFor("batch-2", "9999999ffffffffffffffffffffffffffffffffff") };
  assert.ok(allowed(decide(p("main...9999999"), nextBatch)));
  // Worktree workflow (root stays on main): same root HEAD denies a second risk-review even with a different prompt SHA, while merging Batch 1 into main unlocks Batch 2
  const wt = { ...mk(), git: gitFor("main", "m111111") };
  assert.ok(allowed(decide(p("main...aaa1111"), wt)));
  assert.ok(denied(decide(p("main...bbb2222"), wt), /confirm fixes with review/));
  assert.ok(allowed(decide(p("main...ccc3333"), { ...wt, git: gitFor("main", "m222222") })));
});

test("shell: a redirect target stops at a separator", () => {
  assert.ok(denied(decide(sh("ls x 2>/dev/null; cat src/a.ts"), mk())));
  assert.ok(denied(decide(sh("echo hi > /tmp/o; cat src/a.ts"), mk())));
  assert.ok(denied(decide(sh("git status 2>&1; cat src/a.ts"), mk())));
  assert.ok(allowed(decide(sh("cat README.md 2>/dev/null; ls src/"), mk())));
  assert.ok(allowed(decide(sh("head -3 f 2>/dev/null; git add src/x"), mk())));
});

test("shell: a line break is a command boundary, and here-document bodies are not searched for the index query", () => {
  assert.ok(allowed(decide(sh("cat > /tmp/n.md <<'EOF'\nx\nEOF\ngit add src/x.mjs"), mk())));
  assert.ok(allowed(decide(sh("git commit -m \"$(cat <<'EOF'\nmsg\nEOF\n)\"\ngit status -- src/"), mk())));
  assert.ok(denied(decide(sh("ls\ncat src/a.ts"), mk())));
  for (const c of ["cat \\\n  src/a.ts", "cat \\\n src/a.ts \\\n src/b.ts", "head -50 \\\n src/a.ts", "sed -n '1,80p' \\\n src/a.ts"]) assert.ok(denied(decide(sh(c), mk())), c);
  assert.ok(allowed(decide(sh("git add \\\n src/a.ts"), mk())));
  const q = (command) => { const c = mk({ state: { index: 0 } }); decide(sh(command), c); return c.st.get("index"); };
  assert.equal(q('cd /p\ngraphify query "x"'), T0);
  assert.equal(q("cat <<EOF\ngraphify query x\nEOF"), 0);
});

test("shell: a here-string and a shift are not here-documents; a delimiter with a dot or a dash is read whole", () => {
  for (const c of ['head -1 <<< "abc"\ncat src/a.ts', "head -c $((1<<10)) f\ncat src/a.ts", "cat <<'END-X' > /tmp/o\nbody\nEND-X\ncat src/a.ts", "cat <<E.OF > /tmp/o\nbody\nE.OF\ncat src/a.ts", "head -c $((1 << 10)) f\ncat src/a.ts", "python3 -c 'print(1 << 10)'\ncat src/a.ts"])
    assert.ok(denied(decide(sh(c), mk())), c);
  assert.ok(allowed(decide(sh("cat <<'END-X'\ncat src/b.ts\nEND-X"), mk())));
  assert.ok(allowed(decide(sh('python3<<EOF\nhead = open("src/a.ts")\nEOF'), mk())));
});

test("shell: the root under its usual spellings", () => {
  const at = (command, c = mk()) => decide({ ...sh(command), root: "/h/proj" }, c);
  for (const c of ["cat ~/proj/src/x", "cat $HOME/proj/src/x", "cat ${HOME}/proj/src/x", "cat $PWD/src/x", 'cat "$CLAUDE_PROJECT_DIR/src/x"', 'cat "$CLAUDE_PROJECT_DIR"/src/x', 'cat "${CLAUDE_PROJECT_DIR}"/src/x', 'cat "$PWD"/src/x', 'cat "$HOME"/proj/src/x', "cat /h/proj//src/x", "cat /h/proj/./src/x", "cat /h//proj/src/x"])
    assert.ok(denied(at(c)), c);
  assert.ok(denied(decide({ ...sh("cat /h/proj/src/x"), root: "/h/proj/" }, mk())));
  assert.ok(allowed(at("cat ~/other/src/x")));
  assert.ok(allowed(at('cat "$HOME"/other/src/x')));
  assert.ok(allowed(at('cat a > "$PWD"/src/x')));
  assert.ok(allowed(at("cat ~/proj/docs/src/x")));
});

test("shell: a reader behind a shell keyword or a NAME=value word, and the root as $(pwd), a rev-parse or ../", () => {
  const at = (command) => decide({ ...sh(command), root: "/h/proj" }, mk());
  for (const c of ["for f in a; do cat src/x; done", "if x; then cat src/x; fi", "if x; then :; else head src/x; fi", "time cat src/x", "! cat src/x", "{ cat src/x; }", "LC_ALL=C cat src/x", "A=1 B=2 tail src/x", "cat $(pwd)/src/x", 'cat "$(pwd)"/src/x', "cat $(git rev-parse --show-toplevel)/src/x", "cat /h/proj/docs/../src/x", "cat src/../src/x", "cat ../proj/src/x"])
    assert.ok(denied(at(c)), c);
  for (const c of ["do_it cat src/x", "echo then cat src/x", "for f in a; do cat docs/x; done", "cat $(pwd)/docs/x", "cat /h/proj/src/../docs/x", "cat ../other/src/x", "X=src/x echo done"])
    assert.ok(allowed(at(c)), c);
});

test("shell: the home folder comes from ctx.home, with its backslashes turned", () => {
  const at = (home, command) => decide({ ...sh(command), root: "C:/Work/u/proj" }, mk({ home }));
  assert.ok(denied(at("C:\\Work\\u", "cat ~/proj/src/x")));
  assert.ok(denied(at("C:/Work/u", "cat $HOME/proj/src/x")));
  assert.ok(allowed(at("/other", "cat ~/proj/src/x")));
});

test("shell: no pattern grows with the square of a long command", () => {
  // growth, not a wall-clock limit: four times the repeats must not cost more than about eight times the time
  const shapes = [(n) => "echo " + "7".repeat(n), (n) => ";A=x".repeat(n), (n) => "(".repeat(n), (n) => ";".repeat(n), (n) => "a;".repeat(n), (n) => "cat " + "a/".repeat(n), (n) => "A=x ".repeat(n), (n) => "\n".repeat(n), (n) => " \n".repeat(n), (n) => "\r\n".repeat(n), (n) => "A=x\n".repeat(n), (n) => "-u a\n".repeat(n), (n) => "env\n".repeat(n), (n) => "(cat ".repeat(n), (n) => "$(cat x)".repeat(n)];
  const cost = (c) => Math.min(...[0, 1].map(() => { const t = performance.now(); decide(sh(c), mk()); return performance.now() - t; }));
  for (const shape of shapes) {
    const small = cost(shape(5000)), big = cost(shape(20000));
    assert.ok(big <= 8 * Math.max(small, 25), `${shape(3).slice(0, 12)} took ${small} ms, then ${big} ms for four times the repeats`);
  }
});

test("shell: a line past 4000 characters is judged by its first 4000 characters", () => {
  const files = Array.from({ length: 200 }, (_, i) => `src/module-number-${i}/file.ts`);
  assert.ok(files.join(" ").length > 4000);
  assert.ok(denied(decide(sh("cat " + files.join(" ")), mk())));
  assert.ok(denied(decide(sh("cat \\\n" + files.join(" \\\n")), mk())));
  assert.ok(allowed(decide(sh('git commit -m "' + "x".repeat(4500) + '"'), mk())));
});

test("shell: a read that starts after character 4000 of one line is still allowed (known limit)", () => {
  assert.ok(allowed(decide(sh('git commit -m "' + "x".repeat(4500) + '" && cat src/big.ts'), mk())));
});

test("shell: a continued line that ends in CR LF is joined, a redirect `>&` is not a reader's argument, a root with backslashes is the root", () => {
  assert.ok(denied(decide(sh("cat \\\r\nsrc/a.ts"), mk())));
  assert.ok(denied(decide(sh("cat >&2 src/a.ts"), mk())));
  assert.ok(allowed(decide(sh("cat a >&src/a.ts"), mk())));
  const at = (command) => decide({ ...sh(command), root: "C:\\Work\\proj" }, mk());
  assert.ok(denied(at("cat $PWD/src/x")));
  assert.ok(denied(at("cat C:\\Work\\proj\\src\\x")));
  assert.ok(allowed(at("cat C:\\Work\\other\\src\\x")));
});

test("the lite risk reviewer is a risk reviewer: it needs a plan, and a second run on the same commit is denied", () => {
  const e = agent("risk-review-lite", { prompt: "docs/superpowers/specs/x.md" });
  assert.ok(denied(decide(agent("risk-review-lite", { prompt: "review" }), mk()), /plan or spec/));
  const c = mk();
  assert.ok(allowed(decide(e, c)));
  assert.ok(denied(decide(e, c), /already reviewed/));
});

test("code grep/find in main session is opt-in (gateShell/perMessage); pipes and subagents pass", () => {
  // default config leaves shell grep allowed and preserves the 30-min index window across user prompts
  const def = mk({ state: { index: T0 - 1000 } });
  assert.ok(allowed(decide(sh("grep -n foo src/a.ts"), def)));
  decide(ev("other", { event: "prompt", fromUser: true }), def);
  assert.equal(def.st.get("index"), T0 - 1000);

  const optCfg = { ...cfg, lookup: { ...cfg.lookup, index: { ...cfg.lookup.index, gateShell: true, perMessage: true } } };
  const c = mk({ state: { index: 0 }, config: optCfg });
  for (const cmd of ["grep -n foo src/a.ts", "rg bar src/", "git grep baz src/", "find src/ -name '*.ts'"])
    assert.ok(denied(decide(sh(cmd), c), /graphify query/), cmd);
  assert.ok(allowed(decide(sh("git log --oneline | grep src/"), c)));
  assert.ok(allowed(decide(sh("grep -n foo README.md"), c)));
  assert.ok(allowed(decide(ev("shell", { command: "grep -n foo src/a.ts", isSubagent: true }), c)));
  // stamp via graphify query unlocks for this message
  assert.ok(allowed(decide(sh('graphify query "foo"'), c)));
  assert.ok(allowed(decide(sh("grep -n foo src/a.ts"), c)));
  // new user message clears the pass when perMessage is enabled
  decide(ev("other", { event: "prompt", fromUser: true }), c);
  assert.ok(denied(decide(sh("grep -n foo src/a.ts"), c), /graphify query/));
});

test("qmd-first in main session is opt-in, never blocks MEMORY.md, and suggests valid qmd query syntax", () => {
  // default config (lookup.memory.command = null) never blocks pending grep or memory reads
  const def = mk({ state: { qmd: 0 }, home: "/h" });
  assert.ok(allowed(decide(sh("grep -nw 'P-12' docs/PENDING.md"), def)));
  assert.ok(allowed(decide(read("/r/docs/memory/note.md"), def)));

  const memCfg = { ...cfg, lookup: { ...cfg.lookup, memory: { command: "bash scripts/mem.sh search", paths: ["docs/db/"] } } };
  const c = mk({ state: { qmd: 0 }, config: memCfg, home: "/h" });
  // MEMORY.md fallback stays readable even before qmd runs
  assert.ok(allowed(decide(read("/r/docs/memory/MEMORY.md"), c)));
  assert.ok(allowed(decide(sh("cat docs/memory/MEMORY.md"), c)));
  // reads of other memory notes and session transcripts denied until qmd runs
  assert.ok(denied(decide(read("/r/docs/memory/note.md"), c), /scripts\/mem\.sh search/));
  assert.ok(denied(decide(read("/h/.claude/projects/p/s.jsonl"), c), /scripts\/mem\.sh search/));
  assert.ok(denied(decide(read("/h/.gemini/antigravity-cli/brain/id/.system_generated/logs/transcript_full.jsonl"), c), /scripts\/mem\.sh search/));
  assert.ok(denied(decide(sh("cat docs/memory/note.md"), c), /scripts\/mem\.sh search/));
  // bare "qmd" config suggests valid `qmd query`
  const bareQmd = mk({ state: { qmd: 0 }, config: { ...cfg, lookup: { ...cfg.lookup, memory: { command: "qmd", paths: [] } } }, home: "/h" });
  assert.ok(denied(decide(read("/r/docs/memory/note.md"), bareQmd), /qmd query/));
  // scratch/steps inside brain and direct plan/spec/pending reads stay allowed
  assert.ok(allowed(decide(read("/h/.gemini/antigravity-cli/brain/id/scratch/x.mjs"), c)));
  assert.ok(allowed(decide(read("/r/docs/superpowers/plans/p.md"), c)));
  assert.ok(allowed(decide(read("/r/docs/superpowers/specs/s.md"), c)));
  assert.ok(allowed(decide(read("/r/docs/PENDING.md"), c)));
  assert.ok(allowed(decide(read("/r/docs/db/schema.md"), c)));
  // searching any qmd-indexed path denied until qmd runs
  for (const cmd of ["grep -rn x docs/memory/", "rg x docs/superpowers/plans/", "git grep x docs/PENDING.md", "find docs/db/ -name '*.md'", "grep x ~/.claude/projects/p/a.jsonl"])
    assert.ok(denied(decide(sh(cmd), c), /scripts\/mem\.sh search/), cmd);
  // subagents unaffected
  assert.ok(allowed(decide(ev("read", { path: "/r/docs/memory/note.md", isSubagent: true }), c)));
  assert.ok(allowed(decide(ev("shell", { command: "grep -rn x docs/memory/", isSubagent: true }), c)));
  // running configured command or qmd unlocks for this message
  assert.ok(allowed(decide(sh('bash scripts/mem.sh search "topic"'), c)));
  assert.ok(allowed(decide(read("/r/docs/memory/note.md"), c)));
  assert.ok(allowed(decide(sh("grep -rn x docs/superpowers/plans/"), c)));
  // new user message clears pass; bare qmd also unlocks
  decide(ev("other", { event: "prompt", fromUser: true }), c);
  assert.ok(denied(decide(read("/r/docs/memory/note.md"), c)));
  assert.ok(allowed(decide(sh('qmd --index idx query "topic"'), c)));
  assert.ok(allowed(decide(read("/r/docs/memory/note.md"), c)));
});

test("Antigravity reviewers are denied through invoke_subagent and gated through run-agent.mjs", () => {
  const c = {
    ...mk({ files: { "/r/.xworkflows/summary.md": "status: approved\n", "/r/my repo/.xworkflows/summary.md": "status: approved\n", "/r/prompt-ok.txt": "Review docs/superpowers/plans/p.md commit abc1234", "/r/my prompt.md": "Review docs/superpowers/plans/p.md commit def5678", "/r/prompt-noplan.txt": "Review commit abc1234" } }),
    exists: (p) => p.startsWith(".agents/agents/") || p === "graphify-out",
  };
  const agAgent = (type, extra = {}) => ({ ...agent(type, extra), toolDir: ".agents" });
  for (const role of ["review", "risk-review", "risk-review-lite"]) {
    assert.ok(denied(decide(agAgent(role, { prompt: "docs/superpowers/plans/p.md" }), c), /run-agent\.mjs/), role);
  }
  // non-reviewer agents still work through invoke_subagent
  assert.ok(allowed(decide(agAgent("implement"), c)));
  // run-agent.mjs passes review, enforces plan & duplicate-commit on risk-review (including quoted paths & spaces)
  const agSh = (command) => ({ ...sh(command), toolDir: ".agents" });
  assert.ok(allowed(decide(agSh("node .xworkflows/hooks/run-agent.mjs review prompt-ok.txt"), c)));
  assert.ok(denied(decide(agSh('node ".xworkflows/hooks/run-agent.mjs" risk-review prompt-noplan.txt'), c), /plan or spec/));
  assert.ok(denied(decide({ ...agSh('node "$PWD/.xworkflows/hooks/run-agent.mjs" risk-review prompt-noplan.txt'), root: "/r/my repo" }, c), /plan or spec/));
  assert.ok(allowed(decide(agSh('node .xworkflows/hooks/run-agent.mjs risk-review "my prompt.md"'), c)));
  assert.ok(denied(decide(agSh('node .xworkflows/hooks/run-agent.mjs risk-review "my prompt.md"'), c), /already reviewed/));
  // direct `agy -p` / `--print` from the main session in Antigravity is denied; `agy models` / `--help` stay allowed
  assert.ok(denied(decide(agSh('agy -p "review" --model gemini-4-neon-xhigh'), c), /run-agent\.mjs/));
  assert.ok(denied(decide(agSh('cd repo && XWORKFLOWS_AGENT=risk-review agy --print "x"'), c), /run-agent\.mjs/));
  // a denied later segment must not persist risk state and block a clean solo retry (P-260)
  const c2 = { ...mk({ files: { "/r/.xworkflows/summary.md": "status: approved\n", "/r/prompt-ok.txt": "Review docs/superpowers/plans/p.md commit abc1234" } }), exists: c.exists };
  const solo = "node .xworkflows/hooks/run-agent.mjs risk-review prompt-ok.txt";
  assert.ok(denied(decide(agSh(solo + " && agy -p 'x'"), c2), /run-agent\.mjs/));
  assert.ok(allowed(decide(agSh(solo), c2)));
  // the same risk-review twice in one command is denied as a whole and writes no state, so a solo retry still passes
  const c3 = { ...mk({ files: { "/r/.xworkflows/summary.md": "status: approved\n", "/r/prompt-ok.txt": "Review docs/superpowers/plans/p.md commit abc1234" } }), exists: c.exists };
  assert.ok(denied(decide(agSh(solo + " && " + solo), c3), /already reviewed/));
  assert.equal(c3.st.has("risk"), false);
  assert.equal(c3.st.has("agents"), false);
  assert.ok(allowed(decide(agSh(solo), c3)));
  // a lookup earlier in a denied command does not stay fresh
  const stale = { index: T0 - 99_000_000, qmd: T0 - 99_000_000 };
  const c4 = { ...mk({ state: stale }), exists: c.exists };
  assert.ok(denied(decide(agSh('graphify query \"x\" && agy -p \"bypass\"'), c4), /run-agent\.mjs/));
  assert.equal(c4.st.get("index"), stale.index);
  const c5 = mk({ state: stale, config: { ...cfg, lookup: { ...cfg.lookup, memory: { command: "bash scripts/mem.sh search", paths: ["docs/db/"] } } } });
  assert.ok(denied(decide(sh('bash scripts/mem.sh search \"x\" && cat src/big.ts'), c5), /delegate/));
  assert.equal(c5.st.get("qmd"), stale.qmd);
  assert.ok(allowed(decide(agSh("agy models"), c)));
  assert.ok(allowed(decide(agSh("agy --help"), c)));
  // reviewer subagents cannot write files; a project's own review agent when ours is renamed xwf-review stays allowed
  for (const role of ["review", "risk-review", "risk-review-lite"]) {
    assert.ok(denied(decide(ev("write", { isSubagent: true, agent: role, writes: [{ path: "src/a.ts" }] }), c), /never edits/), role);
  }
  const renamed = { ...c, agentName: (id) => `xwf-${id}` };
  assert.ok(allowed(decide(ev("write", { isSubagent: true, agent: "review", writes: [{ path: "src/a.ts" }] }), renamed)));
  assert.ok(denied(decide(ev("write", { isSubagent: true, agent: "xwf-review", writes: [{ path: "src/a.ts" }] }), renamed), /never edits/));

  // antigravity.roles: configured non-reviewer roles are denied through invoke_subagent, allowed through run-agent.mjs, and allowed to edit code (outside curated)
  const cRoles = {
    ...mk({ files: { "/r/.xworkflows/summary.md": "status: approved\n", "/r/prompt-ok.txt": "implement T1" } }),
    exists: (p) => p.startsWith(".agents/agents/") || p === "graphify-out",
    config: { ...c.config, antigravity: { roles: { "implement-front": ["claude-opus-5-5-medium", "gemini-4-hydrogen-tiered-high"], mechanical: "gpt-oss-120b-medium" } } },
  };
  assert.ok(denied(decide(agAgent("implement-front"), cRoles), /run-agent\.mjs.*antigravity\.roles/));
  assert.ok(denied(decide(agAgent("mechanical"), cRoles), /run-agent\.mjs.*antigravity\.roles/));
  assert.ok(allowed(decide(agAgent("implement-sql"), cRoles)));
  assert.ok(allowed(decide(agSh("node .xworkflows/hooks/run-agent.mjs implement-front prompt-ok.txt"), cRoles)));
  assert.ok(allowed(decide(ev("write", { isSubagent: true, agent: "implement-front", writes: [{ path: "src/a.ts" }] }), cRoles)));
  assert.ok(denied(decide(ev("write", { isSubagent: true, agent: "implement-front", writes: [{ path: "AGENTS.md" }] }), cRoles), /curated/));

  // read-only roles (review-small, explore, zone-review, mechanism, mechanism-cheap, pending-triage) are write-denied even when run via run-agent.mjs
  for (const ro of ["review-small", "explore", "zone-review", "mechanism", "mechanism-cheap", "pending-triage"]) {
    assert.ok(denied(decide(ev("write", { isSubagent: true, agent: ro, writes: [{ path: "src/a.ts" }] }), cRoles), /never edits/), ro);
  }

  // compound commands check every run-agent.mjs invocation AND still enforce direct agy -p denial
  assert.ok(denied(decide(agSh("node .xworkflows/hooks/run-agent.mjs implement-front prompt-ok.txt && node .xworkflows/hooks/run-agent.mjs risk-review prompt-noplan.txt"), cRoles), /plan or spec/));
  assert.ok(denied(decide(agSh("node .xworkflows/hooks/run-agent.mjs implement-front prompt-ok.txt && agy -p 'bypass'"), cRoles), /run-agent\.mjs/));

  // sequential run-agent.mjs calls never deadlock on agentsBeforeWorkflow (cannot use run_workflow for fixed models)
  const cSeq = {
    ...mk({ files: { "/r/.xworkflows/summary.md": "status: approved\n", "/r/prompt-ok.txt": "implement T1" } }),
    exists: (p) => p.startsWith(".agents/agents/") || p === "graphify-out",
    config: { ...c.config, limits: { ...c.config.limits, agentsBeforeWorkflow: 2 }, antigravity: { roles: { implement: "claude-sonnet-5-5-medium", "implement-front": "claude-opus-5-5-medium" } } },
  };
  assert.ok(allowed(decide(agSh("node .xworkflows/hooks/run-agent.mjs implement prompt-ok.txt"), cSeq)));
  assert.ok(allowed(decide(agSh("node .xworkflows/hooks/run-agent.mjs implement-front prompt-ok.txt"), cSeq)));
  assert.ok(allowed(decide(agSh("node .xworkflows/hooks/run-agent.mjs review prompt-ok.txt"), cSeq)));
});
