---
name: pending
description: Add, change or close a card on the pending list, the one living list of work left to do. Use when a finding or a piece of work must be written down, when a plan or a batch branch changes what is left, and when work that has a card is done. /pending triage judges the unscheduled cards against the bar.
---

Before anything else, run `node .xworkflows/mark.mjs pending` in the shell.

Read `.xworkflows/config.json`: `paths.pending` (default `docs/PENDING.md`), `paths.plans` (default `docs/superpowers/plans`), `mainBranch` (default `main`).

The list is the file at `paths.pending`. The `pending` brake reads it on every push to `mainBranch` and refuses the push when the list breaks a rule below.

Only the main session edits the list. Agents report findings and you write the cards: two writers take the same number.

If the file is missing, create it: `cp .xworkflows/templates/PENDING.md <paths.pending>`.

Read only the cards you need. `grep -nw 'P-<n>' <paths.pending>` finds a card. `grep -n '<file or symbol>' <paths.pending>` shows whether a finding already has a card: if it has, change that card and add none.

## The card

One finding, one card, on one line with no indent:

`- **P-<n>** — <text>. Origin: <where>. Status: <unscheduled | scheduled | in progress on <branch>>.`

Write `P-<n>`, `Origin:`, `Status:` and the status words exactly as shown, in English: the brake and other skills match them.

- `<text>`: the place (file, symbol) and what is wrong or wanted, so that a reader who was not in this session understands it.
- `Origin:` the file that holds the finding (a review file, a plan, a spec), by path. With no such file: who found it and when, for example `review of <branch>, 2026-01-31`.
- `Status:` `unscheduled` at first; `scheduled` once the owner picks the work or a plan covers it; `in progress on <branch>` while a batch branch does it.

## The bar

Every finding is set to one row:

- `blocking`: a real error on a path that really happens, that breaks the app or touches money, permissions or data.
- `pending`: any finding affecting security, integrity, speed/performance, scalability or maintainability (including type casts hiding a runtime `undefined`, missing test preconditions that could mask regressions, missing user-facing error translations, duplicated state or logic, dead fields or policies left behind, or a real error on a reachable path), worth fixing but not in this batch; it becomes a card, never `drop`.
- `drop`: impossible, practically impossible, or a verified non-issue with zero impact on security, integrity, speed/performance, scalability or maintainability; it is not written, it stays only in the report.

Examples from this repository's own cards:

- `blocking`, P-218: after an upgrade a renamed hook ran twice, because install left the old entry in the settings. It happens on every such upgrade and changes what the app does.
- `blocking`, P-134: a memory folder refused only by the link rule turned off the rule that keeps facts about the owner out of the notes. A real path, and it touches the owner's data.
- `pending`, P-206: in a repository of about 18,000 tracked files install turns on only one plugin and doctor says ok. Real, but only in huge repositories, so it waits for its batch.
- `pending`, P-151: doctor can say ok while a session start is over its byte budget, and a line that does not fit is left out. Real, nothing is lost, not urgent.
- `drop`, P-176: a tier renamed between two versions is not known as the earlier text. No tier has been renamed, so it cannot happen today.
- `drop`, P-157: after uninstall, a hand-edited shared hook can refuse a push. It is visible at once and a reinstall fixes it.
- `drop`, P-234: a branch that no caller reaches, because the config always gives the value. It is a dead line, not an error.

## Add

`<n>` is one above the highest number these two commands print, or 1 when they print nothing:

```
grep -owE 'P-[0-9]+' <paths.pending> | cut -d- -f2 | sort -n | tail -1
git log --all -i --grep='closes P-' --format=%B | grep -owiE 'P-[0-9]+' | cut -d- -f2 | sort -n | tail -1
```

The log counts because a closed card is gone from the file while its number stays taken: the brake fails a card whose number a commit closed. Several new cards take numbers in a row.

Put the card under the `##` heading that fits it, else at the end.

A finding set `drop` gets no card.

The brake fails two cards with one number. It happens when two branches each added cards and then merged: renumber the newer card.

## Change

Edit the card in place. Its number never changes.

`in progress on <branch>` is valid only while the branch exists, locally or at the remote, and is not merged into `mainBranch`; otherwise the brake fails the card. Before a branch is merged or deleted, close each card that names it or change its status. The brake reads only letters, digits, `/`, `_` and `-` in the branch name: for a branch with a dot or another character, leave the card `scheduled`.

## Close

Delete the card's line in a commit whose message says `closes P-<n>`; for several cards, `closes P-3, P-4 and P-7`. Nothing done stays in the list: no card is ticked, struck through or marked done.

- Close when the work is done. For a batch: after its review is ok, in a commit on its branch, before the branch merges.
- A card the owner drops is closed the same way, with the reason in the commit message.
- Write `closes P-<n>` in no other commit message. The brake takes every number after `closes` as closed, and the log keeps it forever: work that comes back gets a new card with a new number.

## Plans

The brake fails a commit that changes a file under `paths.plans` and not the list. So the commit that adds or changes a plan carries its list change:

- Each card the plan covers becomes `scheduled` and gets `plan <plan path>` at the end of its text, so the card leads to its plan.
- Each batch of the plan that covers no card gets one, `Origin:` the plan's path. Every batch branch then has a card to close.
- Work the plan drops is closed.

A plan commit passes without its own list change in three cases:

- It only adds seal lines, each a bare line `<role> ok at <sha>`: no bullet, no backticks, no final period.
- It is on a batch branch, and the `--no-ff` merge of that branch changes the list.
- A later commit changes the list and says `pending-for: <sha>` in its message, with 7 or more characters of the plan commit's sha.

A plan change that changes no card (wording, a ticked box) goes in a commit that changes the list for its own reason, or on the batch branch. Never edit the list only to pass the brake.

## Commit

A list change that belongs to another commit (a plan, a close) goes in that commit. Cards alone: `git add <paths.pending>`, then `git commit -m "docs: pending, <what changed>" -- <paths.pending>`. No AI author or co-author line. No push.

When another skill sent you here with findings (the full review does), write one card per finding, commit, and return to that skill.

## Triage

On `/pending triage`, Claude Code only. Talk to the owner in the owner's language. `<base>` is this skill's base directory, shown when the skill loads; run its scripts with `node` from the repository root. The agent is `pending-triage`, `xwf-pending-triage` when `renamed` in `.xworkflows/installed.json` holds it. `model` is `cheap` in `.xworkflows/tiers.json`.

1. Run `node <base>/triage.mjs list`; it prints `{ cards, skipped, malformed }`. A failure: show its text and stop. With `cards` empty, say there is nothing to judge, name the cards in `skipped` and in `malformed`, and stop.
2. Ask once with `AskUserQuestion`: `Judge N cards?`, options `Yes` and `No`. Name in the description the number of cards, the agents (one per 20 cards) and the model, and the cards in `skipped` (scheduled or in progress, not judged) and in `malformed` (not read). On no, stop.
3. Call the `Workflow` tool with `scriptPath: "<base>/triage.workflow.js"` and `args: { cards, agent, model }`, never an inline script. When it fails or is stopped, say so and stop. It prints `{ judged, ordered, notJudged }`.
4. Show the result in plain numbered text in chat, never a dialog, in pages of at most 12. Each line: the card, its row (`blocking`, `pending`, `drop`, in English) and the reason. List `ordered` cards (work that is ordered, not judged) and `notJudged` cards apart, each with its reason or the fact that no agent returned it.
5. After each page the owner answers `así` to accept it, or moves cards by number to another row. Then show the next page. At the end, or when the owner stops, only the rows he confirmed count.
6. Run `node <base>/triage.mjs drop --cards P-<a>,P-<b>` with the `drop` cards he confirmed. When it refuses, show its text and stop. Commit as `## Commit` says, message `docs: pending, closes P-<n>, ...` naming those cards, with each card's reason in the body, one line per card as `## Close` asks. With no `drop` card confirmed, run and commit nothing.
7. Name the `blocking` cards to the owner as the next work. `pending` cards do not change.
