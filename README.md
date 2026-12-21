<img src="assets/tare3/wordmark.png" alt="tare³" width="220">

# Tare3

**An unofficial fork based on the [T3 Code](https://github.com/pingdotgg/t3code) source code.** Tare3 is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code" is their trademark; this project uses its MIT-licensed source code only.

Tare3 is a personal control plane for Claude Code that works **tickets first**. Every project is a ticket board, and every conversation belongs to a ticket or to the project's own orchestrator. It remembers what you teach it and learns which skills actually help.

> Work in progress. Tare3 is being built on its own `tare` branch; `main` follows upstream.

## How it works

- **Projects are ticket boards.** A project linked to GitHub uses its GitHub issues. A project with no tracker keeps local tickets as Markdown files in its own `.tare/tickets/` folder: Backlog, Ready, In progress, Review, Done.
- **Conversations belong to tickets.** Start a Claude Code conversation from a ticket and it gets its own worktree and branch. Each project also has an orchestrator conversation for planning and filing tickets.
- **Needs you.** One list of the conversations waiting for an answer or a permission, then memory and skill decisions. Answer from the desktop, your phone, or your watch.
- **Memory.** Tare3 keeps the facts and preferences you confirm, says why it believes each one (your own words), where it applies and when to check it again, and puts the right ones in front of Claude when they matter.
- **Skills.** See which skills are used, which are offered and ignored, which are shelved, and the drafts Tare3 writes from work you repeat.

## What it builds on

Tare3 keeps what makes T3 Code good: it drives the agents you are already signed in to, runs on your machine, and has desktop, web and phone apps over one server, with worktrees, diffs and pull requests built in.

## Status

| Part                                                | State       |
| --------------------------------------------------- | ----------- |
| Local tickets                                       | Done        |
| Tickets-first sidebar and project screens           | In progress |
| Needs you                                           | Planned     |
| Memory and Skills library                           | Planned     |
| Learner, autonomy levels, per-project orchestrators | Planned     |
| Apple Watch app                                     | Planned     |
| Own name and icons across the apps                  | Done        |

## Development

See [docs/operations/00_development.md](./docs/operations/00_development.md). In short, with the Node version pinned in `package.json`:

```sh
vp i
vp run dev
```

Tare3 keeps its data in `~/.tare3` (set `T3CODE_HOME` or pass `--home-dir` to use another folder), installs as its own app (`dev.tare.tare3`, links on `tare3://`), and its command is `tare3` rather than `t3`, so it never shares data, an app identity or a command name with a T3 Code install.

## Licence

The source code is MIT licensed, as upstream (see [LICENSE](./LICENSE)). T3 Code's name, logos and icons are not covered by that licence and are not used to brand this project; see [TRADEMARK.md](./TRADEMARK.md).
