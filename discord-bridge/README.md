# discord-bridge

Talk to Claude Code from Discord while you are away from your computer.

When Claude finishes a turn, a Discord bot sends you its final answer as a DM. Reply to that DM and Claude carries on with your reply as if you had typed it in the app. A ✅ under your message means it arrived.

- Only the final message of each turn is sent, never Claude's in-between notes or idle reminders.
- Each DM ends with the time until which the session waits for your reply (4 hours by default).
- When Claude needs a permission, you get a ⏳ note. Approve it in the app.
- When Claude asks to control your computer (computer use) and the dialog is still open after 15 seconds, you get a 🖥️ note with the apps it wants. Requests for apps that are already allowed are not sent.
- Several sessions at once: use Discord's **Reply** on a message and your answer goes to the session that sent it. A message without a reply goes to the session that wrote to you last.
- You can also write while Claude is still working. Those messages are picked up when the turn ends: you still get the turn-end DM, with a 📥 note that Claude carries straight on with your message, and each one gets its ✅.
- Off by default in every session. At your first prompt you get a click question (**Ja, einschalten** / **Nein**): in the desktop app the **activity-panel** mod asks; in the console (for example in WSL) Claude asks it with its question dialog before it starts on your prompt. Your prompt is never held back.

It is a plain Python 3 script with no extra packages, and works on Windows, macOS and Linux (including WSL).

## Setup

1. **Create a bot.** In the [Discord Developer Portal](https://discord.com/developers/applications), create an application, open **Bot**, and click **Reset Token** to get the token. Invite the bot to a server you are on (OAuth2 → URL Generator → scope `bot`), so it is allowed to DM you.
2. **Get your user ID.** In Discord: Settings → Advanced → Developer Mode on, then right-click your name → **Copy User ID**.
3. **Put the folder somewhere** and copy `.env.example` to `.env` next to `bridge.py`. Fill in `DISCORD_BOT_TOKEN` and `DISCORD_USER_ID`. `.env` stays on your computer and is ignored by git.
4. **Add the hooks** to `~/.claude/settings.json` (merge them with any hooks you already have). Replace `/path/to/discord-bridge` with the real folder; on Linux and macOS use `python3` as the command.

   ```json
   {
     "hooks": {
       "Stop": [{ "hooks": [{ "type": "command", "command": "python", "args": ["/path/to/discord-bridge/bridge.py", "stop"], "asyncRewake": true, "timeout": 14700 }] }],
       "Notification": [{ "hooks": [{ "type": "command", "command": "python", "args": ["/path/to/discord-bridge/bridge.py", "notify"], "async": true, "timeout": 30 }] }],
       "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "python", "args": ["/path/to/discord-bridge/bridge.py", "prompt"], "timeout": 10 }] }],
       "PreToolUse": [
         { "matcher": "AskUserQuestion", "hooks": [{ "type": "command", "command": "python", "args": ["/path/to/discord-bridge/bridge.py", "ask"], "timeout": 10 }] },
         { "matcher": "mcp__computer-use__request_access", "hooks": [{ "type": "command", "command": "python", "args": ["/path/to/discord-bridge/bridge.py", "access"], "async": true, "timeout": 60 }] }
       ],
       "PostToolUse": [
         { "matcher": "AskUserQuestion", "hooks": [{ "type": "command", "command": "python", "args": ["/path/to/discord-bridge/bridge.py", "answer"], "timeout": 10 }] },
         { "matcher": "mcp__computer-use__request_access", "hooks": [{ "type": "command", "command": "python", "args": ["/path/to/discord-bridge/bridge.py", "access-done"], "timeout": 10 }] }
       ]
     }
   }
   ```

   **Console only (Linux, macOS, WSL):** add this to `PreToolUse` as well. It makes sure Claude asks the bridge question before it does anything else. The shell check keeps it at a few milliseconds per tool call; Python only starts while a question is open. Leave it out where the activity-panel mod asks for you.

   ```json
   { "matcher": "*", "hooks": [{ "type": "command", "command": "sh", "args": ["-c", "[ -n \"$(ls -A /path/to/discord-bridge/asking 2>/dev/null)\" ] || exit 0; exec python3 /path/to/discord-bridge/bridge.py gate"], "timeout": 10 }] }
   ```

   Keep the `Stop` timeout a little above `WAIT_MINUTES` × 60 seconds.

5. **Test it:** `python bridge.py test` sends you a test DM.

If you use the activity-panel mod and the folder is not `~/Documents/claude/discord-bot`, set the environment variable `DISCORD_BRIDGE_DIR` to its path.

## Linux (and macOS) step by step

1. **Check Python 3** (most distributions have it):

   ```bash
   python3 --version
   ```

   If it is missing: `sudo apt install python3` (Debian/Ubuntu) or `sudo dnf install python3` (Fedora). No other packages are needed.

2. **Get the folder.** Either clone the repository and use `discord-bridge` in it, or copy just that folder:

   ```bash
   git clone https://github.com/tianvay/claude-mods.git ~/claude-mods
   cd ~/claude-mods/discord-bridge
   ```

3. **Create `.env`** with the same bot token and user ID you use elsewhere (or a second bot, see below):

   ```bash
   cp .env.example .env
   nano .env
   chmod 600 .env
   ```

4. **Add the hooks** from step 4 above to `~/.claude/settings.json`, with `"command": "python3"` and the full path, for example `"/home/you/claude-mods/discord-bridge/bridge.py"`. `~` is not expanded there, so write out the home folder (`echo $HOME` shows it).

5. **Test:** `python3 bridge.py test` should send you a DM. Then start Claude Code (`claude`), and in a session switch the bridge on with `python3 /home/you/claude-mods/discord-bridge/bridge.py on` (or let the prompt hook ask you).

6. **Optional, for the activity-panel mod:** add `export DISCORD_BRIDGE_DIR=/home/you/claude-mods/discord-bridge` to `~/.bashrc`, so the mod finds the bridge.

7. **Times in the DM footer** use the computer's time zone. If they look off, check `timedatectl` and set yours with `sudo timedatectl set-timezone Europe/Berlin`.

**WSL on the same Windows PC:** you don't need a copy. Point the hooks at the Windows folder through `/mnt/c/...` and use `python3`; both share the same `.env` and state.

**Two computers with the same bot** (for example a desktop and a laptop): each keeps its own state and only knows its own messages. Use Discord's **Reply** on the message you are answering, then the right computer picks it up. A plain message without Reply could be taken by whichever computer is waiting. If that gets confusing, create a second bot for the laptop.

## Use

```
python bridge.py on       switch on for the current session
python bridge.py off      switch off
python bridge.py status   show whether it is on
```

These use `CLAUDE_CODE_SESSION_ID`, so run them from inside the session (or ask Claude to). A file named `disabled` next to `bridge.py` turns the bridge off for every session. Errors go to `bridge.log`.

## Settings in `.env`

| Setting | Default | Meaning |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | | Your bot's token (secret) |
| `DISCORD_USER_ID` | | Your own Discord user ID; only your messages are read |
| `WAIT_MINUTES` | `240` | How long after a turn ends the session waits for a Discord reply |
| `POLL_SECONDS` | `4` | How often Discord is checked for your reply |
| `ACCESS_DELAY_SECONDS` | `15` | How long a computer-use approval dialog must stay open before you get a DM |
| `ASK_VIA_DISCORD` | `1` | Claude asks questions as plain text instead of a dialog, so they reach Discord |

Running it on two computers with one bot works if you answer with Discord's **Reply** (see the Linux section).
