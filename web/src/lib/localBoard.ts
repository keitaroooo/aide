import type { Task } from "./api";
import { fileOf } from "../organize";

export type LocalBoardMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  parent_id: string | null;
  created_at: string;
};

export function usesLocalFileBoard(task: Task): boolean {
  if (!import.meta.env.DEV) return false;
  if (fileOf(task.notes).includes("/tasks/")) return true;
  const ref = task.source_ref ?? "";
  return /(?:^md:)?[^:]*\/tasks\/[^/]+\.md/.test(ref);
}

function taskPayload(task: Task) {
  return {
    source_ref: task.source_ref ?? "",
    title: task.title,
    notes: task.notes ?? "",
  };
}

export async function localBoardList(
  task: Task,
): Promise<{
  matched: boolean;
  messages: LocalBoardMessage[];
  next_step?: string;
  progress?: string[];
  work_chat?: string;
  error?: string;
}> {
  const res = await fetch("/__local/board/list", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(taskPayload(task)),
  });
  const body = (await res.json().catch(() => ({}))) as {
    matched?: boolean;
    messages?: LocalBoardMessage[];
    next_step?: string;
    progress?: string[];
    work_chat?: string;
    error?: string;
  };
  if (!res.ok) return { matched: false, messages: [], error: body.error || "board list failed" };
  const workChat = body.work_chat?.trim();
  return {
    matched: !!body.matched,
    messages: body.messages ?? [],
    next_step: body.next_step,
    progress: body.progress,
    work_chat: workChat || undefined,
    error: body.error,
  };
}

export async function localBoardAppend(
  task: Task,
  row: {
    role: "user" | "assistant";
    content: string;
    parent_id?: string | null;
    id?: string;
  },
): Promise<LocalBoardMessage> {
  const res = await fetch("/__local/board/append", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...taskPayload(task),
      role: row.role,
      content: row.content,
      parent_id: row.parent_id ?? "",
      id: row.id ?? "",
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    matched?: boolean;
    message?: LocalBoardMessage;
    error?: string;
  };
  if (!res.ok || !body.matched || !body.message) {
    throw new Error(body.error || "board append failed");
  }
  return body.message;
}

export async function localBoardChat(
  task: Task,
  params: {
    content: string;
    quote?: string;
    history: Array<{ role: string; content: string }>;
  },
  signal?: AbortSignal,
): Promise<{ reply: string; used: string; progress_line: string }> {
  const res = await fetch("/__local/board/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: task.title,
      content: params.content,
      quote: params.quote ?? "",
      history_json: JSON.stringify(params.history),
    }),
    signal,
  });
  const body = (await res.json().catch(() => ({}))) as {
    reply?: string;
    used?: string;
    progress_line?: string;
    error?: string;
  };
  if (!res.ok || body.error || !body.reply) {
    throw new Error(body.error || "board chat failed");
  }
  return {
    reply: body.reply,
    used: body.used ?? "agent",
    progress_line: body.progress_line ?? "ボード返答",
  };
}

export async function localAppendProgress(
  task: Task,
  line: string,
  nextStep?: string,
): Promise<void> {
  await fetch("/__local/progress", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...taskPayload(task),
      line,
      next_step: nextStep ?? "",
    }),
  });
}

export async function localRenameTask(
  task: Task,
  fromTitle: string,
  toTitle: string,
): Promise<{
  matched: boolean;
  renamed?: boolean;
  to?: string;
  error?: string;
}> {
  const res = await fetch("/__local/rename", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      source_ref: task.source_ref ?? "",
      notes: task.notes ?? "",
      from_title: fromTitle,
      to_title: toTitle,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    matched?: boolean;
    renamed?: boolean;
    to?: string;
    error?: string;
  };
  if (!res.ok) throw new Error(body.error || "名前変更できなかった");
  return {
    matched: Boolean(body.matched),
    renamed: body.renamed,
    to: body.to,
    error: body.error,
  };
}