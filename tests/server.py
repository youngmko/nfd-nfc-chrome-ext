#!/usr/bin/env python3
"""Local-only browser fixture server for the filename NFC extension.

Two loopback origins are used so the fixture can exercise both same-origin and
cross-origin frames. Uploaded bytes are hashed in memory and immediately
discarded; this server never writes uploads to disk or forwards them anywhere.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import html
import json
import re
import threading
import unicodedata
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote_to_bytes, urlsplit


FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures"
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/frame.html": ("frame.html", "text/html; charset=utf-8"),
    "/compat.html": ("compat.html", "text/html; charset=utf-8"),
    "/chatgpt-compat.html": ("chatgpt-compat.html", "text/html; charset=utf-8"),
    "/fixture.js": ("fixture.js", "text/javascript; charset=utf-8"),
    "/compat.js": ("compat.js", "text/javascript; charset=utf-8"),
    "/chatgpt-compat.js": ("chatgpt-compat.js", "text/javascript; charset=utf-8"),
    "/fixture.css": ("fixture.css", "text/css; charset=utf-8"),
}
MAX_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_CONCURRENT_REQUESTS = 16
SOCKET_TIMEOUT_SECONDS = 15
NFD_FIXTURE_NAME = unicodedata.normalize("NFD", "한글-테스트.txt")
PARAMETER_RE = re.compile(
    rb";\s*([^=;\s]+)\s*=\s*(?:\"((?:\\.|[^\"])*)\"|([^;]*))"
)


def code_points(value: str) -> list[str]:
    return [f"U+{ord(character):04X}" for character in value]


def decode_header_value(raw: bytes) -> str:
    """Decode the raw UTF-8 filename encoding emitted by modern browsers."""

    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        # Latin-1 is lossless for unexpected legacy header bytes and makes the
        # response useful for diagnosing browser-specific behavior.
        return raw.decode("latin-1")


def unescape_quoted_value(raw: bytes) -> bytes:
    return re.sub(rb"\\(.)", rb"\1", raw)


def disposition_parameters(raw: bytes) -> dict[str, bytes]:
    parameters: dict[str, bytes] = {}
    for match in PARAMETER_RE.finditer(raw):
        key = match.group(1).decode("ascii", "ignore").lower()
        quoted, unquoted = match.group(2), match.group(3)
        value = unescape_quoted_value(quoted) if quoted is not None else unquoted.strip()
        parameters[key] = value
    return parameters


def decode_extended_filename(raw: bytes) -> str:
    """Decode RFC 5987's charset''percent-encoded filename* form."""

    try:
        charset_raw, _language, encoded = raw.split(b"'", 2)
        charset = charset_raw.decode("ascii") or "utf-8"
        return unquote_to_bytes(encoded.decode("ascii")).decode(charset)
    except (LookupError, UnicodeDecodeError, ValueError):
        return decode_header_value(raw)


def parse_multipart(body: bytes, content_type: str) -> list[dict[str, object]]:
    media_type, separator, parameter_text = content_type.partition(";")
    if media_type.strip().lower() != "multipart/form-data" or not separator:
        raise ValueError("Content-Type must be multipart/form-data")

    boundary_match = re.search(
        r"(?:^|;)\s*boundary\s*=\s*(?:\"([^\"]+)\"|([^;\s]+))",
        ";" + parameter_text,
        flags=re.IGNORECASE,
    )
    if not boundary_match:
        raise ValueError("multipart boundary is missing")

    boundary_text = boundary_match.group(1) or boundary_match.group(2)
    try:
        boundary = boundary_text.encode("ascii")
    except UnicodeEncodeError as error:
        raise ValueError("multipart boundary must be ASCII") from error
    if not boundary or len(boundary) > 200:
        raise ValueError("multipart boundary has an invalid length")

    delimiter = b"--" + boundary
    files: list[dict[str, object]] = []
    for part in body.split(delimiter)[1:]:
        if part.startswith(b"--"):
            break
        if part.startswith(b"\r\n"):
            part = part[2:]
        if part.endswith(b"\r\n"):
            part = part[:-2]
        raw_headers, marker, content = part.partition(b"\r\n\r\n")
        if not marker:
            continue

        headers: dict[bytes, bytes] = {}
        for line in raw_headers.split(b"\r\n"):
            name, colon, value = line.partition(b":")
            if colon:
                headers[name.strip().lower()] = value.strip()

        disposition = headers.get(b"content-disposition", b"")
        parameters = disposition_parameters(disposition)
        if "filename" not in parameters and "filename*" not in parameters:
            continue

        if "filename*" in parameters:
            filename = decode_extended_filename(parameters["filename*"])
        else:
            filename = decode_header_value(parameters.get("filename", b""))
        field_name = decode_header_value(parameters.get("name", b""))
        mime_type = decode_header_value(headers.get(b"content-type", b""))

        files.append(
            {
                "field": field_name,
                "filename": filename,
                "codePoints": code_points(filename),
                "isNFC": unicodedata.normalize("NFC", filename) == filename,
                "nfcFilename": unicodedata.normalize("NFC", filename),
                "size": len(content),
                "sha256": hashlib.sha256(content).hexdigest(),
                "type": mime_type,
            }
        )
    return files


class FixtureHandler(BaseHTTPRequestHandler):
    server_version = "NfcUploadFixture/1.0"

    @property
    def fixture_server(self) -> "FixtureServer":
        return self.server  # type: ignore[return-value]

    def log_message(self, message_format: str, *args: object) -> None:
        print(f"[{self.fixture_server.server_port}] {self.address_string()} - {message_format % args}")

    def origin_is_allowed(self) -> bool:
        origin = self.headers.get("Origin")
        if origin is None or origin == "null":
            return True
        return origin in {
            f"http://127.0.0.1:{self.fixture_server.server_port}",
            f"http://127.0.0.1:{self.fixture_server.peer_port}",
        }

    def end_common_headers(self, content_type: str, content_length: int) -> None:
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(content_length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        origin = self.headers.get("Origin")
        if origin and self.origin_is_allowed():
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.end_headers()

    def send_bytes(
        self,
        status: HTTPStatus,
        payload: bytes,
        content_type: str,
        *,
        head_only: bool = False,
    ) -> None:
        self.send_response(status)
        self.end_common_headers(content_type, len(payload))
        if not head_only:
            self.wfile.write(payload)

    def send_json(
        self,
        status: HTTPStatus,
        payload: dict[str, object],
        *,
        head_only: bool = False,
    ) -> None:
        encoded = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_bytes(status, encoded, "application/json; charset=utf-8", head_only=head_only)

    def do_OPTIONS(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        if not self.origin_is_allowed():
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Origin is not allowed"})
            return
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Content-Length", "0")
        origin = self.headers.get("Origin")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_HEAD(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        self.handle_get(head_only=True)

    def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        self.handle_get(head_only=False)

    def handle_get(self, *, head_only: bool) -> None:
        path = urlsplit(self.path).path
        if path == "/healthz":
            self.send_json(
                HTTPStatus.OK,
                {"ok": True, "port": self.fixture_server.server_port},
                head_only=head_only,
            )
            return
        if path == "/config.json":
            own_port = self.fixture_server.server_port
            self.send_json(
                HTTPStatus.OK,
                {
                    "origin": f"http://127.0.0.1:{own_port}",
                    "peerOrigin": f"http://127.0.0.1:{self.fixture_server.peer_port}",
                    "uploadLimitBytes": MAX_UPLOAD_BYTES,
                },
                head_only=head_only,
            )
            return

        static_entry = STATIC_FILES.get(path)
        if static_entry is None:
            self.send_json(
                HTTPStatus.NOT_FOUND,
                {"error": "Not found", "path": path},
                head_only=head_only,
            )
            return
        filename, content_type = static_entry
        try:
            payload = (FIXTURE_DIR / filename).read_bytes()
        except OSError as error:
            self.send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": f"Unable to read fixture: {error}"},
                head_only=head_only,
            )
            return
        self.send_bytes(HTTPStatus.OK, payload, content_type, head_only=head_only)

    def do_POST(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        parsed_url = urlsplit(self.path)
        if parsed_url.path in {
            "/backend-api/files/library/reuse",
            "/files/library/reuse",
        }:
            if not self.origin_is_allowed():
                self.send_json(HTTPStatus.FORBIDDEN, {"error": "Origin is not allowed"})
                return

            raw_length = self.headers.get("Content-Length")
            try:
                content_length = int(raw_length or "0")
            except ValueError:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length"})
                return
            if content_length < 0 or content_length > 4096:
                self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Invalid body size"})
                return
            if content_length:
                self.rfile.read(content_length)

            mode = parse_qs(parsed_url.query).get("fixture", ["nfd"])[0]
            if mode == "invalid":
                self.send_bytes(
                    HTTPStatus.OK,
                    b"{",
                    "application/json; charset=utf-8",
                )
                return
            if mode == "miss":
                self.send_json(HTTPStatus.OK, {"reusable_library_file": None})
                return
            filename = (
                unicodedata.normalize("NFC", NFD_FIXTURE_NAME)
                if mode == "nfc"
                else NFD_FIXTURE_NAME
            )
            reusable: dict[str, object] = {
                "file_id": "fixture-file-id",
                "library_file_id": "fixture-library-file-id",
                "file_name": filename,
                "mime_type": "text/plain",
            }
            if mode == "incomplete":
                reusable.pop("library_file_id")
            self.send_json(
                HTTPStatus.OK,
                {"reusable_library_file": reusable, "fixture_sentinel": True},
            )
            return

        if parsed_url.path != "/upload":
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        if not self.origin_is_allowed():
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Origin is not allowed"})
            return

        raw_length = self.headers.get("Content-Length")
        try:
            content_length = int(raw_length or "")
        except ValueError:
            self.send_json(HTTPStatus.LENGTH_REQUIRED, {"error": "Content-Length is required"})
            return
        if content_length < 0 or content_length > MAX_UPLOAD_BYTES:
            self.send_json(
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                {"error": f"Request exceeds the {MAX_UPLOAD_BYTES}-byte local fixture limit"},
            )
            return

        body = self.rfile.read(content_length)
        if len(body) != content_length:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Incomplete request body"})
            return
        try:
            files = parse_multipart(body, self.headers.get("Content-Type", ""))
        except ValueError as error:
            self.send_json(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": str(error)})
            return

        source = parse_qs(parsed_url.query).get("source", [""])[0]
        response: dict[str, object] = {
            "ok": True,
            "source": source,
            "requestOrigin": self.headers.get("Origin", ""),
            "serverOrigin": f"http://127.0.0.1:{self.fixture_server.server_port}",
            "fileCount": len(files),
            "files": files,
        }
        response_format = parse_qs(parsed_url.query).get("format", ["json"])[0]
        if response_format == "html":
            pretty_response = json.dumps(response, ensure_ascii=False, indent=2)
            encoded_response = base64.b64encode(
                json.dumps(response, ensure_ascii=True).encode("ascii")
            ).decode("ascii")
            document = (
                "<!doctype html><meta charset=\"utf-8\"><title>Upload result</title>"
                "<style>body{font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap}</style>"
                f"<pre>{html.escape(pretty_response)}</pre>"
                "<script>parent.postMessage({channel:'nfc-upload-fixture',"
                "type:'native-form-result',payload:JSON.parse(atob('"
                f"{encoded_response}'))}},'*')</script>"
            ).encode("utf-8")
            self.send_bytes(HTTPStatus.OK, document, "text/html; charset=utf-8")
            return
        self.send_json(HTTPStatus.OK, response)


class FixtureServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 32

    def __init__(self, port: int, peer_port: int):
        self.peer_port = peer_port
        self._request_slots = threading.BoundedSemaphore(MAX_CONCURRENT_REQUESTS)
        super().__init__(("127.0.0.1", port), FixtureHandler)

    def get_request(self):  # type: ignore[no-untyped-def]
        request, client_address = super().get_request()
        request.settimeout(SOCKET_TIMEOUT_SECONDS)
        return request, client_address

    def process_request(self, request, client_address):  # type: ignore[no-untyped-def]
        if not self._request_slots.acquire(blocking=False):
            request.close()
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._request_slots.release()
            raise

    def process_request_thread(self, request, client_address):  # type: ignore[no-untyped-def]
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._request_slots.release()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--ports",
        metavar=("PRIMARY", "SECONDARY"),
        type=int,
        nargs=2,
        default=(8765, 8766),
        help="distinct loopback ports (default: 8765 8766)",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    primary_port, secondary_port = args.ports
    if primary_port == secondary_port or any(not 1 <= port <= 65535 for port in args.ports):
        raise SystemExit("--ports must be two distinct integers from 1 through 65535")

    servers = (
        FixtureServer(primary_port, secondary_port),
        FixtureServer(secondary_port, primary_port),
    )
    threads = [
        threading.Thread(target=server.serve_forever, name=f"fixture-{server.server_port}")
        for server in servers
    ]
    for thread in threads:
        thread.start()

    print("NFC upload fixtures are available only on the local loopback interface:")
    print(f"  primary:   http://127.0.0.1:{primary_port}/")
    print(f"  secondary: http://127.0.0.1:{secondary_port}/")
    print(f"Upload bodies are limited to {MAX_UPLOAD_BYTES} bytes, hashed in memory, and discarded.")
    print("Press Ctrl-C to stop both servers.")
    try:
        for thread in threads:
            thread.join()
    except KeyboardInterrupt:
        print("\nStopping fixture servers...")
    finally:
        for server in servers:
            server.shutdown()
            server.server_close()
        for thread in threads:
            thread.join()


if __name__ == "__main__":
    main()
