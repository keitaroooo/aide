import { spawnSync } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

const webDir = path.dirname(fileURLToPath(import.meta.url));

/** Local dev only. Add/complete writes task-list.md and syncs production D1. */
function localTasks(): Plugin {
  const repo =
    process.env.KEITARO_YAMAGUCHI ?? path.resolve(webDir, "../../keitaro-yamaguchi");
  const completeScript = path.join(repo, ".agent/scripts/complete_task_from_aide.py");
  const homeScript = path.join(repo, ".agent/scripts/home_from_md_for_aide.py");
  const boardScript = path.join(repo, ".agent/scripts/board_messages_from_aide.py");
  const boardChatScript = path.join(repo, ".agent/scripts/board_chat_via_agent.py");
  const progressScript = path.join(repo, ".agent/scripts/append_task_progress_from_aide.py");

  function spawnPython(script: string, args: string[] = []) {
    return spawnSync("python3", [script, ...args], {
      encoding: "utf8",
      cwd: repo,
      env: { ...process.env, KEITARO_YAMAGUCHI: repo },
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
      const run = spawnPython(script, args(body));
      res.setHeader("content-type", "application/json");
      if (run.status !== 0) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: (run.stderr || run.stdout || "failed").trim() }));
        return;
      }
      res.end(run.stdout || "{}");
    });
  }

  return {
    name: "aide-local-tasks",
    configureServer(server) {
      server.middlewares.use("/__local/home", (req, res) => {
        if (req.method !== "GET" && req.method !== "POST") {
          res.statusCode = 405;
          res.end();
          return;
        }
        const run = spawnPython(homeScript);
        res.setHeader("content-type", "application/json");
        if (run.status !== 0) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: (run.stderr || run.stdout || "failed").trim() }));
          return;
        }
        res.end(run.stdout || "{}");
      });
      server.middlewares.use("/__local/complete", (req, res) => {
        runScript(req, res, completeScript, (body) => [
          "--source-ref",
          body.source_ref ?? "",
          "--title",
          body.title ?? "",
          "--notes",
          body.notes ?? "",
        ]);
      });
      server.middlewares.use("/__local/add", (req, res) => {
        runScript(req, res, completeScript, (body) => [
          "--add",
          "--domain",
          body.domain ?? "",
          "--section",
          body.section ?? "TODO",
          "--title",
          body.title ?? "",
        ]);
      });
      server.middlewares.use("/__local/move", (req, res) => {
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
      });
      server.middlewares.use("/__local/board/list", (req, res) => {
        runScript(req, res, boardScript, (body) => [
          "--list",
          "--source-ref",
          body.source_ref ?? "",
          "--notes",
          body.notes ?? "",
        ]);
      });
      server.middlewares.use("/__local/board/append", (req, res) => {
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
      });
      server.middlewares.use("/__local/board/chat", (req, res) => {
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
      });
      server.middlewares.use("/__local/progress", (req, res) => {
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
      includeAssets: ["icon.svg"],
      manifest: {
        name: "Aide",
        short_name: "Aide",
        description: "話すだけで、やることを整える",
        theme_color: "#1a3a2f",
        background_color: "#f3efe6",
        display: "standalone",
        start_url: "/",
        icons: [
          {
            src: "/icon.svg",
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
