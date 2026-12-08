import type { Task } from "./api";
import { fileOf } from "../organize";

export type TaskFileResolveMap = Record<string, string>;

export type TaskFileResolve = {
  map: TaskFileResolveMap;
  /** Current tasks/*.md `file=` path — used to resolve relative links. */
  contextFile?: string;
};

export function tasksFromBuckets(buckets: {
  inbox: Task[];
  soon: Task[];
  should: Task[];
  someday: Task[];
}): Task[] {
  return [...buckets.inbox, ...buckets.soon, ...buckets.should, ...buckets.someday];
}

/** Keys: full `file=` path, `domain/tasks/name.md` suffix, basename (first wins). */
export function buildTaskFileResolveMap(tasks: Task[]): TaskFileResolveMap {
  const map: TaskFileResolveMap = {};
  for (const t of tasks) {
    const file = fileOf(t.notes);
    if (!file || !/\/tasks\/[^/]+\.md$/i.test(file)) continue;
    map[file] = t.id;
    const tasksIdx = file.indexOf("/tasks/");
    if (tasksIdx >= 0) {
      map[file.slice(tasksIdx + 1)] = t.id;
    }
    const base = file.split("/").pop();
    if (base && map[base] === undefined) map[base] = t.id;
  }
  return map;
}

function dirname(filePath: string): string {
  const i = filePath.lastIndexOf("/");
  return i < 0 ? "" : filePath.slice(0, i);
}

function normalizeRepoPath(parts: string[]): string {
  const out: string[] = [];
  for (const part of parts) {
    if (part === "." || part === "") continue;
    if (part === "..") {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join("/");
}

export function resolveRelativeTaskPath(href: string, contextFile?: string): string | null {
  const raw = href.trim().replace(/\\/g, "/").split("#")[0]?.split("?")[0] ?? "";
  if (!raw.endsWith(".md")) return null;
  let path = raw.replace(/^\.\//, "");
  if (path.startsWith("/")) path = path.slice(1);
  if (!path.includes("..") && path.includes("/")) return path;
  if (!contextFile) return path.includes("/") ? path : null;
  const joined =
    path.includes("/") || path.startsWith("..")
      ? normalizeRepoPath([...dirname(contextFile).split("/"), ...path.split("/")])
      : normalizeRepoPath([...dirname(contextFile).split("/"), path]);
  return joined || null;
}

export function taskMarkdownPathLooksResolvable(href: string, contextFile?: string): boolean {
  const raw = href.trim().replace(/\\/g, "/");
  if (!raw.endsWith(".md")) return false;
  if (/\/tasks\/[^/]+\.md$/i.test(raw)) return true;
  if (contextFile?.includes("/tasks/")) {
    return !raw.includes("://");
  }
  return false;
}

export function lookupKeysForTaskMarkdown(href: string, contextFile?: string): string[] {
  if (!taskMarkdownPathLooksResolvable(href, contextFile)) return [];
  const keys: string[] = [];
  const resolved = resolveRelativeTaskPath(href, contextFile);
  if (resolved) {
    keys.push(resolved);
    const ti = resolved.indexOf("/tasks/");
    if (ti >= 0) keys.push(resolved.slice(ti + 1));
  }
  const base = href.trim().replace(/\\/g, "/").split("#")[0]?.split("?")[0]?.split("/").pop();
  if (base?.endsWith(".md")) keys.push(base);
  return [...new Set(keys.filter(Boolean))];
}

export function resolveTaskIdFromHref(
  href: string,
  map: TaskFileResolveMap,
  contextFile?: string,
): string | undefined {
  for (const key of lookupKeysForTaskMarkdown(href, contextFile)) {
    const id = map[key];
    if (id) return id;
  }
  return undefined;
}