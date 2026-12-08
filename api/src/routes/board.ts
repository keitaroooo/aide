import { runBoardChatWithHistory, saveBoardExchange } from "../board";
import {
  addBoardMessage,
  countBoardMainMessages,
  getTask,
  listBoardMessages,
  updateTask,
} from "../db";
import { columnOf, notesForPlace } from "../organize";
import type { Env, Horizon } from "../types";
import { error, id, json } from "../types";
import { requireUser } from "../auth/session";

export async function handleBoard(req: Request, env: Env, path: string): Promise<Response | null> {
  if (path === "/api/board/chat" && req.method === "POST") {
    const user = await requireUser(env, req);
    if (user instanceof Response) return user;
    const body = (await req.json()) as {
      title?: string;
      notes?: string | null;
      due_at?: string | null;
      history?: Array<{ role: string; content: string }>;
      content?: string;
      quote?: string;
    };
    if (!body.title?.trim() || !body.content?.trim()) return error("title and content required");
    const task = {
      id: "",
      user_id: user.id,
      title: body.title.trim(),
      notes: body.notes ?? null,
      horizon: "soon" as Horizon,
      due_at: body.due_at ?? null,
      domain: null,
      status: "open",
      source: "local",
      source_ref: null,
      created_at: "",
      updated_at: "",
    };
    const history = (body.history ?? []).filter(
      (m) => (m.role === "user" || m.role === "assistant") && m.content?.trim(),
    );
    const result = await runBoardChatWithHistory(
      env,
      task,
      history,
      body.content.trim(),
      body.quote,
    );
    return json(result);
  }

  const boardGet = path.match(/^\/api\/tasks\/([^/]+)\/board$/);
  if (boardGet && req.method === "GET") {
    const user = await requireUser(env, req);
    if (user instanceof Response) return user;
    const task = await getTask(env.DB, user.id, boardGet[1]);
    if (!task) return error("not found", 404);
    const messages = await listBoardMessages(env.DB, user.id, task.id);
    return json({ task, messages });
  }

  const boardPost = path.match(/^\/api\/tasks\/([^/]+)\/board\/messages$/);
  if (boardPost && req.method === "POST") {
    const user = await requireUser(env, req);
    if (user instanceof Response) return user;
    const taskId = boardPost[1];
    let task = await getTask(env.DB, user.id, taskId);
    if (!task) return error("not found", 404);

    const body = (await req.json()) as {
      content?: string;
      parent_id?: string | null;
      quote?: string;
    };
    if (!body.content?.trim()) return error("content required");

    const parentId = body.parent_id?.trim() || null;
    let promoted = false;

    if (!parentId && columnOf(task) !== "In Progress") {
      const mainCount = await countBoardMainMessages(env.DB, user.id, taskId);
      if (mainCount === 0) {
        const updated = await updateTask(env.DB, user.id, taskId, {
          notes: notesForPlace(task.notes, "In Progress"),
          horizon: (task.horizon === "someday" ? "soon" : task.horizon) as Horizon,
        });
        if (updated) {
          task = updated;
          promoted = true;
        }
      }
    }

    const { userMsg, assistantMsg, used } = await saveBoardExchange(
      env,
      user,
      taskId,
      parentId,
      body.content.trim(),
      body.quote,
      task,
    );

    return json({
      messages: [userMsg, assistantMsg],
      task,
      promoted,
      used,
    });
  }

  const boardReturn = path.match(/^\/api\/tasks\/([^/]+)\/board\/return$/);
  if (boardReturn && req.method === "POST") {
    const user = await requireUser(env, req);
    if (user instanceof Response) return user;
    const taskId = boardReturn[1];
    const task = await getTask(env.DB, user.id, taskId);
    if (!task) return error("not found", 404);

    const body = (await req.json()) as { digression_id?: string; summary?: string };
    const digressionId = body.digression_id?.trim();
    const summary = body.summary?.trim();
    if (!digressionId || !summary) return error("digression_id and summary required");

    const userMsg = await addBoardMessage(env.DB, {
      id: id(),
      user_id: user.id,
      task_id: taskId,
      parent_id: null,
      role: "user",
      content: `（寄り道から本筋へ）\n${summary}`,
    });
    const assistantMsg = await addBoardMessage(env.DB, {
      id: id(),
      user_id: user.id,
      task_id: taskId,
      parent_id: null,
      role: "assistant",
      content: "本筋に戻しました。続きをどうぞ。",
    });

    return json({ messages: [userMsg, assistantMsg], task });
  }

  return null;
}