"""Default-deny socket egress with fixed address pins, original-host TLS and deadlines."""

import errno
import ipaddress
import logging
import re
import select
import socket
import ssl
import time
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from threading import Event
from urllib.parse import urlsplit

import httpcore
import httpx

_PRIVATE_TRACE = ContextVar("capability_private_http_trace", default=False)


class PrivateTraceFilter(logging.Filter):
    def filter(self, record):
        return not _PRIVATE_TRACE.get()


# httpcore DEBUG traces include raw response headers, which may echo credentials.
for _logger in ("httpcore.connection", "httpcore.http11"):
    logging.getLogger(_logger).addFilter(PrivateTraceFilter())


@contextmanager
def private_trace():
    token = _PRIVATE_TRACE.set(True)
    try:
        yield
    finally:
        _PRIVATE_TRACE.reset(token)


@dataclass(frozen=True)
class EgressPolicy:
    origin: str
    addresses: frozenset[str]
    local_fixture: bool = False

    def __post_init__(self):
        url = urlsplit(self.origin)
        if (
            url.scheme not in ({"http", "https"} if self.local_fixture else {"https"})
            or not url.hostname
            or url.username
            or url.password
            or url.path not in ("", "/")
            or url.query
            or url.fragment
            or not self.addresses
            or len(self.addresses) > 8
        ):
            raise ValueError("Explicit approved origin and address pins required")
        hostname = self.host
        if self.local_fixture:
            if hostname not in {"127.0.0.1", "::1"}:
                raise ValueError(
                    "Local HTTP exception requires a literal loopback host"
                )
        elif hostname.endswith(
            (".internal", ".local", ".localhost", ".")
        ) or hostname in {
            "localhost",
            "metadata",
            "metadata.google.internal",
        }:
            raise ValueError("Internal endpoint names are forbidden")
        for address in self.addresses:
            if "%" in address:
                raise ValueError("Scoped addresses are forbidden")
            ip = ipaddress.ip_address(address)
            if ip.version == 6 and not self.local_fixture:
                raise ValueError("Global IPv6 egress requires separate routing review")
            if isinstance(ip, ipaddress.IPv6Address) and (
                ip.ipv4_mapped or ip.sixtofour or ip.teredo
            ):
                raise ValueError("Translated/tunneled addresses are forbidden")
            if self.local_fixture:
                if not ip.is_loopback or str(ip) != hostname:
                    raise ValueError(
                        "Fixture pins must match the literal loopback host"
                    )
            elif not ip.is_global or ip.is_multicast or ip.is_reserved:
                raise ValueError("Only globally routable address pins are allowed")
        try:
            literal = ipaddress.ip_address(hostname)
        except ValueError:
            if hostname.isdecimal() or not re.fullmatch(
                r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+",
                hostname,
            ):
                raise ValueError("Noncanonical endpoint hosts are forbidden") from None
        else:
            if str(literal) not in self.addresses:
                raise ValueError("Literal host must match its address pin")
        if not 1 <= self.port <= 65535:
            raise ValueError("Invalid port")

    @property
    def host(self):
        return urlsplit(self.origin).hostname.encode("idna").decode("ascii").lower()

    @property
    def port(self):
        url = urlsplit(self.origin)
        return url.port or (80 if url.scheme == "http" else 443)

    def approve(self, url):
        parsed = urlsplit(str(url))
        if (
            parsed.scheme != urlsplit(self.origin).scheme
            or parsed.hostname is None
            or parsed.hostname.encode("idna").decode("ascii").lower() != self.host
            or (parsed.port or (443 if parsed.scheme == "https" else 80)) != self.port
            or parsed.username
            or parsed.password
            or parsed.fragment
        ):
            raise ValueError("Destination does not match the approved origin")


class Deadline:
    def __init__(self, seconds, cancellation):
        self.until = time.monotonic() + seconds
        self.cancellation = cancellation

    def remaining(self):
        if self.cancellation.is_set() or time.monotonic() >= self.until:
            raise httpcore.ReadTimeout("BoundedOrCancelled")
        return min(0.1, self.until - time.monotonic())


class PinnedStream(httpcore.NetworkStream):
    def __init__(self, sock, deadline, host):
        self.sock = sock
        self.deadline = deadline
        self.host = host

    def read(self, max_bytes, timeout=None):
        while True:
            self.sock.settimeout(self.deadline.remaining())
            try:
                return self.sock.recv(min(max_bytes, 4096))
            except TimeoutError:
                continue

    def write(self, buffer, timeout=None):
        remaining = memoryview(buffer)
        while remaining:
            self.sock.settimeout(self.deadline.remaining())
            try:
                sent = self.sock.send(remaining[:4096])
                if sent == 0:
                    raise httpcore.WriteError("ClosedConnection")
                remaining = remaining[sent:]
            except TimeoutError:
                continue

    def start_tls(self, ssl_context, server_hostname=None, timeout=None):
        if (
            server_hostname != self.host
            or not ssl_context.check_hostname
            or ssl_context.verify_mode != ssl.CERT_REQUIRED
        ):
            raise httpcore.ConnectError("UnapprovedTLSIdentity")
        tls = ssl_context.wrap_socket(
            self.sock,
            server_hostname=self.host,
            do_handshake_on_connect=False,
        )
        try:
            while True:
                tls.settimeout(self.deadline.remaining())
                try:
                    tls.do_handshake()
                    return PinnedStream(tls, self.deadline, self.host)
                except TimeoutError:
                    continue
        except Exception:
            tls.close()
            raise

    def get_extra_info(self, info):
        if info == "socket":
            return self.sock
        if info == "server_addr":
            return self.sock.getpeername()
        if info == "ssl_object" and isinstance(self.sock, ssl.SSLSocket):
            return self.sock
        return None

    def close(self):
        self.sock.close()


class PinnedBackend(httpcore.NetworkBackend):
    def __init__(self, policy, deadline):
        self.policy = policy
        self.deadline = deadline

    def connect_tcp(
        self, host, port, timeout=None, local_address=None, socket_options=None
    ):
        if (
            host != self.policy.host
            or port != self.policy.port
            or local_address is not None
        ):
            raise httpcore.ConnectError("UnapprovedDestination")
        address = sorted(self.policy.addresses)[0]
        family = (
            socket.AF_INET6
            if ipaddress.ip_address(address).version == 6
            else socket.AF_INET
        )
        sock = socket.socket(family, socket.SOCK_STREAM)
        try:
            # Literal connect avoids a second DNS lookup or environment proxy.
            sock.setblocking(False)
            result = sock.connect_ex((address, port))
            if result not in {0, errno.EINPROGRESS, errno.EWOULDBLOCK, errno.EALREADY}:
                raise httpcore.ConnectError("ConnectionRejected")
            while result != 0:
                _, writable, exceptional = select.select(
                    [],
                    [sock],
                    [sock],
                    self.deadline.remaining(),
                )
                if writable or exceptional:
                    result = sock.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR)
                    if result != 0:
                        raise httpcore.ConnectError("ConnectionRejected")
            if ipaddress.ip_address(sock.getpeername()[0]) != ipaddress.ip_address(
                address
            ):
                raise httpcore.ConnectError("PeerAddressChanged")
            return PinnedStream(sock, self.deadline, self.policy.host)
        except Exception:
            sock.close()
            raise

    def connect_unix_socket(self, path, timeout=None, socket_options=None):
        raise httpcore.ConnectError("UnixSocketsForbidden")


class ResponseStream(httpx.SyncByteStream):
    def __init__(self, response):
        self.response = response

    def __iter__(self):
        with private_trace():
            yield from self.response.iter_stream()

    def close(self):
        with private_trace():
            self.response.close()


class PinnedTransport(httpx.BaseTransport):
    def __init__(self, policy, seconds, *, cancellation=None, ssl_context=None):
        self.policy = policy
        context = ssl_context or ssl.create_default_context()
        if not context.check_hostname or context.verify_mode != ssl.CERT_REQUIRED:
            raise ValueError("TLS verification cannot be disabled")
        self.pool = httpcore.ConnectionPool(
            ssl_context=context,
            max_connections=1,
            max_keepalive_connections=0,
            retries=0,
            network_backend=PinnedBackend(
                policy,
                Deadline(
                    seconds, cancellation if cancellation is not None else Event()
                ),
            ),
        )

    def handle_request(self, request):
        self.policy.approve(request.url)
        with private_trace():
            response = self.pool.handle_request(
                httpcore.Request(
                    request.method,
                    str(request.url),
                    headers=request.headers.raw,
                    content=request.stream,
                    extensions=request.extensions,
                )
            )
        return httpx.Response(
            response.status,
            headers=response.headers,
            stream=ResponseStream(response),
            extensions=response.extensions,
        )

    def close(self):
        with private_trace():
            self.pool.close()
