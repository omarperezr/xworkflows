---
name: orchestrate
description: Implement a written plan with agents, batch by batch, and review each batch before it merges. Use once per session before the first agent or Workflow, and when a plan is ready to implement.
---

Before anything else, run `node .xworkflows/mark.mjs orchestrate` in the shell.

You are the main session: you decide, dispatch and judge. Agents read, write and test. What you read stays in context for the rest of the session; what an agent reads is gone when it reports.

Read `.xworkflows/config.json`: the names below are its keys. A key it lacks takes its default: `mainBranch` `main`; `paths.plans` `docs/superpowers/plans`; `paths.specs` `docs/superpowers/specs`; `paths.pending` `docs/PENDING.md`; `paths.nonCode` `docs/`, `.claude/`, `.xworkflows/`, `**/*.md`, `.gitignore`; `paths.business` `docs/BUSINESS.md`; `paths.riskLite` none; `paths.curated` `AGENTS.md`, `CLAUDE.md`, `.claude/rules/`, `docs/BUSINESS.md`; `roles.implementers` `implement`, `implement-sql`, `implement-front`, `mechanical`; `roles.lookup` `explore`; `roles.verifier` `verify-finding`; `roles.reviewer` `review`; `roles.riskReviewer` `risk-review`; `roles.riskReviewerLite` `risk-review-lite`; `roles.smallReviewer` `review-small`; `limits.inlineReadLines` 40; `limits.agentsBeforeWorkflow` 2; `lookup.index.command` `graphify query`; `lookup.index.minutes` 30. `paths.risk`, `paths.riskLite`, `paths.heavyRead` and `paths.codeAnyway` have none.

## The main session

- Never read code at length. Under `paths.heavyRead` the `orchestrator` hook denies a read with no `limit` or with more than `limits.inlineReadLines` lines, and `cat`, `head`, `tail` and `sed -n`. Web pages, images and PDFs go to an agent.
- A lookup goes to the index first: run `<lookup.index.command> "<topic>"` in the shell. Dispatch `roles.lookup` only for what the index did not answer; the hook denies it unless that command ran in the last `lookup.index.minutes` minutes.
- Files under `paths.curated` are yours: the hook denies an agent's write there. A task the plan gives to the main session is one you do yourself.
- What the owner asks during the work goes into the plan (`Global Constraints`, or the task it touches) in the commit that decides it. Agents read the plan, never this conversation.

## Dispatch

- Dispatch only agents defined in `.claude/agents/`. When `renamed` in `.xworkflows/installed.json` has `.claude/agents/xwf-<name>.md`, dispatch `xwf-<name>`.
- Every task has exclusive files: no two running agents own one file. A task that needs a file a running agent owns waits for that agent's report.
- Start at the cheapest tier that holds the rules. The plan names each task's agent; for a task you write, the agents' descriptions say which one fits.
- One or two agents go with `Agent`, in one message when they are independent. Three or more in a stretch, parallel or serial, go in one `Workflow`: one result comes back, not one turn per agent. The hook denies another agent once `limits.agentsBeforeWorkflow` have run without an owner decision in between.

In a `Workflow`, every `agent()` names its `agentType`: the agent's own file then gives its model and effort.

Failure is defined: a test or type check red, or a report that starts with `blocked:`, `needs judgment:` or `cannot test:`. Escalate one tier, once: dispatch the task again with the failure in the prompt, to the implementer one tier up or, when there is none, to the same agent with the next tier's model from `.xworkflows/tiers.json` (`cheap`, `medium`, `top`; an agent's own model is the `model:` line of its file). A second failure, or a failure at `top`, comes back to you: answer it from the plan or ask the owner.

In a `Workflow` the script applies the failure rule itself, so you spend no turn on it: it retries the task once, one tier up (pass the model names in `args`: a script reads no files). It counts a report without its keys as a failure, because the `handback` hook is not tested inside a `Workflow`. It returns each task's report and nothing more.

## The prompt

The prompt is all the agent knows. It holds:

1. The task: its title in the plan, and what the plan does not say.
2. The files the agent owns, as the plan lists them, and the files other running agents own.
3. The path of the plan or spec. The agent reads `Global Constraints` and `Review Focus` there, so do not copy them.
4. What "done" is, as the plan measures it. Example: "`<test command>` on `<test file>` passes", never "when it is ready".
5. What to report: the keys of its role, below, and that measure. No file contents, no diffs.

## Reports

The `handback` hook denies a report that lacks a key of its role. A key counts at the start of a line, in plain text.

| Agent | Keys |
|---|---|
| `roles.implementers` | `red:`, `green:`, `skipped:`, `sha:`. A change with no logic gives `no-test:` in place of `red:` and `green:` |
| `roles.reviewer`, `roles.riskReviewer`, `roles.riskReviewerLite`, `roles.smallReviewer` | `reviewed:`, `not checked:` |
| `roles.verifier` | `red:` or `discarded:` |
| An agent that cannot do its task | `blocked:`; an implementer also `needs judgment:` or `cannot test:` |

- `skipped:` and `not checked:` name work not done: make each a task, a card or a question to the owner.
- Tell the owner a task is done only when its report carries the measure.
- A report that asks for no decision gets no reply: read it and go on.

## A batch

Batches run in the plan's order, one at a time.

1. Create the batch branch the plan names, from `mainBranch`. Set the batch's card to `in progress on <branch>` with the `pending` skill.
2. Dispatch together the tasks with no `After: T<n>` line; dispatch each task that has one once the task it names has committed. Agents commit only when the prompt says so; by default you commit each finished task, from the files its report lists.
3. Review and seal, as below.
4. With the `pending` skill, on the batch branch: close the batch's card, or set it back to `scheduled` when a later batch shares it.
5. Merge the batch branch into `mainBranch` with `--no-ff`, then delete the `verify/<id>` branches its tasks name. Ask the owner whether to push; do not hold a merged batch for an unrelated one.
6. Invoke the `handoff` skill: it writes the hand-off and tells the owner `/clear` or `/compact`.

`git.rules` holds the git rules the owner confirmed. The defaults:

- One branch per batch, merged with `--no-ff`, never rebased after review: the seal names a sha.
- Files are added by explicit path, never `git add .` or `-A`.
- No commit, PR or comment names an AI as author or co-author.
- Push only when the owner says so.

Change the plan only on the batch branch: the merge then carries the pending list change that the `pending` brake asks of every plan change.

## Risk reviewer by path

When `paths.riskLite` is not empty, review step 1 sends a batch that touches a risk file (a `paths.risk` file that `tests.files` does not match, as in step 1) to `roles.riskReviewerLite` instead of `roles.riskReviewer` only when every risk path it touches is in `paths.riskLite`; a batch that touches one risk path outside that list gets the full one. Everything else about the risk reviewer holds for the lite one.

## Review

One review per batch, before the batch merges.

1. Pick the reviewer: `roles.riskReviewer` when the batch touches a `paths.risk` file that `tests.files` does not match (a test file never counts as a risk path); `roles.smallReviewer` when the batch changes under 50 code lines (the `paths.nonCode` count rule of `plan`) and touches no such `paths.risk` file; otherwise `roles.reviewer`; none when the batch is docs only (every changed path under `paths.nonCode`, none under `paths.codeAnyway`).
2. Commit every task, note `<reviewed sha>` (the `HEAD` of the batch branch) and dispatch; the risk reviewer's first review of a batch runs at effort `xhigh`. The prompt names the plan or spec file, the range `<mainBranch>...<reviewed sha>` and the commit id to review. The hook denies the risk reviewer when its prompt names no `.md` file under `paths.plans` or `paths.specs`, and when it already ran on the same named commit at the same root `HEAD`: it never runs twice on one commit.
3. Sort the findings by the bar; the reviewer sets the row of each:
   - `blocking`: a real error on a path that really happens, that breaks the app or touches money, permissions or data.
   - `pending`: any finding affecting security, integrity, speed/performance, scalability or maintainability (including type casts hiding a runtime `undefined`, missing test preconditions that could mask regressions, missing user-facing error translations, duplicated state or logic, dead fields or policies left behind, or a real error on a reachable path), worth fixing but not in this batch; it becomes a card, never `drop`.
   - `drop`: impossible, practically impossible, or a verified non-issue with zero impact on security, integrity, speed/performance, scalability or maintainability; it is not written, it stays only in the report.
   - From the second round of a batch, only an error in lines the branch added or changed blocks; an older error found on the way is `pending` or `drop`, and when it is about money or data the owner hears at once. Round 1 is unchanged.
   - `blocking`: skip separate `roles.verifier` when the reviewer already reproduced the bug, or when the round has at most 2 blocking findings and each names a concrete trigger; the fresh fix implementer writes the red test, verifies it fails, fixes and commits `fix:` (enforced by `fix-has-test`). Otherwise (unproven read-only findings without reproduction, or 3+ blocking findings), dispatch `roles.verifier` with the finding and a short id of letters, digits and `-`; the finding enters the plan, as a fix task, only after the answer `red: <test path> <command>` on branch `verify/<id>`. On any `discarded:`, the finding does not enter the plan: write a card with the verifier's reason, and on `cannot run here` also tell the owner in one line.
   - `pending` and `drop`: no card yet and no round. At the end of the batch ask the owner ONE question in the question dialog (`AskUserQuestion`) listing every `pending` and `drop` finding with its row preset; the owner answers as set or moves any. Then write one card each, with the `pending` skill, for the `pending` ones; a `drop` one is not written. No such finding, no question.
   - `ask-owner:`: put its options to the owner in the question dialog (`AskUserQuestion`), and write the answer in the plan.
   - The place of a finding is its file and the function or section it names; its file alone when it names none. A finding is a repeat when an earlier round of this batch, the last confirmation included, had a finding, blocking or pending, in the same place. Two findings of one round are not a repeat.
   - When step 3 finds a repeat, write in the plan, in the section of that batch, alone on its line: `Possible design error in <place>`. Under it write the root cause and the alternative design, or the reason none exists. A repeat holds nothing back by itself.
   - Through the second round (step 6 says what follows it):
     - An alternative design exists: ask the owner in the question dialog, with that design: redesign, or for a blocking finding patch once more, for a pending one leave it as its card. Redesign replaces the fix by a redesign task in the plan. Dispatch no fix in that place before the answer.
     - None exists: the fix goes on, with no question.
4. Fix: dispatch, at effort `high`, a new implementer, not the one that wrote the code, with the findings and, when `roles.verifier` ran, the test path and branch of each (`git show verify/<id>:<test path>` gives the test); otherwise the implementer writes the failing test first and proves it red. Commit the fix and its test together, with the subject `fix: <what>`: the `fix-has-test` brake checks the commits whose subject starts with `fix:` or `fix(`, and runs the test on the parent commit, where it must fail. Then delete any `verify/<id>` branches.
5. Confirm: on a non-risk batch, dispatch a fresh `roles.smallReviewer` for surgical fixes under 50 code lines touching no `paths.risk`, SQL, money or permissions path; otherwise (including any risk batch) dispatch a fresh `roles.reviewer` at effort `high` (never the one that asked for the fix and never a second risk reviewer). The prompt names the plan or spec file, the findings, `<reviewed sha>` and the commit id of the fix to review (the new `HEAD`); the hook takes a second review of the same named commit at the same root `HEAD` as the same review; the reviewer reads the findings and only `git diff <reviewed sha>..HEAD`. The `HEAD` it read is the next `<reviewed sha>`.
   - The prompt also names the place of each earlier finding. The prompt asks the reviewer to give, for a new finding in one of those places, the root cause and the best design that removes that class of error at the root if one exists, with its cost.
6. Two rounds of steps 3 to 5 at most. If a `blocking` finding still stands after the second, ask the owner in the question dialog: fix, accept or revert. An accepted finding goes under `Declined findings` with the owner's reason, and the accept counts as the ok. After the second round, a repeat changes this only when it has a design: if a blocking finding still stands, `redesign` and that design join the owner's question (fix, accept, revert); if none stands, the owner is asked alone, with that design: redesign, or leave it as its card. A repeat with no design adds nothing: the two-round limit stands, so no third fix goes out without the owner's answer.

## Seal

An ok is a review or a confirmation that leaves no `blocking` finding open. After it, write under the plan's `Seals`, alone on its line, with no bullet, backticks, indent or final period:

```
<role> ok at <sha>
```

`<role>` is the value of `roles.riskReviewer`, `roles.riskReviewerLite`, `roles.reviewer` or `roles.smallReviewer`, whichever gave the ok. A risk batch has two lines in this order: `risk-review ok at <first sha>` (the risk reviewer's value of `<role>`, the `HEAD` it read), then `review ok at <fix sha>` after the fresh `roles.reviewer` confirms the fixes. With no blocking finding the risk line alone stands. `<sha>` is the `HEAD` it read, 7 to 40 hex digits. Commit that line and nothing else.

The `review-seal` brake refuses a push to `mainBranch` unless every code commit is that sha or an ancestor of it, and, when a commit touches a risk file (a `paths.risk` file that `tests.files` does not match, as in step 1), takes a `roles.reviewer` seal only after a `roles.riskReviewer` seal (a `roles.riskReviewerLite` seal counts only when every risk path of the range is in `paths.riskLite`) of the same batch's range, and never a `roles.smallReviewer` seal. A code commit after `<sha>` needs its own confirmation and a new seal line.
