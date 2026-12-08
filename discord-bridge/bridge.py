"""Discord bridge for Claude Code hooks.

Subcommands (called by hooks in ~/.claude/settings.json, hook JSON on stdin):
  stop      Turn ended: DM the last answer, then wait in the background for a
            Discord reply and wake the session with it (exit 2 + stderr).
  notify    Claude Code notification (permission prompt, idle): DM it.
  prompt    User typed in the app: stop this session's Discord wait.
  ask       PreToolUse on AskUserQuestion: ask in plain text instead, so the
            question reaches Discord through the stop hook.
  access    PreToolUse (async) on mcp__computer-use__request_access: DM the
            approval request if it is still open after ACCESS_DELAY_SECONDS.
  access-done
            PostToolUse on the same tool: marks the request answered.
  test      Send a test DM (run by hand).
  on|off|status [session_id]
            Per-session switch (default: CLAUDE_CODE_SESSION_ID). Hooks only
            act for sessions listed in sessions_on/; every session starts off.

Config: .env next to this file (DISCORD_BOT_TOKEN, DISCORD_USER_ID, ...).
Global kill switch: create a file named "disabled" next to this file.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
STATE = os.path.join(HERE, "state.json")
ACTIVE = os.path.join(HERE, "active")
LOG = os.path.join(HERE, "bridge.log")
API = "https://discord.com/api/v10"
CHUNK = 1900


def log(msg):
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + msg + "\n")
    except OSError:
        pass


def load_env():
    cfg = {}
    path = os.path.join(HERE, ".env")
    if not os.path.exists(path):
        return cfg
    with open(path, encoding="utf-8-sig") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            cfg[k.strip()] = v.strip().strip('"').strip("'")
    return cfg


CFG = load_env()
TOKEN = CFG.get("DISCORD_BOT_TOKEN", "")
USER_ID = CFG.get("DISCORD_USER_ID", "")
WAIT_MINUTES = float(CFG.get("WAIT_MINUTES", "240"))
POLL_SECONDS = float(CFG.get("POLL_SECONDS", "4"))
ASK_VIA_DISCORD = CFG.get("ASK_VIA_DISCORD", "1") == "1"


SESSIONS_ON = os.path.join(HERE, "sessions_on")


def enabled():
    return bool(TOKEN and USER_ID) and not os.path.exists(os.path.join(HERE, "disabled"))


def session_on(session):
    """Opt-in per session: off unless sessions_on/<session_id> exists."""
    return bool(session) and os.path.exists(os.path.join(SESSIONS_ON, session))


def api(method, path, body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    for _ in range(5):
        req = urllib.request.Request(API + path, data=data, method=method)
        req.add_header("Authorization", "Bot " + TOKEN)
        req.add_header("User-Agent", "DiscordBot (https://localhost, 1.0)")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                raw = r.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            if e.code == 429:
                try:
                    wait = float(json.loads(e.read()).get("retry_after", 2))
                except Exception:
                    wait = 2
                time.sleep(wait + 0.2)
                continue
            raise RuntimeError("Discord %s %s -> %s %s" % (method, path, e.code, e.read()[:300]))
    raise RuntimeError("Discord rate limit")


# ---------- state ----------

def read_state():
    try:
        with open(STATE, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"sent": {}, "consumed": []}


def write_state(st):
    st["sent"] = dict(list(st.get("sent", {}).items())[-300:])
    st["consumed"] = st.get("consumed", [])[-300:]
    tmp = STATE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(st, f)
    os.replace(tmp, STATE)


def dm_channel():
    st = read_state()
    if st.get("dm_channel"):
        return st["dm_channel"]
    ch = api("POST", "/users/@me/channels", {"recipient_id": USER_ID})
    st["dm_channel"] = ch["id"]
    write_state(st)
    return ch["id"]


def send(text, session=None, footer=""):
    """Send text (split into chunks), footer always on the last one. Returns list of message ids."""
    ch = dm_channel()
    chunks = [text[i:i + CHUNK] for i in range(0, len(text), CHUNK)] or [""]
    if len(chunks) > 4:
        chunks = chunks[:4]
        chunks[-1] += "\n… (gekürzt, Rest in der App)"
    if footer:
        if len(chunks[-1]) + len(footer) > 1990:
            chunks.append(footer.strip())
        else:
            chunks[-1] += footer
    ids = [api("POST", "/channels/%s/messages" % ch, {"content": c, "allowed_mentions": {"parse": []}})["id"]
           for c in chunks]
    if session:
        st = read_state()
        for i in ids:
            st.setdefault("sent", {})[i] = session
        st["latest_session"] = session
        write_state(st)
    return ids


# ---------- helpers ----------

def read_input():
    try:
        return json.loads(sys.stdin.buffer.read().decode("utf-8") or "{}")
    except ValueError:
        return {}


def label(inp):
    cwd = inp.get("cwd") or ""
    name = os.path.basename(cwd.rstrip("\\/")) or "Claude"
    return "%s · %s" % (name, (inp.get("session_id") or "")[:6])


def last_assistant_text(inp):
    text = inp.get("last_assistant_message")
    if isinstance(text, str) and text.strip():
        return text.strip()
    path = inp.get("transcript_path")
    if not path or not os.path.exists(path):
        return ""
    last = ""
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if e.get("type") != "assistant":
                continue
            content = (e.get("message") or {}).get("content")
            if isinstance(content, list):
                parts = [c.get("text", "") for c in content if c.get("type") == "text"]
                if any(p.strip() for p in parts):
                    last = "\n".join(parts).strip()
    return last


def active_path(session):
    os.makedirs(ACTIVE, exist_ok=True)
    return os.path.join(ACTIVE, session)


# Files the activity panel reads (one per session):
#   waiting/<sid>.json   {"since": ms, "until": ms} while a Discord reply is awaited
#   events/<sid>.jsonl   the last EVENT_KEEP uplink events, {"at", "dir", "kind", "text"}
WAITING = os.path.join(HERE, "waiting")
EVENTS = os.path.join(HERE, "events")
EVENT_KEEP = 40


def now_ms():
    return int(time.time() * 1000)


def event(session, direction, kind, text=""):
    if not session:
        return
    try:
        os.makedirs(EVENTS, exist_ok=True)
        path = os.path.join(EVENTS, session + ".jsonl")
        lines = []
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                lines = [l for l in f.read().splitlines() if l.strip()]
        snippet = " ".join(text.split())
        if len(snippet) > 90:
            snippet = snippet[:89] + "…"
        lines.append(json.dumps({"at": now_ms(), "dir": direction, "kind": kind, "text": snippet}, ensure_ascii=False))
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write("\n".join(lines[-EVENT_KEEP:]) + "\n")
        os.replace(tmp, path)
    except OSError as e:
        log("event: %s" % e)


def set_waiting(session, until_ms=None):
    os.makedirs(WAITING, exist_ok=True)
    path = os.path.join(WAITING, session + ".json")
    if until_ms is None:
        try:
            os.remove(path)
        except OSError:
            pass
        return
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"since": now_ms(), "until": until_ms}, f)


# ---------- commands ----------

DISCORD_EPOCH_MS = 1420070400000


def snowflake_now():
    """A Discord message id for the current moment: messages after it were sent later."""
    return str((now_ms() - DISCORD_EPOCH_MS) << 22)


def set_listen_from(session, msg_id):
    """Remember where this session's current turn started in the DM channel."""
    st = read_state()
    st.setdefault("listen_from", {})[session] = msg_id
    st["listen_from"] = dict(list(st["listen_from"].items())[-100:])
    write_state(st)


def replies_for(session, msgs, st):
    """The user's unconsumed, non-empty messages among msgs that belong to session, oldest first."""
    out = []
    for m in sorted(msgs, key=lambda m: int(m["id"])):
        if (m.get("author") or {}).get("id") != USER_ID or m["id"] in st.get("consumed", []):
            continue
        ref = (m.get("message_reference") or {}).get("message_id")
        owner = st.get("sent", {}).get(ref) if ref else st.get("latest_session")
        if owner == session and (m.get("content") or "").strip():
            out.append(m)
    return out


def take(session, msgs):
    """Mark msgs consumed, react with a check mark, and return their joined text."""
    ch = dm_channel()
    st = read_state()
    st.setdefault("consumed", []).extend(m["id"] for m in msgs)
    st.setdefault("listen_from", {})[session] = msgs[-1]["id"]  # the next turn starts here
    write_state(st)
    for m in msgs:
        try:
            api("PUT", "/channels/%s/messages/%s/reactions/%s/@me" % (ch, m["id"], "%E2%9C%85"))
        except Exception as e:
            log("react: %s" % e)
    return "\n\n".join(m["content"].strip() for m in msgs)


def queued_replies(session):
    """Messages the user sent while this session's turn was still running."""
    since = read_state().get("listen_from", {}).get(session)
    if not since:
        return []
    try:
        msgs = api("GET", "/channels/%s/messages?after=%s&limit=50" % (dm_channel(), since)) or []
    except Exception as e:
        log("queued: %s" % e)
        return []
    return replies_for(session, msgs, read_state())


def deliver(session, text):
    event(session, "down", "reply", text)
    sys.stderr.buffer.write(("Antwort des Nutzers über Discord:\n%s\n" % text).encode("utf-8"))
    sys.stderr.flush()
    return 2


def cmd_stop(inp):
    session = inp.get("session_id") or "unknown"
    text = last_assistant_text(inp) or "(keine Textantwort)"
    header = "**[%s]** Turn beendet – antworte hier, dann mache ich weiter.\n\n%s" % (label(inp), text)
    queued = queued_replies(session)
    if queued:
        n = len(queued)
        send(header, session, "\n\n📥 %s von zwischendurch habe ich schon bekommen, ich mache direkt damit weiter."
             % ("Deine Nachricht" if n == 1 else "Deine %d Nachrichten" % n))
        event(session, "up", "turn", text)
        return deliver(session, take(session, queued))
    deadline = time.time() + WAIT_MINUTES * 60
    hours, mins = divmod(int(round(WAIT_MINUTES)), 60)
    span = ("%d Std." % hours if hours else "") + (" %d Min." % mins if mins else "")
    footer = "\n\n⏱ Ich warte bis **%s Uhr** (%s) auf deine Antwort hier, danach nur noch in der App." % (
        time.strftime("%H:%M", time.localtime(deadline)), span.strip())
    ids = send(header, session, footer)
    marker = ids[-1]
    with open(active_path(session), "w") as f:
        f.write(marker)
    event(session, "up", "turn", text)
    set_waiting(session, int(deadline * 1000))
    try:
        result = wait_for_reply(session, marker, deadline)
    finally:
        set_waiting(session, None)
    if result is None:
        if time.time() >= deadline:
            event(session, "info", "timeout", "Wartezeit abgelaufen")
        return 0
    return deliver(session, result)


def wait_for_reply(session, marker, deadline):
    """Polls the DM channel; returns the reply text, or None when the wait ends."""
    ch = dm_channel()
    while time.time() < deadline:
        time.sleep(POLL_SECONDS)
        try:
            with open(active_path(session)) as f:
                if f.read().strip() != marker:
                    return None  # newer turn or user typed in the app
        except OSError:
            return None
        try:
            msgs = api("GET", "/channels/%s/messages?after=%s&limit=50" % (ch, marker)) or []
        except Exception as e:
            log("poll: %s" % e)
            continue
        found = replies_for(session, msgs, read_state())
        if found:
            try:
                os.remove(active_path(session))
            except OSError:
                pass
            return take(session, found[:1])
    return None


ACCESS_DONE = os.path.join(HERE, "access_done")
ACCESS_DELAY = float(CFG.get("ACCESS_DELAY_SECONDS", "15"))


def access_key(inp):
    return (inp.get("tool_use_id") or inp.get("session_id") or "unknown").replace("/", "_").replace("\\", "_")


def cmd_access(inp):
    """PreToolUse (async) on computer-use request_access: the approval dialog does not
    raise a Notification, so DM it ourselves. Wait a moment first: when the apps are
    already granted the tool returns at once (post-access marks it done) and no DM is sent."""
    key = os.path.join(ACCESS_DONE, access_key(inp))
    deadline = time.time() + ACCESS_DELAY
    while time.time() < deadline:
        if os.path.exists(key):
            break
        time.sleep(1)
    if os.path.exists(key):
        try:
            os.remove(key)
        except OSError:
            pass
        return 0
    ti = inp.get("tool_input") or {}
    apps = ", ".join(ti.get("apps") or []) or "?"
    reason = (ti.get("reason") or "").strip()
    msg = "Claude möchte den Computer steuern: %s%s" % (apps, " (%s)" % reason if reason else "")
    send("**[%s]** 🖥️ %s\n(Bitte in der App erlauben.)" % (label(inp), msg), inp.get("session_id"))
    event(inp.get("session_id"), "up", "notify", msg)
    return 0


def cmd_access_done(inp):
    """PostToolUse on request_access: the dialog is answered (or was never shown)."""
    os.makedirs(ACCESS_DONE, exist_ok=True)
    with open(os.path.join(ACCESS_DONE, access_key(inp)), "w") as f:
        f.write(str(now_ms()))
    # Drop stale markers (a pre-hook that already gave up never removes its own).
    for name in os.listdir(ACCESS_DONE):
        p = os.path.join(ACCESS_DONE, name)
        try:
            if time.time() - os.path.getmtime(p) > 600:
                os.remove(p)
        except OSError:
            pass
    return 0


def cmd_notify(inp):
    msg = inp.get("message") or "Claude wartet auf dich."
    # Idle reminders only repeat the turn-end DM the stop hook already sent.
    if inp.get("notification_type") == "idle_prompt" or "waiting for your input" in msg:
        return 0
    send("**[%s]** ⏳ %s\n(Freigaben bitte in der App bestätigen.)" % (label(inp), msg), inp.get("session_id"))
    event(inp.get("session_id"), "up", "notify", msg)
    return 0


ASKED = os.path.join(HERE, "asked")
PENDING = os.path.join(HERE, "pending")
YES = {"ja", "j", "jo", "jap", "yes", "y", "an", "ein", "einschalten", "discord an", "ja bitte", "klar", "ok", "okay"}
QUESTION = (
    "Discord-Bridge für diese Sitzung einschalten? Antworte mit ja oder nein.\n"
    "Deine Nachricht ist gespeichert und wird direkt danach bearbeitet."
)


def is_yes(text):
    t = text.strip().lower().strip(".!?, ")
    return t in YES or t.startswith("ja ") or t.startswith("ja,")


def first_prompt(inp):
    """The hook asks the question itself, without Claude, on a session's first prompt.

    1st prompt: held back (decision block) with the question; its text is kept in pending/.
    Next prompt: read as the answer; the bridge is switched by this hook, and the kept
    prompt is handed to Claude as the request to work on. Returns hook JSON or None.
    """
    session = inp.get("session_id") or ""
    prompt = (inp.get("prompt") or "").strip()
    if not session or prompt.startswith("/"):
        return None
    # Unattended runs (scheduled tasks, headless) have nobody to answer: never hold them back.
    if os.environ.get("CLAUDE_CODE_SESSION_ATTENDED") == "0":
        return None
    os.makedirs(ASKED, exist_ok=True)
    os.makedirs(PENDING, exist_ok=True)
    mark = os.path.join(ASKED, session)
    pend = os.path.join(PENDING, session + ".txt")

    if os.path.exists(pend):
        with open(pend, encoding="utf-8") as f:
            original = f.read()
        os.remove(pend)
        on = is_yes(prompt)
        os.makedirs(SESSIONS_ON, exist_ok=True)
        if on:
            open(os.path.join(SESSIONS_ON, session), "w").close()
            event(session, "info", "on", "Bridge eingeschaltet")
        state = "EINGESCHALTET" if on else "AUS gelassen"
        extra = "" if on or prompt.strip().lower().strip(".!?, ") in {"nein", "n", "no", "nö", "ne", "aus"} else (
            "\nThe user's answer also said: %s" % prompt)
        return {
            "systemMessage": "Discord-Bridge für diese Sitzung %s." % state.lower(),
            "hookSpecificOutput": {
                "hookEventName": "UserPromptSubmit",
                "additionalContext": (
                    "The Discord-bridge question was asked by a hook; the user's answer was \"%s\", so the "
                    "bridge is now %s for this session (already done, nothing to run). Do not ask about it again. "
                    "The user's actual request, sent just before that answer, follows; work on it now as if it "
                    "were this message:\n\n%s%s" % (prompt, "ON" if on else "OFF", original, extra)
                ),
            },
        }

    if os.path.exists(mark):
        return None
    open(mark, "w").close()
    if session_on(session):
        return None
    with open(pend, "w", encoding="utf-8") as f:
        f.write(prompt)
    return {"decision": "block", "reason": QUESTION}


def cmd_prompt(inp):
    session = inp.get("session_id") or "unknown"
    try:
        os.remove(active_path(session))
    except OSError:
        pass
    # A new turn starts now: Discord messages from here on are picked up at its end.
    set_listen_from(session, snowflake_now())
    return 0


def cmd_ask(inp):
    if not ASK_VIA_DISCORD:
        return 0
    out = {"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "deny",
        "permissionDecisionReason": (
            "Der Nutzer antwortet über Discord und sieht diesen Dialog nicht. "
            "Stelle die Frage stattdessen als normalen Text (mit nummerierten Optionen) "
            "am Ende deiner Antwort und beende den Turn; die Antwort kommt als neue Nachricht."),
    }}
    sys.stdout.write(json.dumps(out))
    return 0


def cmd_test(_inp):
    if not enabled():
        print("Nicht aktiv: DISCORD_BOT_TOKEN/DISCORD_USER_ID fehlen in .env oder Datei 'disabled' existiert.")
        return 1
    send("✅ Claude-Bridge ist verbunden.")
    print("Test-DM gesendet.")
    return 0


def cmd_switch(cmd):
    """on/off/status for the calling session (CLAUDE_CODE_SESSION_ID or argv[2])."""
    session = (sys.argv[2] if len(sys.argv) > 2 else "") or os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    if not session:
        print("Keine Sitzungs-ID gefunden.")
        return 1
    os.makedirs(SESSIONS_ON, exist_ok=True)
    path = os.path.join(SESSIONS_ON, session)
    if cmd == "on":
        open(path, "w").close()
        event(session, "info", "on", "Bridge eingeschaltet")
    elif cmd == "off":
        if os.path.exists(path):
            event(session, "info", "off", "Bridge ausgeschaltet")
        try:
            os.remove(path)
        except OSError:
            pass
        try:
            os.remove(active_path(session))
        except OSError:
            pass
    state = "AN" if session_on(session) else "AUS"
    extra = "" if enabled() else " (global inaktiv: .env unvollständig oder Datei 'disabled')"
    print("Discord-Bridge für Sitzung %s: %s%s" % (session[:8], state, extra))
    return 0


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    if cmd == "test":
        return cmd_test({})
    if cmd in ("on", "off", "status"):
        return cmd_switch(cmd)
    inp = read_input()
    if cmd == "prompt" and enabled():
        try:
            out = first_prompt(inp)
            if out:
                sys.stdout.write(json.dumps(out))
        except Exception as e:
            log("first_prompt: %s" % e)
    if not enabled() or not session_on(inp.get("session_id")):
        return 0
    try:
        return {"stop": cmd_stop, "notify": cmd_notify, "prompt": cmd_prompt, "ask": cmd_ask,
                "access": cmd_access, "access-done": cmd_access_done}[cmd](inp)
    except KeyError:
        return 0
    except Exception as e:
        log("%s: %s" % (cmd, e))
        return 0


if __name__ == "__main__":
    sys.exit(main())
