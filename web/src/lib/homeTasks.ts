import { columnOf } from "../organize";
import { client, type Task } from "./api";

export type HomeBuckets = {
  inbox: Task[];
  soon: Task[];
  should: Task[];
  someday: Task[];
};

function isLocalHomePayload(data: unknown): data is HomeBuckets & { source: "md" } {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  if (d.source !== "md") return false;
  return (
    Array.isArray(d.inbox) &&
    Array.isArray(d.soon) &&
    Array.isArray(d.should) &&
    Array.isArray(d.someday)
  );
}

export function isInProgressTask(t: Task): boolean {
  return columnOf(t) === "In Progress";
}

export function openTasks(buckets: HomeBuckets): Task[] {
  return [...buckets.inbox, ...buckets.should, ...buckets.soon];
}

export function allHomeTasks(buckets: HomeBuckets): Task[] {
  return [
    ...buckets.inbox,
    ...buckets.soon,
    ...buckets.should,
    ...buckets.someday,
  ];
}

/** Same buckets as HomePage list (dev: md home; prod: API). */
export async function loadHomeBuckets(): Promise<HomeBuckets> {
  if (import.meta.env.DEV) {
    const res = await fetch("/__local/home", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const ct = res.headers.get("content-type") ?? "";
    let data: unknown = null;
    if (ct.includes("application/json")) {
      data = await res.json().catch(() => null);
    }
    if (!res.ok || !isLocalHomePayload(data)) {
      throw new Error("home load failed");
    }
    const items = [
      ...data.inbox,
      ...data.soon,
      ...data.should,
      ...data.someday,
    ];
    if (items.length) {
      void client
        .importMdLists(
          items.map((t) => ({
            title: t.title,
            source_ref: t.source_ref ?? "",
            notes: t.notes,
            horizon: t.horizon,
            done: t.status === "done",
          })),
        )
        .catch(() => {});
    }
    return {
      inbox: data.inbox,
      soon: data.soon,
      should: data.should,
      someday: data.someday,
    };
  }
  const data = await client.home();
  return {
    inbox: data.inbox ?? [],
    soon: data.soon,
    should: data.should,
    someday: data.someday ?? [],
  };
}