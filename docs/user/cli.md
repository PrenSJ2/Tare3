# CLI reference (`tare3`)

The `tare3` command runs and manages Tare3 servers, background services, remote access, threads, workflows, and diagnostics. Run `tare3 --help` or `tare3 <command> --help` for full flags.

See [Install Tare3](./install.md#command-line) for installation (`curl -fsSL https://raw.githubusercontent.com/PrenSJ2/Tare3/tare/scripts/install.sh | sh` or `irm https://raw.githubusercontent.com/PrenSJ2/Tare3/tare/scripts/install.ps1 | iex`).

## Running and connecting

| Command                        | Description                                                                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `tare3 [path]` / `tare3 start` | Start a foreground server and open the web app (optionally in a project directory).                                              |
| `tare3 serve`                  | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                     |
| `tare3 app [path]`             | Open a directory as a project/thread in the running desktop app.                                                                 |
| `tare3 up`                     | Interactive setup for remote access (T3 Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `tare3 connect`                | Manage T3 Connect (`tare3 connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).                  |
| `tare3 status`                 | Show how other devices can reach this host (`--json`).                                                                           |
| `tare3 pair`                   | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                    |

## Background service and updates

| Command                  | Description                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tare3 service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `tare3 update [version]` | Update `tare3` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                                 |
| `tare3 install`          | Install this version as the `tare3` command. To install the background service, run `tare3 service install`.                                        |
| `tare3 uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.tare3/userdata` and `service.env`).                                     |

## Threads, projects, and workflows

| Command          | Description                                                                                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tare3 thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--local`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-t3-thread). |
| `tare3 project`  | Manage projects on the host (e.g. `tare3 project add <path> --track <folder>`).                                                                                                                                                                             |
| `tare3 workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                                      |

## Environments, auth, themes, and policy

| Command             | Description                                                                                                                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tare3 environment` | Name this environment on every device (`tare3 environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `tare3 auth`        | Manage pairing codes, sessions, and T3 Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                   |
| `tare3 theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                      |
| `tare3 policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                                  |

## Diagnostics and maintenance

| Command               | Description                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `tare3 doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `tare3 browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `tare3 browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `tare3 trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `tare3 triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the T3 triage playbook.                    |
| `tare3 feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
