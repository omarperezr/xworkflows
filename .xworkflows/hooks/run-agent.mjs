#!/usr/bin/env node
// Runs Antigravity fixed-model roles (reviewers and antigravity.roles) through `agy -p --model`, with optional fallback, never inherit (owner, 2026-11-26).
// Usage: node .xworkflows/hooks/run-agent.mjs <role> <prompt file>
// Standalone: Node built-ins and the core modules beside it only.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { antigravityRoleModels, load } from "./core/config.mjs";
import { decide as handback } from "./core/handback.mjs";

const KEYWORDS = new Set(["inherit", "flash_lite", "flash", "pro"]);
const stripFront = (s) => String(s ?? "").replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();

// The installed name of piece id under .agents/agents/: a renamed one (xwf-review) differs from its id.
export function loadAgentName(cwd) {
  let renamed = {};
  try { renamed = JSON.parse(readFileSync(join(cwd, ".xworkflows", "installed.json"), "utf8")).renamed ?? {}; } catch {}
  return (id) => {
    const k = Object.entries(renamed).find(([f, v]) => v === id && f.startsWith(".agents/agents/"));
    return k ? k[0].split("/").pop().replace(/\.md$/, "") : id;
  };
}

// The tier of a reviewer role: plain reviewer and lite risk reviewer are `top`, full risk reviewer `strongest`; any other role is not run here.
export function tierOf(role, roles, agentName = (r) => r) {
  if (role === agentName(roles.reviewer) || role === agentName(roles.riskReviewerLite)) return "top";
  if (role === agentName(roles.riskReviewer)) return "strongest";
  return null;
}

// The agy call for one run, or { error } naming the fix.
// `agy -p --agent <role>` rejects agents with `mainAgent: false`, so the role's instructions from `.agents/agents/<role>.md` are prepended to the prompt; the orchestrator hook enforces read-only for reviewers on `XWORKFLOWS_AGENT`.
export function plan({ role, prompt, agentText = "", config, tiers, env = process.env, agentName = (r) => r }) {
  const configured = antigravityRoleModels(role, config, agentName);
  const tier = configured ? null : tierOf(role, config.roles, agentName);
  if (!configured && !tier) return { error: `run-agent runs only ${agentName(config.roles.reviewer)}, ${agentName(config.roles.riskReviewer)}, ${agentName(config.roles.riskReviewerLite)}, and roles in antigravity.roles: launch ${role} with invoke_subagent.` };
  const rawModels = configured ?? [tiers?.antigravity?.[tier]];
  const src = configured ? `.xworkflows/config.json: antigravity.roles.${role}` : `.xworkflows/tiers.json: antigravity.${tier}`;
  const models = [];
  for (const m of rawModels) {
    if (typeof m !== "string" || !m.trim() || KEYWORDS.has(m.trim())) return { error: `${src} must name a concrete model (such as gemini-4-neon-high), not ${JSON.stringify(m ?? null)}.` };
    if (!models.includes(m.trim())) models.push(m.trim());
  }
  if (typeof prompt !== "string" || !prompt.trim()) return { error: "the prompt file is empty." };
  const body = stripFront(agentText);
  const fullPrompt = body ? `${body}\n\n---\n\n${prompt}` : prompt;
  const argsFor = (m) => ["-p", fullPrompt, "--model", m, "--dangerously-skip-permissions"];
  return {
    bin: env.XWORKFLOWS_AGY || "agy",
    args: argsFor(models[0]),
    argsFor,
    env: { ...env, XWORKFLOWS_AGENT: role },
    model: models[0],
    models,
  };
}

// The report the child printed, judged by the handback rules of its role.
export function judge(role, report, config, agentName = (r) => r) {
  return handback({ kind: "handback", agent: role, message: report }, { config, agentName, save: () => {} });
}

const ROLE_RE = /^[A-Za-z0-9_-]+$/;
const readGitSnapshot = (cwd) => {
  try {
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" });
    const st = spawnSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" });
    if (head.status !== 0 && st.status !== 0) return "";
    return `${String(head.stdout ?? "").trim()}\n${String(st.stdout ?? "")}`;
  } catch { return ""; }
};

export function main(argv, { cwd = process.cwd(), env = process.env, run = spawnSync, out = (s) => process.stdout.write(s), err = (s) => process.stderr.write(s), gitStatus = () => readGitSnapshot(cwd) } = {}) {
  const [role, file] = argv;
  if (!role || !file) { err("usage: node .xworkflows/hooks/run-agent.mjs <role> <prompt file>\n"); return 2; }
  if (!ROLE_RE.test(role)) { err(`run-agent: invalid role name ${JSON.stringify(role)}\n`); return 2; }
  let config, tiers, prompt, agentText;
  try { config = load(cwd); } catch (e) { err(`run-agent: ${e.message}\n`); return 2; }
  try { tiers = JSON.parse(readFileSync(join(cwd, ".xworkflows", "tiers.json"), "utf8")); } catch { err("run-agent: .xworkflows/tiers.json is missing or does not parse\n"); return 2; }
  try { prompt = readFileSync(resolve(cwd, file), "utf8"); } catch { err(`run-agent: cannot read ${file}\n`); return 2; }
  const agentName = loadAgentName(cwd);
  const agentPath = join(cwd, ".agents", "agents", `${role}.md`);
  try { agentText = readFileSync(agentPath, "utf8"); } catch { err(`run-agent: cannot read .agents/agents/${role}.md\n`); return 2; }
  const p = plan({ role, prompt, agentText, config, tiers, env, agentName });
  if (p.error) { err(`run-agent: ${p.error}\n`); return 2; }
  let r;
  let extraNotice = "";
  const snapBefore = p.models.length > 1 ? String(gitStatus() ?? "") : "";
  for (let i = 0; i < p.models.length; i++) {
    const model = p.models[i];
    const args = p.argsFor(model);
    if (extraNotice) args[1] = `${extraNotice}\n\n${args[1]}`;
    r = run(p.bin, args, { cwd, env: p.env, encoding: "utf8", maxBuffer: 1 << 26 });
    if (!r.error && r.status === 0) break;
    const why = r.error?.message ?? (r.signal ? `signal ${r.signal}` : `exit ${r.status}`);
    const interrupted = r.signal === "SIGINT" || r.signal === "SIGTERM" || r.status === 130 || r.status === 143;
    const stop = r.error?.code === "ENOENT" || interrupted || i === p.models.length - 1;
    if (stop) { err(`run-agent: ${p.bin} failed on ${model} (${why})\n${r.stderr ?? ""}`); return 2; }
    const detail = String(r.stderr ?? "").trim();
    err(`run-agent: ${model} failed (${why})${detail ? `: ${detail}` : ""}, falling back to ${p.models[i + 1]}\n`);
    const snapAfter = String(gitStatus() ?? "");
    if (snapAfter !== snapBefore) {
      extraNotice = `FALLBACK NOTICE: the previous attempt (${model}) failed mid-run after modifying the workspace. Inspect \`git status\` and \`git diff\` first and continue from the current state without discarding good work.\nCurrent workspace snapshot:\n${snapAfter.trim()}`;
    }
  }
  const report = String(r.stdout ?? "");
  out(report);
  const d = judge(role, report, config, agentName);
  if (d.decision === "deny") { err(`run-agent: ${d.reason}\n`); return 1; }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
