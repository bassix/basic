"""Fake local Ollama for the workbench self-tests: no model, no network beyond loopback (#946).

    with FakeOllama({("POST", "/api/chat"): [{"message": {"content": "{}"}}, ...]}) as fake:
        os.environ["OLLAMA_BASE_URL"] = fake.url
        ...
        fake.requests  # [(method, path, body_dict), ...] in arrival order

A route value is a list served in order (the last one repeats) or a function(body) returning the answer dict.
"""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer


class FakeOllama:
    def __init__(self, routes):
        self.routes, self.requests, self.counts = routes, [], {}
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def _serve(self):
                size = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(size) or b"{}") if size else {}
                key = (self.command, self.path)
                fake.requests.append((*key, body))
                route = fake.routes.get(key)
                if route is None:
                    self.send_response(404)
                    self.end_headers()
                    return
                if callable(route):
                    answer = route(body)
                else:
                    n = fake.counts[key] = fake.counts.get(key, 0) + 1
                    answer = route[min(n, len(route)) - 1]
                data = json.dumps(answer).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = _serve

            def log_message(self, *_):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def __enter__(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()
