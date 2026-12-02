import path from "node:path";
import { DEFAULTS } from "./config.mjs";
import { commandWord, segments } from "./shell-words.mjs";

const NONE = { decision: "allow" };
const isMergeNoFf = (cmd, root) =>
  segments(String(cmd ?? "")).some(({ words }) => {
    const c = commandWord(words);
    if (!c || c.word !== "git") return false;
    const args = words.slice(c.at + 1);
    let i = 0;
    let targetDir = null;
    while (i < args.length) {
      const a = args[i];
      if (a === "-C" && i + 1 < args.length) { targetDir = args[i + 1]; i += 2; continue; }
      if (a.startsWith("-C") && a.length > 2) { targetDir = a.slice(2); i += 1; continue; }
      if (a === "-c" && i + 1 < args.length) { i += 2; continue; }
      if (a.startsWith("--git-dir=") || a.startsWith("--work-tree=")) { i += 1; continue; }
      if (a.startsWith("-")) { i += 1; continue; }
      break;
    }
    if (args[i] !== "merge") return false;
    if (targetDir && root && path.resolve(root, targetDir) !== path.resolve(root)) return false;
    return args.slice(i + 1).includes("--no-ff");
  });
const isFresh = (text, sha) => typeof text === "string" && text.split("\n")[0].trim() === `main: ${sha}`;

export function decide(ev, ctx) {
  try {
    const branch = ctx.config?.mainBranch ?? DEFAULTS.mainBranch;
    const handoffPath = path.join(ev.root, ".xworkflows", "handoff.md");
    const loads = (ev.event === "sessionStart" && (ev.source === "startup" || ev.source === "clear")) || ev.event === "preCompact";
    if (loads) {
      const text = ctx.readFile(handoffPath);
      if (typeof text !== "string" || !text) return NONE;
      // fresh: the main branch and HEAD both stand at its sha; a stale hand-off is silent at any size
      const sha = ctx.git("rev-parse", branch);
      if (!sha || !isFresh(text, sha) || ctx.git("rev-parse", "HEAD") !== sha) return NONE;
      const c = ctx.config?.tokens?.handoffBytes, cap = Number.isInteger(c) && c > 0 ? c : DEFAULTS.tokens.handoffBytes; // not a whole number above zero: the default
      if (Buffer.byteLength(text) > cap) { const not = `The hand-off .xworkflows/handoff.md was not loaded: it is over ${cap} bytes (tokens.handoffBytes).`; return { decision: "allow", context: not, notice: not }; }
      return { decision: "allow", context: text, notice: `Hand-off loaded: main ${sha.slice(0, 7)}.` }; // the context reaches only the model; the notice is what the owner sees
    }
    if (ev.isSubagent) return NONE;
    if (ev.event === "postTool") {
      if (ev.error || ev.response?.is_error) return NONE;
      const cmd = ev.command ?? ev.input?.command ?? ev.input?.CommandLine ?? "";
      if (!isMergeNoFf(cmd, ev.root)) return NONE;
      const sha = ctx.git("rev-parse", branch);
      if (!sha || ctx.git("rev-parse", "HEAD") !== sha || !ctx.git("rev-parse", "-q", "--verify", "HEAD^2")) return NONE;
      if (isFresh(ctx.readFile(handoffPath), sha)) { ctx.save?.("handoffMerge", ""); return NONE; }
      ctx.save?.("handoffMerge", sha);
      return { decision: "allow", context: `Batch merged into ${branch} (${sha.slice(0, 7)}): run the \`handoff\` skill to update .xworkflows/handoff.md and end with \`Next: /clear\` or \`Next: /compact\`.` };
    }
    if (ev.event === "stop") {
      const merged = ctx.state?.("handoffMerge");
      if (!merged) return NONE;
      const sha = ctx.git("rev-parse", branch);
      if (!sha || ctx.git("rev-parse", "HEAD") !== sha) return NONE;
      if (merged !== sha || isFresh(ctx.readFile(handoffPath), sha)) { ctx.save?.("handoffMerge", ""); return NONE; }
      if (ev.continuationActive || ev.stopHookActive) return NONE;
      if (ev.terminationReason && ev.terminationReason !== "NO_TOOL_CALL") return NONE;
      ctx.save?.("handoffMerge", "");
      return { decision: "block", reason: `Batch merged into ${branch} (${sha.slice(0, 7)}) without updating .xworkflows/handoff.md. Run the \`handoff\` skill now and show \`Next: /clear\` or \`Next: /compact\`.` };
    }
    return NONE;
  } catch { return NONE; } // broken input or a git error: never a block
}
