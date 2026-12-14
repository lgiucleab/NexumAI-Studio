# One-button ship: design

Status: for the owner's approval (2026-12-14). Mockup:
`docs/superpowers/mockups/ship-button.html`. First half of the roadmap's
"Checkpoints" item; turn checkpoints (restore files to before a turn) come
after, as their own design.

## Intent

Getting a chat's work onto GitHub takes several separate steps today: Write
with <CLI>, Commit, Push in the Changes tab, then Open PR on the worktree
card. One button chains them, while still showing the commit message before
anything is committed.

## Owner's decisions (2026-12-14)

1. **The message is shown first.** The button writes the message with the
   chat's CLI into the Changes tab's existing message box; the user reads or
   edits it, and a second click commits, pushes and opens the PR. When the
   box already holds a message (typed by the user or written earlier), one
   click is enough.
2. **Without a worktree: commit and push only** when the checked-out branch
   is the base. The PR step is offered only when the branch isn't the base;
   a worktree chat gets the full commit, push and PR.

## The button

- **Where:** the top of the Changes tab, above the message box, full width,
  primary style. Today's Commit, Write with, Pull, Push and the worktree
  card's Open PR stay as they are.
- **Labels:**
  - empty box and a chat to write with: "✦ Ship with <CLI>" (writes the
    message; nothing else happens);
  - a message in the box: "Commit, push & open PR", or "Commit & push" when
    no PR is possible;
  - while working: the step it is on (writing, committing, pushing, opening
    the PR).
- **A hint line** under it says what the next click does (as in the mockup),
  and on the base branch says why there is no PR.
- **Disabled** with nothing to commit, while the chat is running, during a
  merge, and while another git action of the tab runs (the tab's `pending`).
- **Done:** a small line with the PR link (or "Committed and pushed"); the
  message box empties, as after Commit.

## When a PR is possible

- A worktree chat: always (its branch into the project folder's branch, as
  Open PR does today).
- The project folder: when its branch isn't the base. The base is the
  remote's default branch (`origin/HEAD`); when that is unknown, the PR
  step is not offered (commit and push only).
- Without `gh`, or when gh isn't signed in: commit and push still happen;
  gh's own error is shown for the PR step (as Open PR does). Nexum never
  reads gh's token.

## Approach

Reuse every existing piece; the button is a sequence in the store:
`writeMessage` (when the box is empty), then `commit`, `push` and
`git::pr::open` (through the existing `git_open_pr` for worktree chats, and
a project-folder variant that takes the branch and base). Each step stops
the chain on failure and shows the tab's usual git error; steps already done
stay done (a failed push leaves the commit; a failed PR leaves the push).
`prUrls` keeps the PR link as it does now.

## Non-goals

Creating branches, choosing reviewers or labels, draft PRs, squashing,
amending, force-pushing, a PR title or body other than gh's `--fill`.

## Left to the builder

Exact copy in en and es; the step labels; where the done line sits.

## Tests

- Empty box: the click writes the message and commits nothing.
- With a message: commit, push and PR run in order; the PR link is kept.
- On the base branch in the project folder: commit and push only, and the
  label and hint say so.
- A failing step stops the chain and shows its error; earlier steps stay.
- Disabled with no changes, while running, and during a merge.
- Every string in en and es.
