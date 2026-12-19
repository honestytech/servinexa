import http from "node:http";
import net from "node:net";
import { once } from "node:events";

export async function studioProxy(
  web: string,
  operator: string,
  api?: string,
  options: {
    authorize?: (authorization: string | undefined, url?: string) => boolean;
    port?: number;
  } = {},
) {
  const sockets = new Set<net.Socket>();
  const destination = (url: string) => {
    const parsed = new URL(url, web);
    let pathname = parsed.pathname;
    let base =
      pathname === "/admin" || pathname.startsWith("/admin/") ? operator : web;
    if (api) {
      const prefix = ["/admin/servinexa-api/", "/servinexa-api/"].find(
        (value) => parsed.pathname.startsWith(value),
      );
      if (prefix) {
        base = api;
        pathname = parsed.pathname.slice(prefix.length - 1);
      }
    }
    const target = new URL(base);
    target.pathname = pathname;
    target.search = parsed.search;
    return target;
  };
  const server = http.createServer((request, response) => {
    if (
      options.authorize &&
      !options.authorize(request.headers.authorization, request.url)
    ) {
      response.writeHead(401, {
        "WWW-Authenticate": 'Basic realm="Private local Studio"',
      });
      response.end();
      return;
    }
    const target = destination(request.url ?? "/");
    const upstream = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        method: request.method,
        path: target.pathname + target.search,
        headers: request.headers,
      },
      (result) => {
        response.writeHead(result.statusCode ?? 502, result.headers);
        result.pipe(response);
      },
    );
    upstream.on("error", () => {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    });
    request.on("aborted", () => upstream.destroy());
    request.pipe(upstream);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (request, socket, head) => {
    if (
      options.authorize &&
      !options.authorize(request.headers.authorization, request.url)
    ) {
      socket.end(
        'HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm="Private local Studio"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      );
      return;
    }
    const target = destination(request.url ?? "/");
    const upstream = net.connect(Number(target.port), target.hostname, () => {
      const headers = request.rawHeaders.reduce(
        (lines, value, index, all) =>
          index % 2 === 0
            ? lines + value + ": " + all[index + 1] + "\r\n"
            : lines,
        "",
      );
      upstream.write(
        `${request.method} ${request.url} HTTP/${request.httpVersion}\r\n${headers}\r\n`,
      );
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    socket.on("close", () => upstream.destroy());
    upstream.on("close", () => socket.destroy());
  });
  server.listen(options.port ?? 0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Owned proxy unavailable");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      const closed = new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}
