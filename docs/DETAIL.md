# OmniAgent feature board

An agent mode (preset) that adds a durable ticket board a lead agent drives across developer and reviewer subagents, with the reliability the model itself cannot supply: every phase change is compare-and-set, every change wakes the agent that must act next, and a ticket that needs a person parks alone instead of stopping the board.

Select **OmniAgent** as a new chat's mode. Sessions in another mode do not get these tools at all, so the flow never leaks into everyday coding sessions.

## What it adds

| Surface | What it does |
|---|---|
| `feature_specify` | Turns a request into a ticket whose acceptance criteria carry stable ids. Lead only. |
| `feature_dispatch` | Creates the ticket branch and its worktree, then starts the developer (or reviewer) agent for it. Lead only. |
| `feature_claim` | Claims an unowned ticket, or reopens your own rejected ticket on the same worktree. |
| `feature_submit` | Records the summary and the self-test, then wakes the reviewer. |
| `feature_accept` / `feature_reject` | Judge one ticket; a rejection names the criteria that failed and wakes the original developer. The owner can never review its own ticket. |
| `feature_escalate` | Parks one ticket on a human decision. |
| `feature_human_list` / `feature_human_answer` | Read the human queue and record the user's decision. |
| `feature_merge` | Merges exactly one accepted ticket into the integration branch with a merge commit; a conflict aborts and leaves the branch as it was. |
| `feature_release_status` | Reports readiness, the integration head, and merge-request title, body, and command. |
| `feature_config` | Sets each role's provider, model, reasoning effort, and prompt, plus the repository, branches, worktree root, and MR command. |

The right-Sidebar page shows tickets by phase, the human queue with its answer buttons, and the release state. Each bound developer and reviewer name is a button that opens that subagent's conversation through the official session address and workspace navigation services. Plugin chrome is localized to the DSH UI language (Chinese and English); ticket titles, acceptance text, agent names, Git branches, and paths remain verbatim. It reads the Host board over `/omniagent/api/board` and posts decisions to `/omniagent/api/decide`.

## How a cycle runs

1. `feature_specify` — criteria become `exports-file`, `roundtrips-values`, …
2. `feature_dispatch` — branch `feat-<ticket>`, a worktree, and a developer agent start together.
3. The developer works only in that worktree, then `feature_submit`.
4. The reviewer judges each criterion: `feature_accept`, or `feature_reject` with ids and evidence. A rejection wakes the same developer on the same worktree.
5. `feature_merge` per accepted ticket; `feature_release_status` when everything is merged.

## Configuration

The row's `config` (and `feature_config` at runtime) holds `repo`, `baseBranch`, `integrationBranch`, `worktreeRoot`, `boardFile`, and `mrCommand`. Role defaults live in the board file, so `feature_config` changes survive restart.

## Limits

- A worktree is a suggested write scope, not a sandbox: an agent can still write outside it.
- DSH can resume a continuable child when a notice arrives. A delivery failure is shown in the ticket's human queue. When review is resumed after a delivery incident, the lead can dispatch a reviewer again.
- The panel API answers only loopback clients, but it is not authenticated: any local process can post a decision, recorded as the user's. Keep the board on a machine you trust.
- The board and the panel route live in the Host row, so the panel works with or without an OmniAgent session; only the tools are scoped to the mode.
- A preset whose plugin rows fail config validation disappears from the mode picker instead of showing the diagnostic there; check the plugin inventory when a newly declared mode does not appear.
- The board does not push or open the merge request unless `mrCommand` is configured; it hands over the head, the title, the body, and the command.
- Tickets live in one JSON file per Host. Two Hosts pointed at the same file would race; use one board per repository.
- `feature_submit` commits whatever the ticket worktree holds. Work left in another directory is not part of the submission.
- The merge proves the branch has commits, not that they meet the ticket file scope; scope stays advisary.
