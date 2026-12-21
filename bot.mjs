#!/usr/bin/env node
// PocketPigeon: a Telegram <-> Claude Code (or Codex) bridge. Send a message to your bot, the agent
// runs it on this machine, and the reply comes back to the chat. No dependencies; Node 18+.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(HERE, '.env'));

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
if (!TOKEN) {
  console.error('TELEGRAM_BOT_TOKEN is missing. Copy .env.example to .env and fill it in.');
  process.exit(1);
}
const ALLOWED = new Set(splitList(process.env.ALLOWED_USER_IDS));
// Folders to search for repos (/repos, /cwd <name>). The first one is the default working folder.
const PROJECT_ROOTS = splitList(process.env.PROJECT_ROOTS || '~/Documents').map(expandHome).map(realDir);
const DEFAULT_CWD = realDir(expandHome(process.env.CLAUDE_CWD || PROJECT_ROOTS[0] || os.homedir()));
const ADD_DIRS = splitList(process.env.CLAUDE_ADD_DIRS).map(expandHome);
const PERMISSION_MODE = process.env.CLAUDE_PERMISSION_MODE || 'auto';
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || '';
const CLAUDE_EFFORT = process.env.CLAUDE_EFFORT || '';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Codex (OpenAI's coding agent CLI), chosen per chat with /agent. Uses its own login and ~/.codex config.
const CODEX_BIN = process.env.CODEX_BIN || 'codex';
const CODEX_MODEL = process.env.CODEX_MODEL || '';
const CODEX_EFFORT = process.env.CODEX_EFFORT || '';
// read-only, workspace-write or danger-full-access. By default it follows CLAUDE_PERMISSION_MODE.
const CODEX_SANDBOX =
  process.env.CODEX_SANDBOX ||
  { plan: 'read-only', bypassPermissions: 'danger-full-access' }[process.env.CLAUDE_PERMISSION_MODE] ||
  'workspace-write';
const AGENTS = { claude: 'Claude Code', codex: 'Codex' };
const DEFAULT_AGENT = AGENTS[process.env.DEFAULT_AGENT] ? process.env.DEFAULT_AGENT : 'claude';
// Extra Claude accounts: one config folder each (the layout the VS Code multi-account extension uses).
const ACCOUNTS_DIR = expandHome(process.env.ACCOUNTS_DIR || '~/.claude-accounts');
// Optional names to show instead of the defaults, e.g. ACCOUNT_NAMES=default:personal,acme:work
const ACCOUNT_NAMES = Object.fromEntries(
  splitList(process.env.ACCOUNT_NAMES).map((pair) => pair.split(':').map((s) => s.trim())),
);
// Auto-new: after a long break Claude's prompt cache (about an hour) has expired, so the next message
// would reprocess the whole conversation. Past both limits the bridge starts a fresh one instead.
const AUTO_NEW_IDLE_MIN = Number(process.env.AUTO_NEW_IDLE_MIN || 60); // 0 turns it off by default
const AUTO_NEW_MIN_TOKENS = Number(process.env.AUTO_NEW_MIN_TOKENS || 100_000);
const LIMIT_TEXT = /usage limit|hit your (\w+ )?limit|limit reached|out of extra usage|rate.?limit/i;
const TIMEOUT_MS = Number(process.env.CLAUDE_TIMEOUT_MIN || 60) * 60_000;
// Added to the system prompt (Claude) or developer instructions (Codex) of every run.
const SYSTEM_NOTE =
  process.env.CLAUDE_APPEND_SYSTEM_PROMPT ??
  'The user is prompting you from Telegram on their phone and cannot see your tool calls. ' +
    'End with a short, self-contained reply in plain text: say what you did and what they need to know. ' +
    'No tables or wide code blocks. You cannot ask permission mid-task, so state any action you did not take.';
const API = `${process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${TOKEN}`;
const STATE_FILE = path.join(HERE, 'state.json');
const MAX_MSG = 4000; // Telegram's limit is 4096

const PERMISSION_TEXT = {
  auto: 'auto: routine actions run, risky ones are blocked and Claude tells you what it skipped',
  acceptEdits: 'acceptEdits: file edits run, shell commands are refused',
  plan: 'plan: Claude only reads and plans, nothing is changed',
  bypassPermissions: 'bypassPermissions: everything runs without checks',
};

const help = (st) => `🤖 ${AGENTS[agentOf(st)]} on your computer, from Telegram

HOW IT WORKS
Send any message and ${AGENTS[agentOf(st)]} runs it on your computer. A status message shows what it is doing (🔧 tools, 💬 notes), then the answer arrives as a new message. Very long answers come as a file.
Your next message continues the same conversation, so "now commit it" works. The conversation survives restarts.

WHERE IT WORKS
Right now: ${st.cwd.replace(os.homedir(), '~')}
From ${DEFAULT_CWD.replace(os.homedir(), '~')} it can reach every repo inside. Just name it:
• "in my-app, why is the build failing?"
• "what changed in api-server this week?"
• "update the README in website"
To focus on one repo instead, use /cwd.

COMMANDS
/repos – numbered list of your repos
/repos <text> – only repos matching the text, e.g. /repos api
/cwd <name or number> – focus on one repo, e.g. /cwd my-app or /cwd 3
/cwd <path> – any folder, e.g. /cwd ~/Desktop
/home – back to all repos (${DEFAULT_CWD.replace(os.homedir(), '~')})
/new – fresh conversation in the same folder
/back – return to the conversation before the last /new or automatic fresh start
/autonew on|off|<minutes> – start fresh by itself when you return to a long conversation after a break (now: ${autoNewText(st)})
/agent <claude|codex> – which coding agent answers (now: ${agentOf(st)})
/effort <level|default> – how hard it thinks; kept until you change it (now: ${effortOf(st) || 'default'})
/model <name|default> – which model; kept until you change it (now: ${modelOf(st) || 'default'})
/stop – cancel the running task and anything queued
/status – folder, session, queue, account, model, effort, permission mode
/help – this message
/agent, /cwd, /home and /new start a fresh conversation. Any other /command (like a skill) goes to the agent.

CLAUDE ACCOUNTS
In use: ${accountOf(st).name}
/account – list accounts with email and usage (5-hour and weekly)
/account <name> – switch, e.g. ${listAccounts().map((a) => `/account ${a.name}`).join(' or ')}
Switching keeps the same conversation if the accounts share their projects folder.

GOOD TO KNOW
• Messages sent while a task runs are queued and run in order.
• Nobody can approve actions mid-task. ${permissionText(st)}.
• Tasks stop after ${Math.round(TIMEOUT_MS / 60_000)} minutes.
• Text only: photos and files are not read yet.
• To continue at your desk, get the session id from /status and run "${resumeCommand(st)}" in the same folder.
• The computer must be awake and online. Closing a laptop lid on battery puts it to sleep.
• Only your Telegram account can use this bot. Messages from anyone else are ignored.`;

// ---- per-chat state, kept across restarts: { [chatId]: { cwd, sessionId } } ----
let state = {};
try {
  state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
} catch {}
const saveState = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
const chatState = (id) => (state[id] ??= { cwd: DEFAULT_CWD, sessionId: null });

// ---- which agent a chat uses. The session id belongs to that agent. Claude's model and effort stay in
// st.model / st.effort; Codex's are kept apart in st.codex, since their model names differ. ----
const agentOf = (st) => (AGENTS[st.agent] ? st.agent : DEFAULT_AGENT);
const prefsOf = (st) => (agentOf(st) === 'codex' ? (st.codex ??= {}) : st);
const modelOf = (st) => prefsOf(st).model || (agentOf(st) === 'codex' ? CODEX_MODEL : CLAUDE_MODEL);
const effortOf = (st) => prefsOf(st).effort || (agentOf(st) === 'codex' ? CODEX_EFFORT : CLAUDE_EFFORT);
const resumeCommand = (st) => (agentOf(st) === 'codex' ? `${CODEX_BIN} resume <id>` : 'claude --resume <id>');
const permissionText = (st) =>
  agentOf(st) === 'codex'
    ? `Codex sandbox: ${CODEX_SANDBOX}`
    : `Mode: ${PERMISSION_TEXT[PERMISSION_MODE] ?? PERMISSION_MODE}`;

// ---- in-memory job state: { [chatId]: { busy, child, stopped, queue } } ----
const jobs = {};
const jobOf = (id) => (jobs[id] ??= { busy: false, child: null, stopped: false, queue: [] });

// ---------------------------------------------------------------- Telegram API
async function tg(method, body, attempt = 0) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
  if (data.ok) return data.result;
  if (data.error_code === 429 && attempt < 3) {
    await sleep((data.parameters?.retry_after ?? 2) * 1000);
    return tg(method, body, attempt + 1);
  }
  throw new Error(`${method}: ${data.description}`);
}

const send = (chatId, text) => tg('sendMessage', { chat_id: chatId, text: text.slice(0, 4096) });

async function sendDocument(chatId, filename, content, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption.slice(0, 1000));
  form.append('document', new Blob([content], { type: 'text/markdown' }), filename);
  const res = await fetch(`${API}/sendDocument`, { method: 'POST', body: form });
  const data = await res.json();
  if (!data.ok) throw new Error(`sendDocument: ${data.description}`);
}

async function sendLong(chatId, text) {
  text = text.trim() || '(empty reply)';
  const parts = chunk(text, MAX_MSG);
  if (parts.length > 5) {
    const caption = `Long reply (${text.length} characters), attached as a file. It starts:\n\n${text.slice(0, 700)}…`;
    return sendDocument(chatId, 'reply.md', text, caption);
  }
  for (const [i, part] of parts.entries()) {
    await send(chatId, parts.length > 1 ? `${part}\n\n(${i + 1}/${parts.length})` : part);
  }
}

// ---------------------------------------------------------------- messages
async function handle(msg) {
  if (!msg) return;
  const chatId = msg.chat.id;
  const userId = String(msg.from?.id ?? '');

  if (!ALLOWED.has(userId)) {
    console.log(`Ignored message from user ${userId} (@${msg.from?.username ?? '?'})`);
    if (ALLOWED.size === 0) {
      await send(
        chatId,
        `This bridge is not set up yet.\nYour Telegram user id is ${userId}.\n` +
          `Put ALLOWED_USER_IDS=${userId} in .env and restart the bot.`,
      );
    }
    return;
  }

  const text = (msg.text ?? msg.caption ?? '').trim();
  if (!text) return send(chatId, 'I only handle text messages for now.');

  const cmd = text.split(/\s+/)[0].replace(/@\w+$/, '').toLowerCase();
  const arg = text.slice(text.split(/\s+/)[0].length).trim();
  const st = chatState(chatId);
  const job = jobOf(chatId);

  switch (cmd) {
    case '/start':
    case '/help':
      return send(chatId, help(st));

    case '/new':
      if (job.busy) return send(chatId, 'A task is running. Send /stop first.');
      startFresh(st);
      return send(chatId, `Fresh conversation. Folder: ${st.cwd}${st.previous ? '\n/back returns to the previous one.' : ''}`);

    case '/back': {
      if (job.busy) return send(chatId, 'A task is running. Send /stop first.');
      const prev = st.previous;
      if (!prev) return send(chatId, 'There is no previous conversation to go back to.');
      const prevAgent = AGENTS[prev.agent] ? prev.agent : 'claude';
      if (prevAgent === 'claude' && !transcriptPath(prev.sessionId, accountOf(st))) {
        return send(chatId, 'The previous conversation is not available on this account.');
      }
      st.previous = st.sessionId ? { sessionId: st.sessionId, cwd: st.cwd, agent: agentOf(st) } : null;
      st.sessionId = prev.sessionId;
      st.cwd = prev.cwd;
      st.agent = prevAgent;
      st.keepSession = prev.sessionId; // asked for by name, so auto-new leaves it alone for one message
      saveState();
      return send(chatId, `Back in the previous ${AGENTS[prevAgent]} conversation. Folder: ${st.cwd}\nYour next message continues it.`);
    }

    case '/agent': {
      const name = arg.toLowerCase();
      if (!name) return send(chatId, `Agent: ${AGENTS[agentOf(st)]}\nSwitch with ${Object.keys(AGENTS).map((a) => `/agent ${a}`).join(' or ')}`);
      if (!AGENTS[name]) return send(chatId, `Use one of: ${Object.keys(AGENTS).join(', ')}.`);
      if (name === agentOf(st)) return send(chatId, `Already using ${AGENTS[name]}.`);
      if (job.busy) return send(chatId, 'A task is running. Send /stop first.');
      startFresh(st);
      st.agent = name;
      saveState();
      return send(chatId, `Now using ${AGENTS[name]}, in a fresh conversation. Folder: ${st.cwd}\n/back returns to the previous one.`);
    }

    case '/autonew': {
      const v = arg.toLowerCase();
      if (v === 'on') st.autoNewMin = AUTO_NEW_IDLE_MIN || 60;
      else if (v === 'off') st.autoNewMin = 0;
      else if (/^\d{1,5}$/.test(v) && Number(v) > 0) st.autoNewMin = Number(v);
      else return send(chatId, `Auto-new: ${autoNewText(st)}\nUse /autonew on, /autonew off or /autonew <minutes>.`);
      saveState();
      return send(chatId, `Auto-new: ${autoNewText(st)}.`);
    }

    case '/stop':
      if (!job.busy) return send(chatId, 'Nothing is running.');
      job.queue.length = 0;
      job.stopped = true;
      killChild(job.child);
      return send(chatId, 'Stopping…');

    case '/status':
      return send(
        chatId,
        [
          `Folder: ${st.cwd}`,
          `Agent: ${AGENTS[agentOf(st)]}`,
          `Session: ${st.sessionId ?? 'none (next message starts one)'}`,
          `Running: ${job.busy ? `yes, ${job.queue.length} queued` : 'no'}`,
          agentOf(st) === 'claude' ? `Account: ${accountLine(accountOf(st))}` : null,
          `Auto-new: ${agentOf(st) === 'claude' ? autoNewText(st) : 'Claude Code only'}`,
          `Model: ${modelOf(st) || `${AGENTS[agentOf(st)]} default`}`,
          `Effort: ${effortOf(st) || `${AGENTS[agentOf(st)]} default`}`,
          agentOf(st) === 'claude' ? `Permission mode: ${PERMISSION_MODE}` : `Sandbox: ${CODEX_SANDBOX}`,
        ]
          .filter(Boolean)
          .join('\n'),
      );

    case '/accounts':
    case '/account': {
      const accounts = listAccounts();
      const current = accountOf(st);
      if (!arg) {
        const lines = accounts.map((a) => `${a.id === current.id ? '▶' : '•'} ${accountLine(a)}`);
        const others = accounts.filter((a) => a.id !== current.id).map((a) => `/account ${a.name}`);
        return send(
          chatId,
          `Claude accounts (▶ in use):\n${lines.join('\n')}\n\n` +
            (others.length ? `Switch: ${others.join(' or ')}\n` : '') +
            'Usage is as of the last message that account ran.',
        );
      }
      if (job.busy) return send(chatId, 'A task is running. Send /stop first, or switch after it finishes.');
      const found = findAccount(arg, accounts);
      if (found.error) return send(chatId, found.error);
      if (found.account.id === current.id) return send(chatId, `Already using ${accountLine(current)}.`);
      const kept = useAccount(st, found.account);
      return send(
        chatId,
        `Now using ${accountLine(found.account)}.\n` +
          (kept ? 'Your conversation carries on.' : 'This account does not share chat history, so this is a fresh conversation.'),
      );
    }

    // Each message is a new agent run, so the agent's own /effort and /model would only last one
    // message. The bridge keeps them per chat (and per agent) and passes them to every run instead.
    case '/effort': {
      const level = arg.toLowerCase();
      const codex = agentOf(st) === 'codex';
      const choices = codex ? 'low | medium | high | xhigh | … (what your model supports)' : EFFORTS.join(' | ');
      const now = () => effortOf(st) || `${AGENTS[agentOf(st)]} default`;
      if (!level) return send(chatId, `Effort: ${now()}\nSet it with /effort ${choices} | default`);
      const valid = codex ? /^[a-z]+$/.test(level) : EFFORTS.includes(level);
      if (level !== 'default' && !valid) return send(chatId, `Use one of: ${choices}, default.`);
      prefsOf(st).effort = level === 'default' ? null : level;
      saveState();
      return send(chatId, `Effort: ${now()}. Applies from your next message and stays until you change it.`);
    }

    case '/model': {
      const now = () => modelOf(st) || `${AGENTS[agentOf(st)]} default`;
      const examples = agentOf(st) === 'codex' ? '<model name from codex>' : 'opus | sonnet | haiku | fable | <full model id>';
      if (!arg) return send(chatId, `Model: ${now()}\nSet it with /model ${examples} | default`);
      if (!/^[\w.:\-[\]]+$/.test(arg)) return send(chatId, 'That does not look like a model name.');
      prefsOf(st).model = arg.toLowerCase() === 'default' ? null : arg;
      saveState();
      return send(chatId, `Model: ${now()}. Applies from your next message and stays until you change it.`);
    }

    case '/repos': {
      const all = findRepos();
      if (!all.length) return send(chatId, `No git repos found under ${PROJECT_ROOTS.join(', ')}.`);
      // "/repos" collapses big folders of repos; "/repos <text>" lists every repo matching the text.
      const items = arg
        ? all.filter((r) => displayRepo(r).toLowerCase().includes(arg.toLowerCase())).map((dir) => ({ dir, label: displayRepo(dir) }))
        : groupRepos(all, displayRepo);
      if (!items.length) return send(chatId, `No repo matches "${arg}".`);
      job.lastRepos = items.map((it) => it.dir).filter(Boolean);
      let n = 0;
      const lines = items.map((it) => (it.dir ? `${++n}. ${it.label}` : `• ${it.label}: /repos ${it.group}`));
      return sendLong(chatId, `${lines.join('\n')}\n\n/cwd <number or name> focuses on one, /home goes back to all.`);
    }

    case '/home':
    case '/cwd': {
      if (cmd === '/cwd' && !arg) return send(chatId, `Folder: ${st.cwd}\n/repos lists repos, /home goes back to all.`);
      if (job.busy) return send(chatId, 'A task is running. Send /stop first.');
      const found = cmd === '/home' ? { dir: DEFAULT_CWD } : resolveFolder(arg, st.cwd, job.lastRepos);
      if (found.error) return send(chatId, found.error);
      st.cwd = found.dir;
      st.sessionId = null;
      saveState();
      return send(chatId, `Folder: ${found.dir}\nStarted a fresh conversation.`);
    }

    default: // anything else, including other /commands, goes to the agent
      job.queue.push(text);
      if (job.busy) return send(chatId, `Queued (${job.queue.length} waiting). /stop cancels everything.`);
      return drain(chatId);
  }
}

async function drain(chatId) {
  const job = jobOf(chatId);
  if (job.busy) return;
  job.busy = true;
  try {
    while (job.queue.length) {
      const prompt = job.queue.shift();
      try {
        await runPrompt(chatId, prompt);
      } catch (err) {
        console.error(err);
        await send(chatId, `Bridge error: ${err.message}`).catch(() => {});
      }
    }
  } finally {
    job.busy = false;
  }
}

// ---------------------------------------------------------------- Claude
// Runs one message, starting a fresh conversation first if auto-new applies.
async function runPrompt(chatId, prompt) {
  const st = chatState(chatId);
  const job = jobOf(chatId);
  const acct = accountOf(st);
  const run = await runAgent(chatId, (await autoNew(chatId, st, prompt)) + prompt, acct);
  if (!run.limited || job.stopped) return;
  if (agentOf(st) === 'claude') markLimited(acct.id, run.resetsAt);
  const who = agentOf(st) === 'claude' ? acct.name : 'Codex';
  await send(chatId, `⛔ ${who} hit its usage limit${run.resetsAt ? ` (resets ${fmtTime(run.resetsAt)})` : ''}. Send your message again after it resets.`);
}

// ---- auto-new ----
const autoNewMin = (st) => st.autoNewMin ?? AUTO_NEW_IDLE_MIN;
const autoNewText = (st) =>
  autoNewMin(st) ? `on, after ${autoNewMin(st)} min away if the conversation is over ${kTokens(AUTO_NEW_MIN_TOKENS)}` : 'off';
const kTokens = (n) => `${Math.round(n / 1000)}k tokens`;

function startFresh(st) {
  if (st.sessionId) st.previous = { sessionId: st.sessionId, cwd: st.cwd, agent: agentOf(st) };
  st.sessionId = null;
  delete st.keepSession;
  saveState();
}

// Starts a fresh conversation if this one is long and has been idle. Returns a note to put before the
// user's message, with the last few exchanges, or '' to carry on as normal.
async function autoNew(chatId, st, prompt) {
  if (!st.sessionId || !autoNewMin(st) || agentOf(st) !== 'claude') return ''; // reads Claude's transcripts
  if (prompt.startsWith('/')) return ''; // commands like /compact are about the current conversation
  if (st.keepSession === st.sessionId) {
    delete st.keepSession;
    saveState();
    return '';
  }
  let file, old;
  try {
    file = transcriptPath(st.sessionId, accountOf(st));
    old = file && readTranscript(file);
  } catch (err) {
    console.error('auto-new:', err.message);
  }
  if (!old?.lastReplyAt || old.tokens < AUTO_NEW_MIN_TOKENS) return '';
  const idle = Date.now() - old.lastReplyAt;
  if (idle < autoNewMin(st) * 60_000) return '';

  startFresh(st);
  const away = idle < 2 * 3_600_000 ? `${Math.round(idle / 60_000)} min` : `${Math.round(idle / 3_600_000)} hours`;
  await send(
    chatId,
    `🌱 Started a fresh conversation: the last one was idle for ${away} and had grown to about ${kTokens(old.tokens)}.\n` +
      'Claude gets your last few messages from it. /back returns to the full conversation.',
  ).catch(() => {});
  const recent = old.turns
    .slice(-3)
    .map((t) => `User: ${clip(t.user, 1500)}\n\nClaude: ${clip(t.reply || '(no reply)', 3000)}`)
    .join('\n\n---\n\n');
  return (
    `${NOTE_OPEN}\nThis continues an earlier conversation that was closed after ${away} idle, to save usage. ` +
    'Its last exchanges are below, for background only: do not redo that work. ' +
    `If the new message needs older details, search the full transcript (large JSONL, do not read it whole): ${file}\n\n` +
    `${recent}\n${NOTE_CLOSE}\n\n`
  );
}

const NOTE_OPEN = '<bridge-handoff>';
const NOTE_CLOSE = '</bridge-handoff>';
const clip = (s, max) => (s.length > max ? `${s.slice(0, max)}… [cut]` : s);

// Conversations are saved as <config>/projects/<folder>/<session id>.jsonl.
function transcriptPath(sessionId, acct) {
  const projects = path.join(acct.dir ?? path.join(os.homedir(), '.claude'), 'projects');
  let folders = [];
  try {
    folders = fs.readdirSync(projects);
  } catch {}
  return folders.map((f) => path.join(projects, f, `${sessionId}.jsonl`)).find((f) => fs.existsSync(f)) ?? null;
}

// Last reply time, context size at that reply, and the user/Claude exchanges. Replies made in VS Code count too.
function readTranscript(file) {
  const out = { lastReplyAt: 0, tokens: 0, turns: [] };
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!/"type":"(user|assistant|system)"/.test(line)) continue;
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    if (d.isSidechain) continue;
    if (d.type === 'system' && d.subtype === 'compact_boundary') out.tokens = 0; // known again after the next reply
    if (!d.message || d.isMeta || d.isCompactSummary) continue;
    const content = d.message.content;
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? []);
    const texts = blocks.filter((b) => b.type === 'text').map((b) => b.text.trim());
    if (d.type === 'user') {
      if (blocks.some((b) => b.type === 'tool_result')) continue;
      const text = texts
        .map((t) => (t.startsWith(NOTE_OPEN) && t.includes(NOTE_CLOSE) ? t.slice(t.lastIndexOf(NOTE_CLOSE) + NOTE_CLOSE.length).trim() : t))
        .filter((t) => t && !/^<(ide_|system-reminder|command-|local-command|task-notification)/.test(t))
        .join('\n');
      if (text) out.turns.push({ user: text, reply: '' });
    } else if (d.type === 'assistant' && d.message.model !== '<synthetic>') {
      const u = d.message.usage;
      if (u) out.tokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      out.lastReplyAt = Date.parse(d.timestamp) || out.lastReplyAt;
      const text = texts.filter(Boolean).join('\n');
      if (text && out.turns.length) out.turns.at(-1).reply = text; // keeps the final text of the turn
    }
  }
  return out;
}

// One agent run (Claude Code or Codex). Returns { limited, resetsAt } so runPrompt can say when to try again.
async function runAgent(chatId, prompt, acct) {
  const st = chatState(chatId);
  const job = jobOf(chatId);
  const agent = agentOf(st);
  const multi = agent === 'claude' && listAccounts().length > 1;
  job.stopped = false;
  const started = Date.now();
  const log = [];
  let finished = false;
  let editTimer = null;
  let lastEdit = 0;

  const on = multi ? ` · ${acct.name}` : agent === 'codex' ? ' · Codex' : '';
  const status = await send(chatId, `⏳ Working…${on}`);
  const render = (head) => [head, ...log.slice(-8)].join('\n').slice(0, 4096);
  const editStatus = (text) =>
    tg('editMessageText', { chat_id: chatId, message_id: status.message_id, text }).catch(() => {});
  const scheduleEdit = () => {
    if (editTimer || finished) return;
    editTimer = setTimeout(() => {
      editTimer = null;
      lastEdit = Date.now();
      if (!finished) editStatus(render(`⏳ Working… ${fmtDuration(Date.now() - started)}${on}`));
    }, Math.max(0, 3000 - (Date.now() - lastEdit)));
  };
  const typing = () => tg('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
  typing();
  const heartbeat = setInterval(() => {
    typing();
    scheduleEdit();
  }, 5000);

  const note = [SYSTEM_NOTE, repoNote(st.cwd)].filter(Boolean).join('\n\n');
  const { bin, args } = agent === 'codex' ? codexArgs(st, note) : claudeArgs(st, note);
  let child;
  try {
    child = spawnCli(bin, args, { cwd: st.cwd, env: childEnv(acct), stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (err) {
    finished = true;
    clearInterval(heartbeat);
    await editStatus(`❌ Could not start ${AGENTS[agent]}: ${err.message}`);
    return { limited: false };
  }
  job.child = child;
  child.stdin.on('error', () => {});
  child.stdin.end(prompt); // via stdin, so a prompt starting with "-" is never read as a flag

  // What the run reports, in the same shape for both agents.
  const run = { sessionId: null, done: false, ok: false, text: '', turns: 0, rejected: null, apiStatus: null };
  const ctx = { acct, log, run, scheduleEdit, warned: false };
  const onEvent = agent === 'codex' ? codexEvent : claudeEvent;
  let stderr = '';
  let buf = '';
  child.stdout.on('data', (data) => {
    buf += data;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        continue;
      }
      onEvent(ev, ctx);
    }
  });
  child.stderr.on('data', (data) => {
    stderr = (stderr + data).slice(-3000);
  });

  const timeout = setTimeout(() => {
    log.push(`⏱ Timed out after ${fmtDuration(TIMEOUT_MS)}`);
    killChild(child);
  }, TIMEOUT_MS);

  const code = await new Promise((resolve) => {
    child.on('error', (err) => {
      stderr += `\n${err.message}`;
      resolve(-1);
    });
    child.on('close', resolve);
  });

  finished = true;
  clearTimeout(timeout);
  clearTimeout(editTimer);
  clearInterval(heartbeat);
  job.child = null;
  if (run.sessionId) {
    st.sessionId = run.sessionId;
    saveState();
  }

  const ok = run.done && run.ok;

  // A failed run counts as a usage limit if the agent said so in any of the places it can.
  // (A "rejected" event alone is not enough: Claude can fall back to another model and still succeed.)
  const failText = `${run.text}\n${stderr}`;
  const limited = !ok && !job.stopped && (Boolean(run.rejected) || run.apiStatus === 429 || LIMIT_TEXT.test(failText));
  if (limited) {
    while (log.length && log.at(-1).startsWith('💬')) log.pop();
    const who = agent === 'codex' ? 'Codex' : acct.name;
    await editStatus(render(`⛔ Usage limit on ${who} after ${fmtDuration(Date.now() - started)}`));
    const resetsAt = run.rejected?.resetsAt ? run.rejected.resetsAt * 1000 : agent === 'claude' ? rejectedReset(acct.id) : null;
    return { limited: true, resetsAt };
  }

  const head = job.stopped ? '🛑 Stopped' : ok ? '✅ Done' : '❌ Failed';
  const turns = run.turns ? ` · ${run.turns} turns` : '';
  // The answer is sent as its own message, so drop its preview from the status log.
  if (run.text) while (log.length && log.at(-1).startsWith('💬')) log.pop();
  if (ok && !log.some((line) => line.startsWith('🔧'))) {
    // No tools used: the status adds nothing beyond the answer itself.
    await tg('deleteMessage', { chat_id: chatId, message_id: status.message_id }).catch(() =>
      editStatus(`${head} in ${fmtDuration(Date.now() - started)}`),
    );
  } else await editStatus(render(`${head} in ${fmtDuration(Date.now() - started)}${turns}`));

  if (run.text) await sendLong(chatId, run.text);
  else if (!job.stopped) {
    const hint = st.sessionId && /session|resume|thread/i.test(stderr) ? '\nIf the session is broken, send /new.' : '';
    const errors = stderr.split('\n').filter((l) => !/^\S+Z\s+(WARN|INFO|DEBUG|TRACE)\b/.test(l)).join('\n');
    await send(chatId, `${AGENTS[agent]} exited (code ${code}) without a reply.\n${errors.trim().slice(-1500)}${hint}`);
  }
  return { limited: false };
}

// ---- Claude Code: `claude -p --output-format stream-json` ----
function claudeArgs(st, note) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', PERMISSION_MODE];
  if (st.sessionId) args.push('--resume', st.sessionId);
  if (modelOf(st)) args.push('--model', modelOf(st));
  if (effortOf(st)) args.push('--effort', effortOf(st));
  for (const dir of ADD_DIRS) args.push('--add-dir', dir);
  if (note) args.push('--append-system-prompt', note);
  return { bin: CLAUDE_BIN, args };
}

function claudeEvent(ev, ctx) {
  const { acct, log, run, scheduleEdit } = ctx;
  if (ev.session_id) run.sessionId = ev.session_id;
  if (ev.type === 'result') {
    run.done = true;
    run.ok = !ev.is_error;
    run.text = ev.result ?? '';
    run.turns = ev.num_turns ?? 0;
    run.apiStatus = ev.api_error_status ?? null;
  }
  if (ev.type === 'rate_limit_event' && ev.rate_limit_info) {
    const info = ev.rate_limit_info;
    recordUsage(acct.id, info);
    if (info.status === 'rejected') run.rejected = info; // this account is blocked
    if (info.status === 'allowed_warning' && !ctx.warned) {
      ctx.warned = true;
      log.push(`⚠️ ${acct.name} is close to its limit: ${usageText(acct.id)}`);
      scheduleEdit();
    }
  }
  if (ev.type === 'assistant' && !ev.parent_tool_use_id) {
    for (const block of ev.message?.content ?? []) {
      if (block.type === 'tool_use') log.push(describeTool(block.name, block.input));
      else if (block.type === 'text' && block.text.trim()) log.push(`💬 ${oneLine(block.text, 120)}`);
    }
    scheduleEdit();
  }
}

// ---- Codex: `codex exec --json`, or `codex exec resume <id>` to continue a conversation ----
// Codex runs commands in its own sandbox and, run like this, never stops to ask for approval.
function codexArgs(st, note) {
  const toml = (v) => JSON.stringify(v); // a JSON string or array of strings is valid TOML
  const args = ['exec'];
  if (st.sessionId) args.push('resume');
  args.push('--json', '--skip-git-repo-check', '-c', `sandbox_mode=${toml(CODEX_SANDBOX)}`);
  if (ADD_DIRS.length) args.push('-c', `sandbox_workspace_write.writable_roots=${toml(ADD_DIRS)}`);
  if (modelOf(st)) args.push('-m', modelOf(st));
  if (effortOf(st)) args.push('-c', `model_reasoning_effort=${toml(effortOf(st))}`);
  if (note) args.push('-c', `developer_instructions=${toml(note)}`); // used when a conversation starts
  if (st.sessionId) args.push(st.sessionId);
  args.push('-'); // the prompt comes on stdin
  return { bin: CODEX_BIN, args };
}

function codexEvent(ev, { log, run, scheduleEdit }) {
  const item = ev.item ?? {};
  if (ev.type === 'thread.started') run.sessionId = ev.thread_id;
  else if (ev.type === 'turn.completed') {
    run.done = run.ok = true;
    run.text = run.lastMessage ?? ''; // the turn's last message is the answer
  } else if (ev.type === 'turn.failed' || ev.type === 'error') {
    const { message, status } = codexError(ev.error?.message ?? ev.message);
    if (status === 429) run.apiStatus = 429;
    if (ev.type === 'turn.failed') run.done = true;
    run.text = `Codex failed: ${message}`;
  } else if (ev.type === 'item.started' && item.type === 'command_execution') {
    log.push(`🔧 Shell: ${oneLine(unwrapShell(item.command ?? ''), 90)}`);
  } else if (ev.type === 'item.completed') {
    if (item.type === 'agent_message' && item.text?.trim()) {
      run.lastMessage = item.text;
      log.push(`💬 ${oneLine(item.text, 120)}`);
    } else if (item.type === 'file_change') {
      for (const c of item.changes ?? []) log.push(`🔧 ${c.kind === 'add' ? 'Write' : c.kind === 'delete' ? 'Delete' : 'Edit'}: ${oneLine(c.path ?? '', 90)}`);
    } else if (item.type === 'mcp_tool_call') log.push(`🔧 ${item.server ?? 'mcp'}.${item.tool ?? 'tool'}`);
    else if (item.type === 'web_search') log.push(`🔧 WebSearch: ${oneLine(item.query ?? '', 90)}`);
    else if (item.type === 'error' && item.message) {
      const line = `⚠️ ${oneLine(item.message, 120)}`;
      if (log.includes(line)) return; // Codex repeats some warnings
      log.push(line);
    }
    else return;
  } else return;
  scheduleEdit();
}

// Codex error messages are often a JSON API error inside a string. Returns { message, status }.
function codexError(message = 'unknown error') {
  try {
    const e = JSON.parse(message);
    return { message: e.error?.message ?? e.message ?? message, status: e.status ?? e.error?.status ?? null };
  } catch {
    return { message, status: /\b429\b/.test(message) ? 429 : null };
  }
}

// "/bin/zsh -lc 'npm test'" -> "npm test"
function unwrapShell(cmd) {
  const m = cmd.match(/^\S*(?:sh|bash|zsh|pwsh|powershell)(?:\.exe)?"?\s+(?:-\w+\s+)*(['"])([\s\S]*)\1$/i);
  return m ? m[2] : cmd;
}

function childEnv(acct) {
  const env = { ...process.env };
  delete env.TELEGRAM_BOT_TOKEN; // Claude does not need it, so it cannot leak it
  // Lets the bridge start from inside a Claude Code terminal without looking nested.
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
  // The account: its config folder, or none for the default ~/.claude.
  if (acct?.dir) env.CLAUDE_CONFIG_DIR = acct.dir;
  else delete env.CLAUDE_CONFIG_DIR;
  return env;
}

// ---------------------------------------------------------------- accounts
// Same layout as the VS Code "Claude Code Multi-Account" extension: the default account is ~/.claude
// (with ~/.claude.json); each extra account is a config folder in ~/.claude-accounts, used by running
// claude with CLAUDE_CONFIG_DIR=<folder>. Each folder has its own login (in the keychain on macOS).
function listAccounts() {
  const accounts = [];
  const add = (id, dir) => {
    let oauth = {};
    try {
      const cfg = dir ? path.join(dir, '.claude.json') : path.join(os.homedir(), '.claude.json');
      oauth = JSON.parse(fs.readFileSync(cfg, 'utf8')).oauthAccount ?? {};
    } catch {}
    if (dir && !oauth.emailAddress) return; // a folder that was never logged in
    const email = oauth.emailAddress || '';
    let name = slug(ACCOUNT_NAMES[id] || (dir ? id : email.split('@')[0]) || 'default');
    if (accounts.some((a) => a.name === name)) name = `${name}-${accounts.length + 1}`;
    accounts.push({ id, dir, email, name });
  };
  add('default', null);
  let entries = [];
  try {
    entries = fs.readdirSync(ACCOUNTS_DIR, { withFileTypes: true });
  } catch {}
  for (const e of entries) {
    if (e.isDirectory() && !e.name.startsWith('.')) add(e.name, path.join(ACCOUNTS_DIR, e.name));
  }
  return accounts;
}

function accountOf(st) {
  const accounts = listAccounts();
  return accounts.find((a) => a.id === st.account) ?? accounts[0];
}

// Matches a name, folder, email or the part of the email before the @, then a unique prefix of those.
function findAccount(arg, accounts) {
  const q = arg.toLowerCase().replace(/^@/, '');
  const keys = (a) => [a.name, a.id.toLowerCase(), a.email.toLowerCase(), a.email.split('@')[0].toLowerCase()];
  const exact = accounts.filter((a) => keys(a).includes(q));
  const hits = exact.length ? exact : accounts.filter((a) => keys(a).some((k) => k.startsWith(q)));
  if (hits.length === 1) return { account: hits[0] };
  const names = accounts.map((a) => `/account ${a.name}`).join('\n');
  return { error: `${hits.length ? `"${arg}" matches more than one account.` : `No account called "${arg}".`}\n\n${names}` };
}

// Switches the chat to an account. Returns true if the conversation carries over.
function useAccount(st, acct) {
  const kept = agentOf(st) !== 'claude' || sharesHistory(accountOf(st), acct);
  st.account = acct.id;
  if (!kept) st.sessionId = null;
  saveState();
  return kept;
}

// Conversations are files in <config>/projects; the extension links that folder between accounts.
function sharesHistory(a, b) {
  const projects = (acct) => {
    const p = path.join(acct.dir ?? path.join(os.homedir(), '.claude'), 'projects');
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  };
  return projects(a) === projects(b);
}

// ---- usage per account, from the rate_limit_event each run reports (kept in state._accounts) ----
const usageOf = (id) => ((state._accounts ??= {})[id] ??= {});

function recordUsage(id, info) {
  const u = usageOf(id);
  u.windows = {};
  for (const [name, w] of Object.entries(info.unifiedWindows ?? {})) {
    u.windows[name] = { utilization: w.utilization, resetsAt: w.resetsAt, status: w.status };
  }
  u.at = Date.now();
  if (info.status !== 'rejected') delete u.limitedUntil; // it works again
  saveState();
}

function markLimited(id, resetsAt) {
  // Unknown reset time: assume 30 minutes, then let the next attempt find out.
  usageOf(id).limitedUntil = resetsAt && resetsAt > Date.now() ? resetsAt : Date.now() + 30 * 60_000;
  saveState();
}

function limitedUntil(id) {
  const until = usageOf(id).limitedUntil;
  return until && until > Date.now() ? until : null;
}

// The latest reset among the windows that were rejected, if the event did not say directly.
function rejectedReset(id) {
  const times = Object.values(usageOf(id).windows ?? {})
    .filter((w) => w.status === 'rejected' && w.resetsAt)
    .map((w) => w.resetsAt * 1000);
  return times.length ? Math.max(...times) : null;
}

const WINDOW_LABEL = { five_hour: '5h', seven_day: 'week' };

function usageText(id) {
  const until = limitedUntil(id);
  if (until) return `⛔ at its limit, resets ${fmtTime(until)}`;
  const u = usageOf(id);
  const parts = Object.entries(WINDOW_LABEL)
    .filter(([key]) => u.windows?.[key]?.utilization != null)
    .map(([key, label]) => `${label} ${Math.round(u.windows[key].utilization * 100)}%`);
  return parts.length ? parts.join(' · ') : 'usage not seen yet';
}

function accountLine(a) {
  return `${a.name} (${a.email || 'no email'}) · ${usageText(a.id)}`;
}

function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
}

function fmtTime(ms) {
  const d = new Date(ms);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(undefined, today ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

// ---------------------------------------------------------------- starting and stopping the agent
// On macOS and Linux this is a plain spawn. On Windows, npm installs CLIs as .cmd files, which Node can
// only start through cmd.exe, so those run there with every argument escaped for it.
function spawnCli(bin, args, opts) {
  if (process.platform !== 'win32') return spawn(bin, args, opts);
  const file = findOnPath(bin) ?? bin;
  if (!/\.(cmd|bat)$/i.test(file)) return spawn(file, args, opts);
  const meta = /([()\][%!^"`<>&|;, *?])/g;
  const escapeArg = (arg) => {
    arg = String(arg).replace(/\r?\n/g, ' '); // a line break would end the cmd.exe command
    // Quote it for the program's own parser: backslashes before a " (or before the closing quote) are doubled,
    // and each " gets one more backslash.
    let quoted = '';
    let slashes = 0;
    for (const ch of arg) {
      if (ch === '\\') slashes++;
      else {
        quoted += ch === '"' ? `${'\\'.repeat(slashes * 2 + 1)}"` : '\\'.repeat(slashes) + ch;
        slashes = 0;
      }
    }
    quoted = `"${quoted}${'\\'.repeat(slashes * 2)}"`;
    return quoted.replace(meta, '^$1').replace(meta, '^$1'); // ^ twice: the .cmd file passes it through cmd.exe again
  };
  const line = [file.replace(meta, '^$1'), ...args.map(escapeArg)].join(' ');
  if (line.length > 8000) {
    throw new Error(
      `the command for ${path.basename(file)} is ${line.length} characters, more than cmd.exe accepts (8191). ` +
        'Use the native .exe installer, or set PROJECT_ROOTS to a folder with fewer repos.',
    );
  }
  return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { ...opts, windowsVerbatimArguments: true });
}

// Windows only: the file `name` runs as, using PATH and PATHEXT the way cmd.exe does.
function findOnPath(name) {
  const exts = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const names = exts.some((e) => name.toLowerCase().endsWith(e.toLowerCase())) ? [name] : exts.map((e) => name + e);
  const dirs = /[\\/]/.test(name) ? [''] : (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const n of names) {
      const file = path.resolve(dir.replace(/^"|"$/g, ''), n);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}

function killChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    // Windows has no SIGINT for other processes, and with cmd.exe in between the agent is a grandchild.
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => child.kill());
    return;
  }
  child.kill('SIGINT');
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }, 5000).unref();
}

function describeTool(name, input = {}) {
  const detail =
    input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.query ??
    input.description ?? input.skill ?? '';
  return `🔧 ${name}${detail ? `: ${oneLine(String(detail), 90)}` : ''}`;
}

// ---------------------------------------------------------------- repos
const SKIP_DIRS = new Set(['node_modules', 'Library', 'AppData', 'dist', 'build', 'target', 'vendor', '.venv', 'venv']);

// Git repos under PROJECT_ROOTS, up to 3 levels deep. A repo's own subfolders are searched too,
// so a parent folder that is itself a repo (or holds worktrees) does not hide what is inside it.
function findRepos(maxDepth = 3) {
  const out = new Set();
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.name === '.git') && !PROJECT_ROOTS.includes(dir)) out.add(dir);
    if (depth >= maxDepth) return;
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), depth + 1);
    }
  };
  for (const root of PROJECT_ROOTS) walk(root, 0);
  return [...out].sort((a, b) => displayRepo(a).localeCompare(displayRepo(b), undefined, { sensitivity: 'base' }));
}

function displayRepo(dir) {
  const root = PROJECT_ROOTS.find((r) => dir.startsWith(r + path.sep));
  return root ? path.relative(root, dir) : dir.replace(os.homedir(), '~');
}

// "/cwd 3", "/cwd my-app", "/cwd work/my-app", "/cwd ~/somewhere" or a path relative to the current folder.
function resolveFolder(arg, cwd, lastRepos) {
  if (/^\d+$/.test(arg) && lastRepos?.[Number(arg) - 1]) return { dir: lastRepos[Number(arg) - 1] };
  const asPath = path.resolve(cwd, expandHome(arg));
  // realpath gives the folder's true letter case (macOS matches "my-app" to "My-App").
  if (fs.existsSync(asPath) && fs.statSync(asPath).isDirectory()) return { dir: fs.realpathSync.native(asPath) };

  const q = arg.toLowerCase();
  const repos = findRepos();
  const tiers = [
    (r) => displayRepo(r).toLowerCase() === q,
    (r) => path.basename(r).toLowerCase() === q,
    (r) => path.basename(r).toLowerCase().startsWith(q),
    (r) => displayRepo(r).toLowerCase().includes(q),
  ];
  for (const test of tiers) {
    const hits = repos.filter(test);
    if (hits.length === 1) return { dir: hits[0] };
    if (hits.length > 1) {
      const list = hits.slice(0, 15).map((r) => `• ${displayRepo(r)}`).join('\n');
      return { error: `"${arg}" matches several repos:\n${list}\nSend /cwd with the full name shown.` };
    }
  }
  return { error: `No folder or repo matches "${arg}". /repos lists them.` };
}

// When the working folder holds several repos, tell Claude which ones, so "in my-app, fix X" lands in the right place.
function repoNote(cwd) {
  const inside = findRepos().filter((r) => r.startsWith(cwd + path.sep));
  if (inside.length < 2) return '';
  const names = groupRepos(inside, (r) => path.relative(cwd, r)).map((it) => it.label);
  return (
    `Your working folder ${cwd} holds many separate git repos, not one project. ` +
    'When the user names a project, work inside that repo (cd into it, read its CLAUDE.md or README first). ' +
    'If it is unclear which repo they mean, pick the closest match and say which you used. ' +
    `Repos here: ${names.join(', ')}.`
  );
}

// Lists repos by label, but folds a top-level folder holding more than 6 repos (and not itself
// a repo) into one entry, e.g. "gitmastery-exercises/ (45 repos)".
function groupRepos(repos, label) {
  const top = (r) => label(r).split(path.sep)[0];
  const counts = {};
  for (const r of repos) counts[top(r)] = (counts[top(r)] ?? 0) + 1;
  const items = [];
  const folded = new Set();
  for (const r of repos) {
    const t = top(r);
    const isRepo = repos.some((x) => label(x) === t);
    if (counts[t] > 6 && !isRepo) {
      if (!folded.has(t)) items.push({ dir: null, group: t, label: `${t}/ (${counts[t]} repos)` });
      folded.add(t);
    } else items.push({ dir: r, label: label(r) });
  }
  return items;
}

// ---------------------------------------------------------------- helpers
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
function splitList(s) {
  return (s || '').split(',').map((x) => x.trim()).filter(Boolean);
}
function expandHome(p) {
  return p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? path.join(os.homedir(), p.slice(1)) : p;
}
// Follows symlinks, so folder paths can be compared as text. A missing folder is returned unchanged.
function realDir(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}
function oneLine(s, max) {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
function chunk(text, size) {
  const out = [];
  while (text.length > size) {
    let cut = text.lastIndexOf('\n', size);
    if (cut < size / 2) cut = size;
    out.push(text.slice(0, cut));
    text = text.slice(cut).replace(/^\n/, '');
  }
  if (text) out.push(text);
  return out;
}
function fmtDuration(ms) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------- main loop
// One copy only. Two copies polling the same bot each get some of the messages.
const PID_FILE = path.join(HERE, 'bot.pid');
try {
  const other = Number(fs.readFileSync(PID_FILE, 'utf8'));
  if (other && other !== process.pid) {
    process.kill(other, 0); // throws if that process is gone
    console.error(
      `Another copy of the bot is already running (pid ${other}). Stop it first, ` +
        'or if it is the background service, use ./service.sh restart.',
    );
    process.exit(1);
  }
} catch {}
fs.writeFileSync(PID_FILE, String(process.pid));
const releasePid = () => {
  try {
    if (Number(fs.readFileSync(PID_FILE, 'utf8')) === process.pid) fs.unlinkSync(PID_FILE);
  } catch {}
};
process.on('exit', () => {
  releasePid();
  for (const job of Object.values(jobs)) {
    if (!job.child) continue;
    if (process.platform !== 'win32') job.child.kill('SIGTERM');
    else {
      try {
        execFileSync('taskkill', ['/pid', String(job.child.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {}
    }
  }
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));

await tg('deleteWebhook', {}).catch(() => {}); // getUpdates fails while a webhook is set
const me = await tg('getMe', {});
await tg('setMyCommands', {
  commands: [
    { command: 'new', description: 'Start a fresh conversation' },
    { command: 'back', description: 'Return to the previous conversation' },
    { command: 'autonew', description: 'Start fresh after a long break: on, off or minutes' },
    { command: 'agent', description: 'Coding agent: claude or codex' },
    { command: 'stop', description: 'Cancel the running task' },
    { command: 'status', description: 'Folder, session and what is running' },
    { command: 'repos', description: 'List your repos' },
    { command: 'cwd', description: 'Focus on one repo: /cwd <name or number>' },
    { command: 'home', description: 'Back to the folder with all repos' },
    { command: 'effort', description: 'Thinking level, e.g. low, medium, high' },
    { command: 'model', description: 'Which model the agent uses' },
    { command: 'account', description: 'List Claude accounts, or switch: /account <name>' },
    { command: 'help', description: 'How this works' },
  ],
}).catch(() => {});
console.log(
  `@${me.username} is online. Folder: ${DEFAULT_CWD}. Agent: ${DEFAULT_AGENT}. Permission mode: ${PERMISSION_MODE}, ` +
    `Codex sandbox: ${CODEX_SANDBOX}. ` +
    `Allowed users: ${[...ALLOWED].join(', ') || 'none yet (setup mode: the bot replies with your id)'}`,
);

let offset = 0;
for (;;) {
  try {
    const updates = await tg('getUpdates', { offset, timeout: 50, allowed_updates: ['message'] });
    for (const u of updates) {
      offset = u.update_id + 1;
      handle(u.message).catch((err) => console.error('handle:', err.message));
    }
  } catch (err) {
    console.error('poll:', err.message);
    await sleep(3000);
  }
}
