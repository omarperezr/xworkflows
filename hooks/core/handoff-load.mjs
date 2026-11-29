import path from "node:path";
import { DEFAULTS } from "./config.mjs";

const NONE = { decision: "allow" };
const isMergeNoFf = (cmd) =>
  String(cmd ?? "").split(/&&|\|\||[;\n]/).some((s) =>
    /(?:^|\s)git(?:\s+(?:-[Cc]\s+\S+|--git-dir=\S+|--work-tree=\S+))*\s+merge\b/.test(s) && /(?:^|\s)--no-ff(?:\s|$)/.test(s)
  );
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
      if (!isMergeNoFf(cmd)) return NONE;
      const sha = ctx.git("rev-parse", branch);
      if (!sha || ctx.git("rev-parse", "HEAD") !== sha || !ctx.git("rev-parse", "-q", "--verify", "HEAD^2")) return NONE;
      if (isFresh(ctx.readFile(handoffPath), sha)) { ctx.save?.("handoffMerge", ""); return NONE; }
      ctx.save?.("handoffMerge", sha);
      return { decision: "allow", context: `Batch merged into ${branch} (${sha.slice(0, 7)}): run the \`handoff\` skill to update .xworkflows/handoff.md and end with \`Next: /clear\` or \`Next: /compact\`.` };
    }
    if (ev.event === "stop") {
      if (ev.continuationActive || ev.stopHookActive) return NONE;
      if (ev.terminationReason && ev.terminationReason !== "NO_TOOL_CALL") return NONE;
      if (!ctx.state?.("handoffMerge")) return NONE;
      const sha = ctx.git("rev-parse", branch);
      if (!sha || ctx.git("rev-parse", "HEAD") !== sha) return NONE;
      if (isFresh(ctx.readFile(handoffPath), sha)) { ctx.save?.("handoffMerge", ""); return NONE; }
      return { decision: "block", reason: `Batch merged into ${branch} (${sha.slice(0, 7)}) without updating .xworkflows/handoff.md. Run the \`handoff\` skill now and show \`Next: /clear\` or \`Next: /compact\`.` };
    }
    return NONE;
  } catch { return NONE; } // broken input or a git error: never a block
}
