"""Private stdin/stdout adapter, executed on the GPU host while holding its queue lock."""
import http.client
import json
import os
from pathlib import Path
import socket
import stat
import ssl
import sys


def serve():
    scheme, host, port = json.loads(sys.stdin.buffer.readline(2048))
    if scheme != "https":
        raise ValueError("Verified TLS required")
    with socket.socket(socket.AF_INET6 if ":" in host else socket.AF_INET) as probe:
        probe.bind((host, 0))

    service = Path.home() / "services/local-agent"
    # Trust only the CA provisioned by this GPU operator. An account that binds
    # a free loopback/LAN port cannot impersonate the inference listener.
    with os.fdopen(os.open(service / "review-ca.pem", os.O_RDONLY | os.O_NOFOLLOW)) as source:
        st = os.fstat(source.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o022:
            raise ValueError("Invalid inference CA permissions")
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.load_verify_locations(cadata=source.read(64 * 1024))
    connection = http.client.HTTPSConnection(host, port, context=context, timeout=180)
    connection.connect()  # Certificate and IP SAN checked before asking for review material.
    path = service / "agent.env"
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW)) as source:
        st = os.fstat(source.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or stat.S_IMODE(st.st_mode) != 0o600:
            raise ValueError("Invalid inference credential permissions")
        keys = [line.partition("=")[2].strip().strip('"').strip("'") for line in source if line.startswith("KI_API_KEY=")]
    if len(keys) != 1 or not keys[0]:
        raise ValueError("Missing or ambiguous inference credential")
    print("ready", flush=True)
    for payload in sys.stdin.buffer:
        if len(payload) > 160_000:
            raise ValueError("Request over budget")
        try:
            connection.request("POST", "/v1/chat/completions", body=payload,
                               headers={"Content-Type": "application/json", "Authorization": "Bearer " + keys[0]})
            response = connection.getresponse()
            if response.status != 200:
                raise ValueError("Inference unavailable")
            raw = response.read(256 * 1024 + 1)
            if len(raw) > 256 * 1024:
                raise ValueError("Inference response over budget")
            # Whitelist completion fields: credentials and arbitrary server headers never cross SSH.
            data = json.loads(raw)
            print(json.dumps({k: data[k] for k in ("id", "model", "choices", "usage")}), flush=True)
        finally:
            connection.close()


if __name__ == "__main__":
    try:
        serve()
    except Exception:
        sys.exit("Local inference transport failed")
