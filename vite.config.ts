import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import type { Plugin, WebSocketClient } from "vite";

function openCodeAcpDevBridge(): Plugin {
  let child: ChildProcessWithoutNullStreams | undefined;
  let workspace = "";
  let stdoutBuffer = "";
  let activeClient: WebSocketClient | undefined;
  const trustedClients = new WeakSet<object>();

  const publish = (event: string, data: unknown) => {
    activeClient?.send(event, data);
  };

  const stop = () => {
    const current = child;
    child = undefined;
    activeClient = undefined;
    stdoutBuffer = "";
    if (!current) return;
    current.stdin.end();
    if (process.platform === "win32" && current.pid) {
      const killer = spawn("taskkill", ["/PID", String(current.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.unref();
    } else {
      current.kill();
    }
  };

  return {
    name: "magtar-opencode-acp-dev-bridge",
    configureServer(viteServer) {
      viteServer.ws.on("connection", (socket, request) => {
        const host = request.headers.host ?? "";
        const origin = request.headers.origin;
        let sameOrigin = false;
        try {
          sameOrigin = Boolean(origin && new URL(origin).host === host);
        } catch {
          sameOrigin = false;
        }
        const loopbackHost = /^(localhost|127\.0\.0\.1)(:\d+)?$|^\[::1\](:\d+)?$/i.test(host);
        if (!sameOrigin || !loopbackHost) {
          socket.close(1008, "Magtar ACP bridge accepts same-origin loopback clients only.");
          return;
        }
        trustedClients.add(socket);
        socket.on("close", () => {
          if (activeClient?.socket === socket) stop();
        });
      });

      viteServer.ws.on("magtar:opencode-start", ({ requestId }: { requestId: string }, client) => {
        if (!isTrustedClient(trustedClients, client)) return;
        if (child && child.exitCode === null) {
          if (activeClient && activeClient.socket !== client.socket) {
            client.send("magtar:opencode-error", { requestId, message: "OpenCode ACP is already active in another Magtar development tab. Close that tab or disconnect it first." });
            return;
          }
          activeClient = client;
          client.send("magtar:opencode-started", { requestId, workspace });
          return;
        }

        activeClient = client;
        workspace = getOpenCodeWorkspace();
        const isWindows = process.platform === "win32";
        child = isWindows
          ? spawn("cmd.exe", ["/d", "/s", "/c", "opencode acp"], {
              cwd: workspace,
              stdio: "pipe",
              windowsHide: true,
            })
          : spawn("opencode", ["acp"], { cwd: workspace, stdio: "pipe" });

        const started = child;
        stdoutBuffer = "";
        started.stdout.on("data", (chunk: Buffer) => {
          stdoutBuffer += chunk.toString("utf8");
          let newlineIndex = stdoutBuffer.indexOf("\n");
          while (newlineIndex >= 0) {
            const line = stdoutBuffer.slice(0, newlineIndex).trim();
            stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
            if (line) publish("magtar:opencode-line", { line });
            newlineIndex = stdoutBuffer.indexOf("\n");
          }
        });
        started.stderr.on("data", () => {
          // Drain ACP logs without forwarding them to the UI.
        });
        started.on("error", () => {
          publish("magtar:opencode-error", { requestId, message: "Could not start OpenCode ACP. Check that opencode is installed and on PATH." });
          if (child === started) child = undefined;
          if (activeClient === client) activeClient = undefined;
        });
        started.on("exit", (code) => {
          if (child === started) child = undefined;
          if (activeClient === client) {
            publish("magtar:opencode-exit", { code });
            activeClient = undefined;
          }
          stdoutBuffer = "";
        });
        setTimeout(() => {
          if (child === started && started.exitCode === null && started.pid) {
            if (activeClient === client) client.send("magtar:opencode-started", { requestId, workspace });
          }
        }, 50);
      });

      viteServer.ws.on("magtar:opencode-write", ({ payload }: { payload: unknown }, client) => {
        if (!isTrustedClient(trustedClients, client)) return;
        if (activeClient?.socket === client.socket && child && child.exitCode === null) child.stdin.write(`${JSON.stringify(payload)}\n`);
      });

      viteServer.ws.on("magtar:opencode-stop", (_payload: unknown, client) => {
        if (isTrustedClient(trustedClients, client) && activeClient?.socket === client.socket) stop();
      });
      viteServer.httpServer?.once("close", stop);
    },
  };
}

function isTrustedClient(clients: WeakSet<object>, client: { socket?: object }): boolean {
  return Boolean(client.socket && clients.has(client.socket));
}

function getOpenCodeWorkspace(): string {
  const dataRoot = process.env.LOCALAPPDATA ?? (
    process.platform === "darwin"
      ? join(homedir(), "Library", "Application Support")
      : process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share")
  );
  const workspace = join(dataRoot, "Magtar", "dev", "acp-workspace");
  mkdirSync(workspace, { recursive: true });
  return workspace;
}

export default defineConfig({
  plugins: [react(), openCodeAcpDevBridge()],
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
  },
  clearScreen: false,
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    restoreMocks: true,
  },
});
