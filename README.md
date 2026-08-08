<p align="center">
  <img src="apps/web/public/logo.png" alt="Coding Workflows logo" width="120" />
</p>

# Coding Workflows

Coding Workflows is a local-first visual orchestrator for [Codex](https://openai.com/codex/) skills. Connect skills into a directed acyclic graph, configure each step, and run the workflow in an isolated Git worktree.

Each step runs in a fresh Codex thread and gives a structured handover to its successors. Your repositories, workflow definitions, run history, and activity logs stay on your machine.

## Features

- Discover user, repository, admin, and system skills through Codex App Server.
- Build workflows visually with React Flow.
- Run independent branches in parallel and dependent steps in order.
- Use saved prompts or pause a run to enter a rich Markdown prompt.
- Select the Codex model and reasoning effort for each step.
- Stream messages, commands, and output into a live activity panel.
- Review command, file, permission, connector, and user-input requests in the browser.
- Keep every run in a retained Git branch and worktree.
- Pass compact, structured handovers between steps.
- Store workflow and run data locally in SQLite.

## Requirements

- macOS
- Node.js 22 or newer
- Git
- An installed and authenticated [`codex`](https://github.com/openai/codex) CLI with `codex app-server`
- Zed, if you want to use the **Open in Zed** action

## Getting started

```bash
git clone https://github.com/frapsMatheus/CodingWorkflow.git
cd CodingWorkflow
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. The local API listens on `127.0.0.1:8787`; Vite proxies API and WebSocket traffic to it.

## Using the app

1. Select a local Git repository.
2. Create a workflow.
3. Add skills to the canvas and connect them.
4. Select each step to configure its prompt mode, model, and reasoning effort.
5. Save and run the workflow from a committed Git ref.
6. Follow activity, answer requests, and enter any required runtime prompts in the run panel.

The primary checkout is not modified directly. A run starts from committed Git state in a retained worktree. Staged, unstaged, and non-ignored untracked changes in the primary checkout are not copied.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the web app and local server. |
| `npm run typecheck` | Type-check all workspaces. |
| `npm test` | Run all tests. |
| `npm run build` | Build all workspaces. |
| `npm run generate:codex` | Regenerate Codex App Server TypeScript bindings. |

Regenerate the bindings in `packages/contracts/src/generated` only when the supported Codex CLI protocol changes.

## Local data and privacy

By default, data is stored under:

```text
~/Library/Application Support/Coding Workflows/
├── coding-workflows.sqlite
└── workspaces/<repository>/<run-id>/
```

The SQLite database contains projects, workflow definitions, runs, activity logs, and pending requests. Set `CODING_WORKFLOWS_DATA_DIR` to use another location.

Ignored dependency and environment paths are linked into a run only when they match the explicit allowlist: `.env*`, `node_modules`, Python virtual environments, and local dependency stores. These absolute symlinks remain outside the Codex workspace writable root, so changes require explicit permission.

Deleting a run removes its database records and worktree. A branch created for the run is also removed. A branch that existed before the run is preserved. Dirty worktrees require an additional confirmation.

The backend binds to loopback only, validates browser origins and repository paths, and requires a per-launch token for API and WebSocket access.

Optional development settings are documented in [`.env.example`](.env.example).

## Architecture

```text
Vite + React + React Flow
          │ REST + WebSocket
          ▼
Fastify local service ── SQLite
    │             │
    │ stdio JSONL │ Git worktree
    ▼             ▼
Codex App Server  Retained run workspace
```

The browser never starts shell processes directly. The backend owns the Codex and Git processes.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening an issue or pull request.

## License

Coding Workflows is available under the [MIT License](LICENSE).
