# Claw for Obsidian

An AI agent plugin for Obsidian, powered by LLMs. Read, write, edit files, execute bash commands, search your vault, manage skills, and automate workflows — all from within Obsidian.

## Features

- **Chat Interface** — Conversational UI with streaming responses, message editing, and session management
- **Vault Tools** — Search notes by content/tags, explore vault structure, view backlinks — using Obsidian's metadata index
- **File Operations** — Read, write, and edit files with diff preview and confirmation
- **Bash Execution** — Run shell commands (desktop only) with smart confirmation and streaming output
- **Skills System** — Load custom skill files for specialized prompts; install from GitHub
- **Triggers & Automation** — Event-driven (vault open, file create/modify) and scheduled (cron, interval) task execution
- **Analytics Database** — SQLite-based tracking of note views, TODO completions, and activity patterns
- **Plugin Self-Management** — The `claw` tool lets the AI query analytics, manage skills, and control triggers
- **Multi-Model Support** — Switch between models from Anthropic, OpenAI, Google (Gemini), and Antigravity
- **Context Management** — Auto-include active note, `@[[note]]` references, image attachments, context compaction
- **Session Persistence** — Auto-save conversations, history search, rename, export to Markdown
- **Mobile Support** — Works on Obsidian Mobile (bash disabled, keyboard handling)

## Supported Providers

| Provider | Models |
|----------|--------|
| **Antigravity** | Gemini 2.5 Pro/Flash, Gemini 3 Flash/Pro, Claude Sonnet 4.5, GPT-OSS |
| **Anthropic** | Claude Opus 4.5, Sonnet 4.5/4, Haiku 4.5/3.5 |
| **OpenAI** | GPT-4o, GPT-4.1, o3, o3-mini |

## Installation

### Manual Install

1. Download `main.js`, `styles.css`, `manifest.json`, and `sql-wasm.wasm` from the [latest release](../../releases/latest)
2. Create folder `<vault>/.obsidian/plugins/claw/`
3. Copy all four files into that folder
4. Reload Obsidian and enable "Claw" in Settings → Community Plugins

### From Source

```bash
cd obsidian-claw
pnpm install
pnpm build
```

Then copy `main.js`, `styles.css`, `manifest.json`, and `sql-wasm.wasm` to your vault's plugin directory.

## Configuration

Open **Settings → Claw** to configure:

- **Provider** — Choose between Antigravity, Anthropic, or OpenAI
- **API Key** — Enter your API key (or log in via Antigravity OAuth)
- **Model** — Select the model to use (also switchable from chat input)
- **Bash** — Enable/disable, set confirmation mode (off/smart/always), timeout, blacklist
- **Tools** — Enable/disable individual tools (read, write, edit, bash, vault)
- **Skills** — View, create, and manage skill files
- **Triggers** — Create event-driven or scheduled automations; enable/disable per device
- **Auto-context** — Automatically include the active note in prompts

## Tools

| Tool | Description |
|------|-------------|
| **vault** | Search notes, list tags, view links/backlinks, folder structure, recent files |
| **read** | Read file contents with line numbers |
| **write** | Create or overwrite files |
| **edit** | Surgical text replacement (search/replace) |
| **bash** | Execute shell commands (desktop only) |
| **claw** | Plugin self-management: query analytics DB, manage skills & triggers |

## Usage

1. Open Claw from the ribbon icon or Command Palette (`Claw: Open Chat`)
2. Type your message (use `@` to reference notes, `/` for skills)
3. Press Enter to send

### Keyboard Shortcuts

- `Enter` — Send message
- `Shift+Enter` — New line
- `@` — Search and reference vault notes
- `/skill:name` — Invoke a skill

### Commands

- **Claw: Open Chat** — Open the chat panel
- **Claw: New Chat** — Start a new conversation
- **Claw: Send Selection to Agent** — Send selected text
- **Claw: Export Chat** — Export current chat to a Markdown note
- **Claw: Install Skill from GitHub** — Install a skill from a GitHub URL
- **Claw: List Triggers** — Show all configured triggers
- **Claw: Run Trigger Now** — Manually execute a trigger

## Debugging

To enable verbose debug logging, run in the Obsidian developer console (Ctrl/Cmd+Shift+I):

```javascript
localStorage.setItem("debug", "claw")
```

To disable: `localStorage.removeItem("debug")`

## Development

```bash
pnpm install
pnpm dev        # Watch mode (tailwind + esbuild)
```

## License

MIT
