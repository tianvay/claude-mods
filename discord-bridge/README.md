# discord-bridge

Talk to Claude Code from Discord while you are away from your computer.

When Claude finishes a turn, a Discord bot sends you its final answer as a DM. Reply to that DM and Claude carries on with your reply as if you had typed it in the app. A ✅ under your message means it arrived.

- Only the final message of each turn is sent, never Claude's in-between notes or idle reminders.
- Each DM ends with the time until which the session waits for your reply (4 hours by default).
- When Claude needs a permission, you get a ⏳ note. Approve it in the app.
- Several sessions at once: use Discord's **Reply** on a message and your answer goes to the session that sent it. A message without a reply goes to the session that wrote to you last.
- Off by default in every session. Switch it on per session (see below). The **activity-panel** mod asks you with two buttons at the first prompt; without it, the bridge's own prompt hook asks.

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
       "PreToolUse": [{ "matcher": "AskUserQuestion", "hooks": [{ "type": "command", "command": "python", "args": ["/path/to/discord-bridge/bridge.py", "ask"], "timeout": 10 }] }]
     }
   }
   ```

   Keep the `Stop` timeout a little above `WAIT_MINUTES` × 60 seconds.

5. **Test it:** `python bridge.py test` sends you a test DM.

If you use the activity-panel mod and the folder is not `~/Documents/claude/discord-bot`, set the environment variable `DISCORD_BRIDGE_DIR` to its path.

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
| `ASK_VIA_DISCORD` | `1` | Claude asks questions as plain text instead of a dialog, so they reach Discord |

Run the bridge on one computer per bot at a time; two computers waiting on the same bot could both pick up a reply.
