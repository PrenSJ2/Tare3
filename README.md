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
- **You.** Tare3 watches how you prompt across every project and proposes the preferences that hold everywhere. The ones you keep are told to each project's orchestrator and to the autonomy supervisor.
- **Autonomy.** Each conversation has a level for how far it carries on without asking. High never pauses for you.

## What it builds on

Tare3 keeps what makes T3 Code good: it drives the agents you are already signed in to, runs on your machine, and has desktop, web and phone apps over one server, with worktrees, diffs and pull requests built in.

## Install

You need macOS, Linux or Windows, `git`, and [Vite+](https://viteplus.dev/guide/) (`vp`), which also provides the pinned Node version.

```sh
# 1. Install Vite+ (Windows PowerShell: irm https://vite.plus/ps1 | iex)
curl -fsSL https://vite.plus | bash

# 2. Download the source; Tare3 lives on the `tare` branch
git clone -b tare https://github.com/PrenSJ2/Tare3.git
cd Tare3

# 3. Install dependencies
vp i

# 4. Build the desktop app
vp run dist:desktop:dmg:arm64   # Apple silicon Mac
```

The installer is written to `release/Tare3-<version>-arm64.dmg`. Open it and drag Tare3 to Applications. The first time it starts, macOS asks to let Tare3 read your Documents folder and its keychain entry; it cannot open your projects until you allow both.

Other platforms use the same steps with a different last command:

| Platform  | Command                       |
| --------- | ----------------------------- |
| Intel Mac | `vp run dist:desktop:dmg:x64` |
| Linux     | `vp run dist:desktop:linux`   |
| Windows   | `vp run dist:desktop:win`     |

To try it without building an installer, run `vp run dev` and open the pairing URL it prints.

To update, run `git pull`, then steps 3 and 4 again.

## Status

| Part                                                | State                        |
| --------------------------------------------------- | ---------------------------- |
| Local tickets                                       | Done                         |
| Tickets-first sidebar and project screens           | Done                         |
| Needs you                                           | Done                         |
| Memory, Skills and Learning library                 | Done                         |
| Learner, autonomy levels, per-project orchestrators | Done                         |
| You: preferences learned across all your projects   | Done                         |
| Phone apps for the above                            | Built, not yet device-tested |
| Apple Watch app                                     | In progress                  |
| Own name and icons across the apps                  | Done                         |

## Development

See [docs/operations/00_development.md](./docs/operations/00_development.md) for dev servers, test data and checks.

Tare3 keeps its data in `~/.tare3` (set `T3CODE_HOME` or pass `--home-dir` to use another folder), installs as its own app (`dev.tare.tare3`, links on `tare3://`), and its command is `tare3` rather than `t3`, so it never shares data, an app identity or a command name with a T3 Code install.

## Licence

The source code is MIT licensed, as upstream (see [LICENSE](./LICENSE)). T3 Code's name, logos and icons are not covered by that licence and are not used to brand this project; see [TRADEMARK.md](./TRADEMARK.md).
