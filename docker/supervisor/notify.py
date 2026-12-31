"""Notifier of the supervisor (#1885): one message through Nextcloud Talk's bot interface.

The request is signed as Talk asks: HMAC-SHA256 over the random value and the message, key = the bot's secret. Address,
room, secret and mention come from the environment (SUPERVISOR_TALK_*); SUPERVISOR_NOTIFY_DRY=1 prints the message and
sends nothing. Another messenger is a second small function next to `talk_send` and a branch in `send_from_env`.
"""
import hashlib
import hmac
import json
import re
import secrets
import urllib.request


def signature(secret, random, message):
    return hmac.new(secret.encode(), (random + message).encode(), hashlib.sha256).hexdigest()


def talk_send(url, room, secret, message, mention="", random=None):
    """Sends one message; returns the HTTP status (201 means delivered). Raises on a refused connection."""
    if not url.startswith("https://") or not re.fullmatch(r"[A-Za-z0-9]{4,64}", room):
        raise ValueError("address must be https and the room a token of letters and digits")
    if mention:
        message = "@%s %s" % (mention, message)
    random = random or secrets.token_hex(32)
    req = urllib.request.Request(
        "%s/ocs/v2.php/apps/spreed/api/v1/bot/%s/message" % (url.rstrip("/"), room),
        data=json.dumps({"message": message}).encode(), method="POST",
        headers={"OCS-APIRequest": "true", "Content-Type": "application/json", "Accept": "application/json",
                 "X-Nextcloud-Talk-Bot-Random": random,
                 "X-Nextcloud-Talk-Bot-Signature": signature(secret, random, message)})
    with urllib.request.urlopen(req, timeout=20) as res:
        return res.status


def send_from_env(message, env):
    """Returns (delivered, result line) for the event log; never raises, never contains the secret or the address.
    A dry run counts as delivered: nothing is meant to be sent."""
    if env.get("SUPERVISOR_NOTIFY_DRY", "1") == "1":
        return True, "dry run (not sent): %s" % message[:200]
    try:
        status = talk_send(env.get("SUPERVISOR_TALK_URL", ""), env.get("SUPERVISOR_TALK_ROOM", ""),
                           env.get("SUPERVISOR_TALK_SECRET", ""), message, env.get("SUPERVISOR_TALK_MENTION", ""))
    except Exception as exc:
        return False, "FAILED (%s)" % type(exc).__name__
    return (True, "sent (HTTP 201)") if status == 201 else (False, "FAILED (HTTP %d)" % status)


if __name__ == "__main__":  # python3 notify.py "text": the test message of the set-up guide
    import os
    import sys
    print(send_from_env(" ".join(sys.argv[1:]) or "supervisor test message", os.environ)[1])
