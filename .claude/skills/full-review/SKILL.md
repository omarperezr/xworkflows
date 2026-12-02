---
name: full-review
description: Review every zone of the project with two reviews at once, write the review file, and decide each restructuring with the owner. Use when the owner asks for a full review, or on a yes from /adapt.
---

Before anything else, run `node .xworkflows/mark.mjs full-review` in the shell.

Talk to the owner in the owner's language. Headings, config keys and file contents stay in English. Questions go through `AskUserQuestion`: at most 4 per call, the recommended option first and marked `(Recommended)`.

## Step 1: Zones

Read `zones` from `.xworkflows/config.json`. If it is missing or `[]`, say `No zones yet: run /adapt first.` and stop.

## Step 2: Ask first, when run alone

When `adapt` did not just start you (its question already showed the estimate), ask `Run the full review?` with two options, `Yes, run it` and `No, not now`, neither marked recommended. The description of `Yes, run it` is `about X to Y million tokens, from one past run, not measured here`, where zones is the number of zones: X = zones × 2 × 0.17 and Y = zones × 2 × 0.25, rounded to one decimal. On no, stop.

## Step 3: The Workflow

Run one Workflow with the script below. Pass `{ zones, skills }` as the Workflow `args`: `zones` is the `zones` array; `skills` maps each review to its installed folder, `.claude/skills/<name>`, or `.claude/skills/xwf-<name>` when `renamed` in `.xworkflows/installed.json` has that key with value `<name>`.

```js
export const meta = {
  name: "full-review",
  description: "Two reviews times N zones, one read-only zone-review agent each",
  phases: [{ title: "Review" }, { title: "Merge" }],
};

const REVIEWS = ["thermo-nuclear-review", "thermo-nuclear-code-quality-review"];
const ZONES = args.zones;
const SKILLS = args.skills;
const RANK = { high: 0, medium: 1, low: 2 };
const schema = {
  type: "object",
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { enum: ["high", "medium", "low"] },
          kind: { enum: ["error", "restructure"] },
          row: { enum: ["blocking", "pending", "drop"] },
          file: { type: "string" },
          line: { type: "number" },
          title: { type: "string" },
          case: { type: "string" },
        },
        required: ["severity", "kind", "row", "file", "line", "title", "case"],
      },
    },
  },
  required: ["findings"],
};

phase("Review");
const jobs = [], pairs = [];
for (const review of REVIEWS) {
  for (const zone of ZONES) {
    pairs.push({ review, zone: zone.key });
    jobs.push(async () => {
      const prompt = `Follow ${SKILLS[review]}/SKILL.md, its "Whole-repo mode" section, on this zone only. Zone "${zone.key}", paths: ${zone.paths.join(", ")}. Return the findings in the "findings" field.`;
      const out = await agent(prompt, { agentType: "zone-review", schema });
      return out.findings.map((f) => ({ ...f, review, zone: zone.key }));
    });
  }
}
const results = await parallel(jobs);
const ok = results.filter((r) => r);
log(`${ok.length} of ${jobs.length} agents returned`);

phase("Merge");
const seen = new Map();
for (const f of ok.flat()) {
  const at = `${f.file}:${f.line}`;
  seen.set(at, [...(seen.get(at) ?? []), f]);
}
const all = [];
for (const group of seen.values()) {
  const both = new Set(group.map((f) => f.review)).size > 1;
  all.push(...group.map((f) => ({ ...f, both })));
}
all.sort((a, b) => (b.both - a.both) || (RANK[a.severity] - RANK[b.severity]));
return {
  errors: all.filter((f) => f.kind === "error"),
  restructures: all.filter((f) => f.kind === "restructure"),
  missing: pairs.filter((_, i) => !results[i]),
};
```

`missing` lists the `{ review, zone }` pairs whose agent returned nothing, an empty list when every agent returned. When it is not empty, tell the owner how many agents did not return and which zones, and put that in the review file header.

## Step 4: The review file

Read `paths.reviews` from `.xworkflows/config.json` (default `docs/superpowers/reviews`). Write `<paths.reviews>/YYYY-MM-DD-full-review.md` with today's date; if it exists, use `-2`, `-3` for later runs that day. Contents:

- A header with a line that is exactly `Reviewed commit: <sha>` (`<sha>` is the output of `git rev-parse --short HEAD`, run before the agents start; the push check reads it). The line is written only when every agent the skill launched returned, that is when `missing` in the script's result is empty; when it is not, write the review file without that line and tell the owner which zones were not read, the `{ review, zone }` pairs of `missing`; the sha is the head the agents were given, noted before they start, not the head when the file is written. The header also holds the zones, the two reviews, what `both` means (both reviews named the same `file:line`), and the counts.
- `## Errors`: numbered, each `**[<severity>, <row>, both] <title>** (<path>:<line>)` (leave `both` out when not both), then the case. Merge duplicates (same `file:line`, same point) into one item.
- `## Restructurings`: the same form.
- `## Owner's decisions (YYYY-MM-DD)`: empty for now.

Do not commit yet: the file is committed once, after the owner's decisions are recorded (Step 5).

## Step 5: Decide each restructuring

Ask one question per restructuring, up to 4 per call, each decided on its own: `Do it`, `Drop it`, `Pending list`, none marked recommended. Nothing is applied without a yes. Record each answer under `## Owner's decisions (YYYY-MM-DD)`, with the restructuring's number and title. Then commit only the review file, once: `git add <file>`, then `git commit -m "docs: full review YYYY-MM-DD" -- <file>`, so files the owner staged stay out. No AI author or co-author line. No push. Items answered `Do it` are the first source of `/next-step`.

## Step 6: The pending list

Until the `pending` skill exists, write the cards yourself. Each error carries its row, set by the bar:
- `blocking`: a real error on a path that really happens, that breaks the app or touches money, permissions or data.
- `pending`: any finding affecting security, integrity, speed/performance, scalability or maintainability (including type casts hiding a runtime `undefined`, missing test preconditions that could mask regressions, missing user-facing error translations, duplicated state or logic, dead fields or policies left behind, or a real error on a reachable path), worth fixing but not in this batch; it becomes a card, never `drop`.
- `drop`: impossible, practically impossible, or a verified non-issue with zero impact on security, integrity, speed/performance, scalability or maintainability; it is not written, it stays only in the report.

One card per error not set `drop` and one per restructuring answered `Pending list`, appended to `paths.pending` (default `docs/PENDING.md`):

`- **P-<n>** — <text>. Origin: <review file>. Status: unscheduled.`

`<n>` is one above the highest `P-<n>` found both in that file and in `git log --grep "closes P-"`. If the file is missing, create it with the line `# Pending`. Commit only that file by path, as above.

## Errors enter a plan only after proof

The review does not verify. An error enters a plan only after the `verify-finding` agent answers `red: <test path> <command>`; on `discarded: <reason>` it is dropped. Verification runs when the owner picks the finding as the next step.
