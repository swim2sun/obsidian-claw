# Pi Agent for Obsidian

An AI coding agent plugin for Obsidian, powered by LLMs. Read, write, edit files, execute bash commands, search your vault, and use skills — all from within Obsidian.

## Features

- **Chat Interface** — Conversational UI with streaming responses, message editing, and session management
- **Vault Tools** — Search notes by content/tags, explore vault structure, view backlinks — using Obsidian's metadata index
- **File Operations** — Read, write, and edit files with diff preview and confirmation
- **Bash Execution** — Run shell commands (desktop only) with smart confirmation and streaming output
- **Skills System** — Load custom skill files for specialized prompts; install from GitHub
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

1. Download `main.js`, `styles.css`, and `manifest.json` from the [latest release](../../releases/latest)
2. Create folder `<vault>/.obsidian/plugins/pi-agent/`
3. Copy the three files into that folder
4. Reload Obsidian and enable "Pi Agent" in Settings → Community Plugins

### From Source

```bash
cd obsidian-pi-agent
pnpm install
pnpm build
```

Then copy `main.js`, `styles.css`, and `manifest.json` to your vault's plugin directory.

## Configuration

Open **Settings → Pi Agent** to configure:

- **Provider** — Choose between Antigravity, Anthropic, or OpenAI
- **API Key** — Enter your API key (or log in via Antigravity OAuth)
- **Model** — Select the model to use (also switchable from chat input)
- **Bash** — Enable/disable, set confirmation mode (off/smart/always), timeout, blacklist
- **Tools** — Enable/disable individual tools
- **Auto-context** — Automatically include the active note in prompts

## Usage

1. Open Pi Agent from the ribbon icon or Command Palette (`Pi Agent: Open Chat`)
2. Type your message (use `@` to reference notes, `/` for skills)
3. Press Enter to send

### Keyboard Shortcuts

- `Enter` — Send message
- `Shift+Enter` — New line
- `@` — Search and reference vault notes
- `/skill:name` — Invoke a skill

### Commands

- **Pi Agent: Open Chat** — Open the chat panel
- **Pi Agent: New Chat** — Start a new conversation
- **Pi Agent: Send Selection to Agent** — Send selected text
- **Pi Agent: Export Chat** — Export current chat to a Markdown note
- **Pi Agent: Install Skill from GitHub** — Install a skill from a GitHub URL

## Development

```bash
pnpm install
pnpm dev        # Watch mode (tailwind + esbuild)
```

## License

MIT
