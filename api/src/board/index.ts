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

export async function runBoardChat(
  env: Env,
  user: User,
  task: Task,
  userContent: string,
  parentId: string | null,
  quote?: string,
): Promise<{ reply: string; used: "openai" | "workers-ai" | "heuristic" }> {
  const body =
    quote?.trim() ?
      `（選択引用）\n> ${quote.trim()}\n\n${userContent.trim()}`
    : userContent.trim();

  const thread =
    parentId ?
      await listBoardThread(env.DB, user.id, task.id, parentId)
    : (await listBoardMessages(env.DB, user.id, task.id)).filter((m) => m.parent_id === null);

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
    return { reply: reply || "了解です。", used };
  } catch {
    return { reply: heuristicBoardReply(task, body), used: "heuristic" };
  }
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
  const body =
    quote?.trim() ?
      `（選択引用）\n> ${quote.trim()}\n\n${userContent.trim()}`
    : userContent.trim();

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
