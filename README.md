<div align="center">

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/media/hero-mobile-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/media/hero-mobile-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.webp">
  <img src="docs/media/hero-light.webp" width="100%" alt="PocketPigeon. Message Claude Code from your phone. It flies back with the answer. A pigeon sits in a denim pocket with an envelope, above an example chat about fixing a failing build.">
</picture>

<br>

**PocketPigeon lets you run Claude Code or Codex on your Mac by messaging a Telegram bot.**<br>
Ask from your phone, watch each step as it happens, and get the answer in the chat.

<br>

[**Get started**](#get-started) &nbsp;·&nbsp; [**Why PocketPigeon?**](#why-not-just-use-remote-control) &nbsp;·&nbsp; [**Commands**](#commands) &nbsp;·&nbsp; [**Security**](#read-this-before-you-install)

<sub>Free and open source &nbsp;·&nbsp; one file, no dependencies &nbsp;·&nbsp; Node 18 or later &nbsp;·&nbsp; macOS, with Windows and Linux in the foreground</sub>

</div>

<br>

## Your Mac is at your desk. You’re not.

You’re on the train when you remember the failing build. The repo, the tools and Claude Code are all on the Mac at home, and all you have is your phone.

**Send the bot a message.** Claude Code runs on your Mac, in your repos, with your setup. You see which commands it runs and which files it edits, then the answer arrives as a new message. Reply “now commit it” and it carries on in the same conversation.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/media/flight-mobile-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/media/flight-mobile-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/flight-dark.webp">
  <img src="docs/media/flight-light.webp" width="100%" alt="The same pigeon flies from your phone to Claude Code on your Mac, carrying your message in its denim pocket.">
</picture>

## What you get

<table>
<tr>
<td width="50%" valign="top">
<b>One chat, every repo</b><br>
Claude is told which repos are in your projects folder, so “in my-app, why is the build failing?” works. Use <code>/cwd my-app</code> to focus on one.
</td>
<td width="50%" valign="top">
<b>Progress you can follow</b><br>
One status message updates as Claude works. Queue more messages while it runs, or send <code>/stop</code>.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<b>Fresh starts after a break</b><br>
Come back to a long conversation after an hour and PocketPigeon starts a new one, carrying over your last three exchanges. <code>/back</code> undoes it.
</td>
<td width="50%" valign="top">
<b>Pick it up at your desk</b><br>
Conversations are ordinary Claude Code sessions. Get the ID from <code>/status</code> and run <code>claude --resume &lt;id&gt;</code> in the same folder.
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<b>Claude Code or Codex</b><br>
Send <code>/agent codex</code> to hand the chat to OpenAI’s <a href="https://github.com/openai/codex">Codex CLI</a>, and <code>/agent claude</code> to switch back. Each agent keeps its own model and effort, and <code>/back</code> returns to the conversation you left.
</td>
</tr>
</table>

## Why not just use Remote Control?

Claude Code already has good ways to work from your phone. **PocketPigeon is for when you want your Mac to answer at any time, without leaving a Claude session open.**

| | PocketPigeon | [Remote Control](https://code.claude.com/docs/en/remote-control) | [Cloud sessions](https://code.claude.com/docs/en/claude-code-on-the-web) |
|---|---|---|---|
| **Runs on** | Your Mac | Your Mac | Ubuntu cloud VM |
| **Xcode, simulators, local databases** | Yes | Yes | No |
| **Needs running** | Background service | Open session or server | Nothing |
| **If your Mac goes offline** | Keeps retrying | Server stops in ~10 min | Not affected |
| **Claude usage** | Plan limits | Plan limits | Plan limits |

**Why you might prefer PocketPigeon**

- **There’s no session to lose.** Each message starts Claude, picks up your conversation and exits. Restart your Mac, log in, and the same chat carries on.
- **It runs your real tests.** Claude works in the folders you use, with your tools, your local services and your uncommitted changes.
- **It doesn’t cost extra.** PocketPigeon is free, and when Claude Code is signed in with your Claude plan, its runs [count towards the same limits](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan).
- **It avoids reloading long chats.** After a break, it starts fresh with your last three exchanges instead of processing the whole conversation again.
- **It lives where you already chat.** Use Telegram on any phone or computer, with one chat for all your repos.
- **You can change it.** The whole bot is one file you can read and edit.

**When something else fits better**

- **Remote Control** lets you approve actions from your phone, send photos and files, and steer a session that’s already open on your Mac.
- **Cloud sessions** keep working when your Mac is off.
- **Anthropic’s [Telegram channel](https://code.claude.com/docs/en/channels)**, a research preview, sends messages into a session you keep open.

<sub>Compared with Claude’s documentation in December 2026, using the default cloud environment.</sub>

## Read this before you install

> [!WARNING]
> Anyone who controls an allowed Telegram account can run commands on your Mac. Turn on two-step verification in Telegram, and only add your own user ID to `ALLOWED_USER_IDS`.

- **Only listed users get through.** Messages from anyone else are ignored. Use the bot in a private chat: in a group, everyone can read its replies.
- **Nobody can approve actions mid-task.** By default, Claude Code’s `auto` permission mode runs routine actions and blocks risky ones. Set `CLAUDE_PERMISSION_MODE=plan` if you want Claude to read and plan without changing anything.
- **Codex works inside its sandbox.** Its default, `workspace-write`, lets it change files in the working folder but blocks network access, so commands such as `git push` fail. `plan` mode makes it read-only. Set `CODEX_SANDBOX` to change this.
- **No open ports.** Your Mac asks Telegram for new messages, so nothing on it is exposed to the internet.
- **Your messages pass through Telegram.** Bot chats are not end-to-end encrypted, so don’t send passwords or keys. Claude Code sends your prompts and the code it reads to Anthropic, and Codex sends them to OpenAI, as they do in your terminal.
- **Your settings stay on your Mac.** The bot token, chat state and logs are in the PocketPigeon folder and excluded from git. The token is also removed from the environment Claude runs in.

## Get started

You need a Mac, [Node.js](https://nodejs.org) 18 or later, and [Claude Code](https://code.claude.com/docs) installed and signed in. For Codex, also install [Codex](https://github.com/openai/codex) and sign in with `codex login`.

**1 · Create a bot.** In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot` and copy the token. Want the pigeon as its profile picture? Send `/setuserpic` and upload [bot-avatar.png](docs/media/bot-avatar.png).

**2 · Download PocketPigeon.**

```bash
git clone https://github.com/Brendan-Lim/PocketPigeon.git
cd PocketPigeon
cp .env.example .env
chmod 600 .env
```

Open `.env` and set `TELEGRAM_BOT_TOKEN`. If your repos aren’t in `~/Documents`, change `PROJECT_ROOTS` too.

**3 · Allow yourself.** Run `npm start` and message your bot. It replies with your Telegram user ID. Put that in `ALLOWED_USER_IDS`, then press <kbd>Ctrl</kbd><kbd>C</kbd> to stop the bot.

**4 · Keep it running.**

```bash
./service.sh install
```

The bot now starts when you log in and restarts if it crashes. Send `/help` to check that it’s there.

> [!NOTE]
> Your Mac must be awake and online. The service prevents idle sleep, but closing the lid on battery still puts a MacBook to sleep.

<details>
<summary><strong>Manage the background service</strong></summary>

<br>

```bash
./service.sh restart     # after changing .env or updating
./service.sh uninstall   # stop it and remove it from login
tail -f logs/bot.log     # see what it is doing
```

</details>

<details>
<summary><strong>Windows or Linux</strong></summary>

<br>

The bot itself runs anywhere Node does. Follow steps 1 to 3, then keep `npm start` running in a terminal. The background service is for macOS only for now. On Windows, the `chmod` step isn’t needed.

Windows support is new and hasn’t been tested on a Windows PC yet. If something breaks, please open an issue.

</details>

## Commands

Any other message goes to Claude, including slash commands such as `/compact` and your own skills.

| Command | What it does |
|---|---|
| `/new` | Start a fresh conversation |
| `/back` | Return to the one before the last fresh start |
| `/stop` | Cancel the running task and the queue |
| `/status` | Show the folder, session ID, queue and settings |
| `/repos` | List your repos |
| `/cwd <name or path>` | Focus on one repo or folder |
| `/home` | Go back to all repos |
| `/agent claude\|codex` | Choose which coding agent answers |
| `/model`, `/effort` | Choose the model and how hard it thinks |
| `/autonew on\|off\|<minutes>` | Control automatic fresh starts |
| `/account` | List Claude accounts, or switch between them |
| `/help` | Explain all of this in the chat |

<details>
<summary><strong>Settings in <code>.env</code></strong></summary>

<br>

| Setting | Default | What it does |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | required | The token from @BotFather |
| `ALLOWED_USER_IDS` | empty | Who can use the bot, separated by commas |
| `PROJECT_ROOTS` | `~/Documents` | Where your repos are, separated by commas |
| `CLAUDE_PERMISSION_MODE` | `auto` | `auto`, `acceptEdits`, `plan` or `bypassPermissions` |
| `CLAUDE_MODEL`, `CLAUDE_EFFORT` | Claude Code’s own | Defaults for every chat |
| `DEFAULT_AGENT` | `claude` | `claude` or `codex` for new chats |
| `CODEX_MODEL`, `CODEX_EFFORT` | Codex’s own | Defaults for chats that use Codex |
| `CODEX_SANDBOX` | follows the permission mode | `read-only`, `workspace-write` or `danger-full-access` |
| `CLAUDE_TIMEOUT_MIN` | `60` | Stop a task after this many minutes |
| `AUTO_NEW_IDLE_MIN` | `60` | Idle minutes before a fresh start; `0` turns it off |
| `AUTO_NEW_MIN_TOKENS` | `100000` | Only start fresh if the conversation is at least this long |

[.env.example](.env.example) lists the rest.

</details>

## How it works

**Each message is one `claude -p` run (or `codex exec` with Codex) that resumes your conversation.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "rankSpacing": 24, "nodeSpacing": 24}}}%%
flowchart TD
    A["Your Telegram message"] --> B{"Allowed user?"}
    B -->|No| C["Ignored"]
    B -->|Yes| D{"Long conversation,<br/>idle for an hour?<br/>(Claude Code only)"}
    D -->|No| E["Resume it"]
    D -->|Yes| F["Start fresh with the<br/>last three exchanges"]
    E --> G["Claude Code or Codex runs on your Mac"]
    F --> G
    G --> H["Live status, then the answer"]
```

Why start fresh? Claude resends the whole conversation with every step. While you’re active, most of that comes from a cache at a lower cost. After about an hour the cache expires, and the next message has to process everything again. In the long conversation that prompted this feature, one message after a five-hour break reprocessed about 359,000 tokens; a quick follow-up needed about 750.

The whole bot is in [bot.mjs](bot.mjs).

## What’s next

- Photos and files. PocketPigeon reads text only for now.
- A background service for Linux and Windows. The included one uses macOS `launchd`.
- Fresh starts after a break for Codex. They only work with Claude Code for now.

## Licence

[MIT](LICENSE). Built with AI coding assistance.

PocketPigeon is an independent project. It is not affiliated with or endorsed by Anthropic, OpenAI or Telegram.

<br>

<div align="center">
<img src="docs/media/pigeon-courier.svg" width="110" alt="">
<br>
<sub>It flies back with the answer.</sub>
<br>
<sub>Built by <a href="https://github.com/Brendan-Lim">Brendan Lim</a></sub>
</div>
