import { addBoardMessage, listBoardMessages, listBoardThread } from "../db";
import type { BoardMessage, Env, Task, User } from "../types";
import { id } from "../types";

const SYSTEM = `あなたは Aide のタスクボード上のアシスタントです。ユーザーが選んだ1件のタスクについてだけ、簡潔に日本語で答えます。
タスクの完了操作や horizon の変更は行わない。質問への回答・整理・次の一手の提案に集中する。`;

async function callOpenAICompatible(
  env: Env,
  messages: Array<{ role: string; content: string }>,
): Promise<string> {
  const base = (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages,
    }),
  });
  if (!res.ok) throw new Error(`OpenAI error: ${await res.text()}`);
  const data = (await res.json()) as {
    choices: Array<{ message: { content?: string } }>;
  };
  return (data.choices[0]?.message?.content ?? "").trim();
}

async function callWorkersAI(
  env: Env,
  messages: Array<{ role: string; content: string }>,
): Promise<string> {
  if (!env.AI) throw new Error("no AI binding");
  const result = (await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast" as keyof AiModels, {
    messages,
  } as never)) as { response?: string };
  return (result.response ?? "").trim();
}

function heuristicBoardReply(task: Task, message: string): string {
  const snippet = message.trim().slice(0, 200);
  return `（LLM 未設定）タスク「${task.title}」について受け取りました。\n\n> ${snippet}\n\n手元で進めるときは、次の1手をメモに残すとよいです。`;
}

function taskContext(task: Task): string {
  const parts = [`タイトル: ${task.title}`];
  if (task.notes) parts.push(`notes: ${task.notes}`);
  if (task.due_at) parts.push(`期限: ${task.due_at}`);
  return parts.join("\n");
}

export function formatBoardUserContent(userContent: string, quote?: string): string {
  return quote?.trim() ?
      `（選択引用）\n> ${quote.trim()}\n\n${userContent.trim()}`
    : userContent.trim();
}

/** One short line for tasks/*.md ## 経過 */
export function progressLineFromReply(reply: string): string {
  const flat = reply.replace(/\s+/g, " ").trim();
  const max = 100;
  const body = flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  return body ? `ボード: ${body}` : "ボード: 会話を記録";
}

export async function runBoardChatWithHistory(
  env: Env,
  task: Task,
  thread: Array<{ role: string; content: string }>,
  userContent: string,
  quote?: string,
): Promise<{ reply: string; used: "openai" | "workers-ai" | "heuristic"; progress_line: string }> {
  const body = formatBoardUserContent(userContent, quote);

  const messages = [
    { role: "system", content: `${SYSTEM}\n\n${taskContext(task)}` },
    ...thread.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: body },
  ];

  try {
    const used: "openai" | "workers-ai" = env.OPENAI_API_KEY ? "openai" : "workers-ai";
    const reply =
      env.OPENAI_API_KEY ?
        await callOpenAICompatible(env, messages)
      : await callWorkersAI(env, messages);
    const text = reply || "了解です。";
    return { reply: text, used, progress_line: progressLineFromReply(text) };
  } catch {
    const text = heuristicBoardReply(task, body);
    return { reply: text, used: "heuristic", progress_line: progressLineFromReply(text) };
  }
}

export async function runBoardChat(
  env: Env,
  user: User,
  task: Task,
  userContent: string,
  parentId: string | null,
  quote?: string,
): Promise<{ reply: string; used: "openai" | "workers-ai" | "heuristic" }> {
  const thread =
    parentId ?
      await listBoardThread(env.DB, user.id, task.id, parentId)
    : (await listBoardMessages(env.DB, user.id, task.id)).filter((m) => m.parent_id === null);

  const { reply, used } = await runBoardChatWithHistory(env, task, thread, userContent, quote);
  return { reply, used };
}

export async function saveBoardExchange(
  env: Env,
  user: User,
  taskId: string,
  parentId: string | null,
  userContent: string,
  quote: string | undefined,
  task: Task,
): Promise<{ userMsg: BoardMessage; assistantMsg: BoardMessage; used: string }> {
  const body = formatBoardUserContent(userContent, quote);

  const { reply, used } = await runBoardChat(env, user, task, userContent, parentId, quote);

  const userMsg = await addBoardMessage(env.DB, {
    id: id(),
    user_id: user.id,
    task_id: taskId,
    parent_id: parentId,
    role: "user",
    content: body,
  });

  const assistantMsg = await addBoardMessage(env.DB, {
    id: id(),
    user_id: user.id,
    task_id: taskId,
    parent_id: parentId,
    role: "assistant",
    content: reply,
  });

  return { userMsg, assistantMsg, used };
}
