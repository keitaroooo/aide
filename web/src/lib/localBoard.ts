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
): Promise<{ matched: boolean; messages: LocalBoardMessage[]; error?: string }> {
  const res = await fetch("/__local/board/list", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(taskPayload(task)),
  });
  const body = (await res.json().catch(() => ({}))) as {
    matched?: boolean;
    messages?: LocalBoardMessage[];
    error?: string;
  };
  if (!res.ok) return { matched: false, messages: [], error: body.error || "board list failed" };
  return { matched: !!body.matched, messages: body.messages ?? [], error: body.error };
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