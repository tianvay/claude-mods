# progress-bars

A HUD-style progress bar above the Claude Code prompt, always on while the mod is loaded. Don't want it? Switch the mod off.

The bar follows Claude's own task list by itself: the desktop app's plan, `TodoWrite`, or `TaskCreate`/`TaskUpdate`. Each time Claude adds or finishes a step, the bar moves. No need for Claude to remember anything.

What it shows:

- your request as the title, a status (`ACTIVE`, `STANDBY`, `COMPLETE`, `FAULT`), a `T+` clock, `done/total` and percent
- a segmented meter with a scanner sweeping over the step in progress while Claude works
- every step: `◆` done, `◈` IN PROGRESS, `◇` open, `✖` failed

A failed step turns the bar red; a finished bar turns green and leaves when you send your next message. When you collapse the band, each bar shrinks to one line.

- `✕` on a bar closes it.
- `/progress-clear` removes all bars.

No network requests, no processes, no file access, no sounds, and it never blocks a tool call.

Without a task-list tool, Claude drives the bar through one tool, `mcp__progress-bars__progress`:

- create: `{id, title, steps:["…", …]}`
- move: `{id, next:true}`, `{id, done:["A"], active:"B"}`, `{id, failed:"B", note}`, `{id, finish:true}`
