import { spawn, type ChildProcess } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

const webDir = path.dirname(fileURLToPath(import.meta.url));

/** Local dev only. Add/complete writes keitaro-yamaguchi task-list / tasks md. */
function localTasks(): Plugin {
  const repo =
    process.env.KEITARO_YAMAGUCHI ?? path.resolve(webDir, "../../keitaro-yamaguchi");
  const completeScript = path.join(repo, ".agent/scripts/complete_task_from_aide.py");
  const homeScript = path.join(repo, ".agent/scripts/home_from_md_for_aide.py");
  const boardScript = path.join(repo, ".agent/scripts/board_messages_from_aide.py");
  const boardChatScript = path.join(repo, ".agent/scripts/board_chat_via_agent.py");
  const progressScript = path.join(repo, ".agent/scripts/append_task_progress_from_aide.py");
  const renameScript = path.join(repo, ".agent/scripts/rename_task_from_aide.py");

  type SpawnResult = { status: number | null; stdout: string; stderr: string };

  function spawnPython(script: string, args: string[] = []) {
    const child = spawn("python3", [script, ...args], {
      cwd: repo,
      env: { ...process.env, KEITARO_YAMAGUCHI: repo },
    });
    const promise = new Promise<SpawnResult>((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (c: Buffer | string) => {
        stdout += c;
      });
      child.stderr?.on("data", (c: Buffer | string) => {
        stderr += c;
      });
      child.on("error", reject);
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    return { child, promise };
  }

  function sendSpawnResult(
    req: IncomingMessage | undefined,
    res: ServerResponse | undefined,
    child: ChildProcess,
    promise: Promise<SpawnResult>,
  ) {
    let finished = false;
    const killIfNeeded = () => {
      if (!finished) child.kill();
    };
    // req "close" also fires after a normal POST body end; do not kill the child then.
    req?.on("aborted", killIfNeeded);
    res?.on("close", () => {
      if (!finished && res && !res.writableEnded) killIfNeeded();
    });
    void promise
      .then((run) => {
        finished = true;
        req?.off("aborted", killIfNeeded);
        if (!res || res.writableEnded) return;
        res.setHeader("content-type", "application/json");
        if (run.status !== 0) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: (run.stderr || run.stdout || "failed").trim() }));
          return;
        }
        res.end(run.stdout || "{}");
      })
      .catch((err: Error) => {
        finished = true;
        req?.off("aborted", killIfNeeded);
        if (!res || res.writableEnded) return;
        res.statusCode = 500;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: err.message || "failed" }));
      });
  }

  function runScript(
    req: IncomingMessage,
    res: ServerResponse,
    script: string,
    args: (body: Record<string, string>) => string[],
  ) {
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      let body: Record<string, string> = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "invalid json" }));
        return;
      }
      const { child, promise } = spawnPython(script, args(body));
      sendSpawnResult(req, res, child, promise);
    });
  }

  function localPathname(url: string | undefined): string {
    if (!url) return "";
    const q = url.indexOf("?");
    return q === -1 ? url : url.slice(0, q);
  }

  function respondHome(req: IncomingMessage, res: ServerResponse) {
    const { child, promise } = spawnPython(homeScript);
    sendSpawnResult(req, res, child, promise);
  }

  return {
    name: "aide-local-tasks",
    enforce: "pre",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = localPathname(req.url);
        if (!pathname.startsWith("/__local/")) {
          next();
          return;
        }

        if (pathname === "/__local/home") {
          if (req.method !== "GET" && req.method !== "POST") {
            res.statusCode = 405;
            res.end();
            return;
          }
          if (req.method === "POST") {
            const chunks: Buffer[] = [];
            req.on("data", (c: Buffer) => chunks.push(c));
            req.on("end", () => respondHome(req, res));
            return;
          }
          respondHome(req, res);
          return;
        }

        if (pathname === "/__local/complete") {
          runScript(req, res, completeScript, (body) => [
            "--source-ref",
            body.source_ref ?? "",
            "--title",
            body.title ?? "",
            "--notes",
            body.notes ?? "",
          ]);
          return;
        }
        if (pathname === "/__local/add") {
          runScript(req, res, completeScript, (body) => [
            "--add",
            "--domain",
            body.domain ?? "",
            "--section",
            body.section ?? "TODO",
            "--title",
            body.title ?? "",
          ]);
          return;
        }
        if (pathname === "/__local/move") {
          runScript(req, res, completeScript, (body) => [
            "--move",
            "--source-ref",
            body.source_ref ?? "",
            "--title",
            body.title ?? "",
            "--notes",
            body.notes ?? "",
            "--section",
            body.section ?? "TODO",
            "--before-title",
            body.before_title ?? "",
          ]);
          return;
        }
        if (pathname === "/__local/board/list") {
          runScript(req, res, boardScript, (body) => [
            "--list",
            "--source-ref",
            body.source_ref ?? "",
            "--notes",
            body.notes ?? "",
          ]);
          return;
        }
        if (pathname === "/__local/board/append") {
          runScript(req, res, boardScript, (body) => {
            const out = [
              "--append",
              "--source-ref",
              body.source_ref ?? "",
              "--notes",
              body.notes ?? "",
              "--role",
              body.role ?? "",
              "--content",
              body.content ?? "",
            ];
            if (body.parent_id) out.push("--parent-id", body.parent_id);
            if (body.id) out.push("--id", body.id);
            return out;
          });
          return;
        }
        if (pathname === "/__local/board/chat") {
          runScript(req, res, boardChatScript, (body) => {
            const out = [
              "--title",
              body.title ?? "",
              "--content",
              body.content ?? "",
              "--quote",
              body.quote ?? "",
              "--history-json",
              body.history_json ?? "[]",
            ];
            if (body.workspace?.trim()) out.push("--workspace", body.workspace.trim());
            if (body.mode?.trim()) out.push("--mode", body.mode.trim());
            return out;
          });
          return;
        }
        if (pathname === "/__local/progress") {
          runScript(req, res, progressScript, (body) => {
            const out = [
              "--source-ref",
              body.source_ref ?? "",
              "--title",
              body.title ?? "",
              "--notes",
              body.notes ?? "",
              "--line",
              body.line ?? "",
            ];
            if (body.next_step) out.push("--next-step", body.next_step);
            return out;
          });
          return;
        }
        if (pathname === "/__local/rename") {
          runScript(req, res, renameScript, (body) => [
            "--source-ref",
            body.source_ref ?? "",
            "--notes",
            body.notes ?? "",
            "--from-title",
            body.from_title ?? "",
            "--to-title",
            body.to_title ?? "",
          ]);
          return;
        }

        res.statusCode = 404;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: "not found" }));
      });
    },
  };
}

export default defineConfig({
  plugins: [
    localTasks(),
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: false,
      includeAssets: ["icon.svg", "keitaroooo.svg"],
      manifest: {
        name: "Aide",
        short_name: "Aide",
        description: "話すだけで、やることを整える",
        theme_color: "#f8f9fa",
        background_color: "#f8f9fa",
        display: "standalone",
        start_url: "/",
        icons: [
          {
            src: "/keitaroooo.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
        ],
      },
    }),
  ],
  server: {
    host: "127.0.0.1",
    port: 5180,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8790",
        changeOrigin: true,
      },
    },
  },
});
