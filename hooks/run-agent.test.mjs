import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "../test-tmp.mjs";
import { DEFAULTS } from "./core/config.mjs";
import { plan, tierOf, judge, main } from "./run-agent.mjs";

const made = [];
test.after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const TIERS = { antigravity: { cheap: "flash", medium: "pro", top: "gemini-4-neon-high", strongest: "gemini-4-neon-xhigh" } };

test("run-agent: reviewer and risk-review-lite on top, risk-review on strongest, renamed roles resolve, others refused", () => {
  assert.equal(tierOf("review", DEFAULTS.roles), "top");
  assert.equal(tierOf("risk-review", DEFAULTS.roles), "strongest");
  assert.equal(tierOf("risk-review-lite", DEFAULTS.roles), "top");
  assert.equal(tierOf("implement", DEFAULTS.roles), null);
  const renamed = (id) => `xwf-${id}`;
  assert.equal(tierOf("xwf-review", DEFAULTS.roles, renamed), "top");
  assert.equal(tierOf("xwf-risk-review", DEFAULTS.roles, renamed), "strongest");
  assert.equal(tierOf("review", DEFAULTS.roles, renamed), null);
  assert.equal(judge("xwf-review", "looks fine", DEFAULTS, renamed).decision, "deny");
  assert.equal(judge("xwf-review", "reviewed: a.mjs\nnot checked: nothing", DEFAULTS, renamed).decision, "allow");
  assert.match(plan({ role: "implement", prompt: "x", config: DEFAULTS, tiers: TIERS }).error, /invoke_subagent/);
  assert.equal(plan({ role: "risk-review-lite", prompt: "x", config: DEFAULTS, tiers: TIERS }).model, "gemini-4-neon-high");
});

test("run-agent: the concrete model, the agent body and the subagent mark reach agy; a keyword or inherit is refused", () => {
  const p = plan({ role: "risk-review", prompt: "review docs/superpowers/plans/p.md abc1234", agentText: "---\nname: risk-review\nmodel: pro\n---\nCheck money paths.", config: DEFAULTS, tiers: TIERS, env: { PATH: "/bin" } });
  assert.equal(p.bin, "agy");
  assert.deepEqual(p.args, ["-p", "Check money paths.\n\n---\n\nreview docs/superpowers/plans/p.md abc1234", "--model", "gemini-4-neon-xhigh", "--dangerously-skip-permissions"]);
  assert.equal(p.env.XWORKFLOWS_AGENT, "risk-review");
  assert.ok(!p.args.includes("--sandbox"));
  assert.ok(!p.args.includes("--agent"));
  assert.equal(plan({ role: "review", prompt: "x", config: DEFAULTS, tiers: TIERS }).model, "gemini-4-neon-high");
  for (const bad of ["inherit", "pro", "flash", undefined]) {
    assert.match(plan({ role: "review", prompt: "x", config: DEFAULTS, tiers: { antigravity: { top: bad } } }).error, /concrete model/, String(bad));
  }
  assert.match(plan({ role: "review", prompt: "  ", config: DEFAULTS, tiers: TIERS }).error, /empty/);
});

test("run-agent: a report without reviewed: and not checked: fails, a full one passes", () => {
  assert.equal(judge("review", "looks fine", DEFAULTS).decision, "deny");
  assert.equal(judge("review", "reviewed: a.mjs\nnot checked: nothing", DEFAULTS).decision, "allow");
});

test("run-agent: main runs agy with the agent instructions and exits 1 on a report missing its keys", () => {
  const root = mkdtempSync(join(tmpdir(), "xwf-runagent-")); made.push(root);
  mkdirSync(join(root, ".xworkflows"));
  mkdirSync(join(root, ".agents/agents"), { recursive: true });
  writeFileSync(join(root, ".xworkflows/tiers.json"), JSON.stringify(TIERS));
  writeFileSync(join(root, ".agents/agents/review.md"), "---\nname: review\nmodel: pro\n---\nReview strictly.");
  writeFileSync(join(root, "p.md"), "review docs/superpowers/plans/p.md");
  const seen = [];
  const io = (stdout) => ({ cwd: root, env: { PATH: "/bin" }, out: () => {}, err: () => {}, run: (bin, args, o) => { seen.push({ bin, args, agent: o.env.XWORKFLOWS_AGENT }); return { status: 0, stdout }; } });
  assert.equal(main(["review", "p.md"], io("reviewed: x\nnot checked: nothing\n")), 0);
  assert.deepEqual([seen[0].bin, seen[0].args[3], seen[0].agent], ["agy", "gemini-4-neon-high", "review"]);
  assert.match(seen[0].args[1], /^Review strictly\.\n\n---\n\nreview docs/);
  assert.equal(main(["review", "p.md"], io("all good\n")), 1);
  assert.equal(main(["risk-review", "p.md"], io("")), 2); // missing .agents/agents/risk-review.md
  assert.equal(main(["implement", "p.md"], io("")), 2);
  assert.equal(main(["review"], io("")), 2);
});

test("run-agent: antigravity.roles dispatches implementers with concrete models, fallback on agy failure, and implementer handback", () => {
  const cfg = {
    ...DEFAULTS,
    antigravity: {
      roles: {
        "implement-front": ["claude-opus-5-5-medium", "gemini-4-hydrogen-tiered-high"],
        implement: "claude-sonnet-5-5-medium",
        mechanical: ["gpt-oss-120b-medium", "gemini-4-hydrogen-tiered-high"],
      },
    },
  };
  const p = plan({ role: "implement-front", prompt: "build button", agentText: "---\nname: implement-front\nmodel: flash\n---\nBuild UI.", config: cfg, tiers: TIERS, env: { PATH: "/bin" } });
  assert.equal(p.model, "claude-opus-5-5-medium");
  assert.deepEqual(p.models, ["claude-opus-5-5-medium", "gemini-4-hydrogen-tiered-high"]);
  assert.equal(p.env.XWORKFLOWS_AGENT, "implement-front");
  assert.match(plan({ role: "implement", prompt: "x", config: { ...DEFAULTS, antigravity: { roles: { implement: ["claude-sonnet-5-5-medium", "pro"] } } }, tiers: TIERS }).error, /concrete model/);

  const root = mkdtempSync(join(tmpdir(), "xwf-runagent-roles-")); made.push(root);
  mkdirSync(join(root, ".xworkflows"));
  mkdirSync(join(root, ".agents/agents"), { recursive: true });
  writeFileSync(join(root, ".xworkflows/tiers.json"), JSON.stringify(TIERS));
  writeFileSync(join(root, ".xworkflows/config.json"), JSON.stringify({ antigravity: cfg.antigravity }));
  writeFileSync(join(root, ".agents/agents/implement-front.md"), "---\nname: implement-front\nmodel: flash\n---\nBuild UI.");
  writeFileSync(join(root, "p.md"), "implement task T1");

  const tried = [];
  const errs = [];
  const okReport = "red: a.test.tsx::case - boom\ngreen: a.test.tsx::case\nskipped: nothing\nsha: abc1234\n";
  // Primary fails (quota/exit 1) -> falls back to Gemini and passes implementer handback
  const code = main(["implement-front", "p.md"], {
    cwd: root,
    env: { PATH: "/bin" },
    out: () => {},
    err: (s) => errs.push(s),
    run: (bin, args) => {
      tried.push(args[3]);
      if (args[3] === "claude-opus-5-5-medium") return { status: 1, stdout: "", stderr: "quota exceeded" };
      return { status: 0, stdout: okReport, stderr: "" };
    },
  });
  assert.equal(code, 0);
  assert.deepEqual(tried, ["claude-opus-5-5-medium", "gemini-4-hydrogen-tiered-high"]);
  assert.match(errs.join(""), /falling back to gemini-4-hydrogen-tiered-high/);

  // Primary succeeds with missing implementer handback keys -> does NOT fall back, exits 1
  const tried2 = [];
  const code2 = main(["implement-front", "p.md"], {
    cwd: root,
    env: { PATH: "/bin" },
    out: () => {},
    err: () => {},
    run: (_bin, args) => { tried2.push(args[3]); return { status: 0, stdout: "done!", stderr: "" }; },
  });
  assert.equal(code2, 1);
  assert.deepEqual(tried2, ["claude-opus-5-5-medium"]);

  // ENOENT / SIGINT stops immediately without trying fallback
  const tried3 = [];
  const code3 = main(["implement-front", "p.md"], {
    cwd: root,
    env: { PATH: "/bin" },
    out: () => {},
    err: () => {},
    run: (_bin, args) => { tried3.push(args[3]); return { status: null, signal: "SIGINT", stdout: "", stderr: "" }; },
  });
  assert.equal(code3, 2);
  assert.deepEqual(tried3, ["claude-opus-5-5-medium"]);

  // Exit 130 / 143 stops without fallback; invalid role rejected; Model 1 stderr printed and dirty-workspace note injected on fallback
  const tried130 = [];
  assert.equal(main(["implement-front", "p.md"], {
    cwd: root, env: { PATH: "/bin" }, out: () => {}, err: () => {},
    run: (_bin, args) => { tried130.push(args[3]); return { status: 130, stdout: "", stderr: "interrupted" }; },
  }), 2);
  assert.deepEqual(tried130, ["claude-opus-5-5-medium"]);

  const errsBadRole = [];
  assert.equal(main(["../evil", "p.md"], { cwd: root, env: { PATH: "/bin" }, out: () => {}, err: (s) => errsBadRole.push(s), run: () => ({ status: 0, stdout: "" }) }), 2);
  assert.match(errsBadRole.join(""), /invalid role/i);

  const promptsSeen = [];
  const errsDirty = [];
  let call = 0;
  const codeDirty = main(["implement-front", "p.md"], {
    cwd: root,
    env: { PATH: "/bin" },
    out: () => {},
    err: (s) => errsDirty.push(s),
    gitStatus: () => (call === 0 ? "" : " M src/app.ts\n"),
    run: (_bin, args) => {
      call += 1;
      promptsSeen.push(args[1]);
      if (call === 1) return { status: 1, stdout: "", stderr: "rate limit hit mid-run" };
      return { status: 0, stdout: okReport, stderr: "" };
    },
  });
  assert.equal(codeDirty, 0);
  assert.match(errsDirty.join(""), /rate limit hit mid-run/);
  assert.match(promptsSeen[1], /previous attempt.*src\/app\.ts/is);
});
