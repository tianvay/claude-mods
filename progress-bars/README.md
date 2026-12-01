# progress-bars

Live plan progress bars above the Claude Code prompt. For multi-step work Claude creates a bar with the plan's steps, then moves it as each step finishes: a filled meter, `done/total`, and the active step's title. A failed step turns the bar red; a finished bar turns green and leaves when you send your next message.

It is a small, local-only take on the idea behind `plan-progress`: no network requests, no update checker, no processes, no file access, no sounds, and it never blocks a tool call.

- `✕` on a bar closes it.
- `/progress-clear` removes all bars.

Claude drives the bars through one tool, `mcp__progress-bars__progress`:

- create: `{id, title, steps:["…", …]}`
- move: `{id, next:true}`, `{id, done:["A"], active:"B"}`, `{id, failed:"B", note}`, `{id, finish:true}`
