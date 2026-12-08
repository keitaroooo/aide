export type Place = "In Progress" | "TODO" | "WANT";

export type OrganizeTask = {
  id: string;
  title: string;
  notes: string | null;
  horizon: string;
};

export type Buckets<T> = {
  inbox: T[];
  soon: T[];
  should: T[];
  someday: T[];
};

export function fileOf(notes: string | null | undefined): string {
  return (notes ?? "").match(/(?:^|\s)file=(\S+)/)?.[1] ?? "";
}

export function isTasksMdFile(file: string): boolean {
  return /\/tasks\/[^/]+\.md$/i.test(file);
}

/** Cursor session title: `作業チャット` in md, else task heading. */
export function cursorChatLabel(task: {
  work_chat?: string | null;
  title: string;
}): string {
  const chat = task.work_chat?.trim();
  if (chat) return chat;
  return task.title.trim();
}

export function columnOf(task: { notes: string | null; horizon: string }): Place {
  const notes = task.notes ?? "";
  const parked = /(?:^|\s)place=(?:TODO|WANT)(?:\s|$)/.test(notes);
  const active =
    /(?:^|\s)kind=task(?:\s|$)/.test(notes) || /(?:^|\s)status=In progress(?:\s|$)/.test(notes);
  if (!parked && active) return "In Progress";
  if (task.horizon === "someday") return "WANT";
  return "TODO";
}

const DETAIL_RE = /(?:^|\s)detail=([\s\S]*)$/;

export function detailOf(notes: string | null | undefined): string {
  return (notes ?? "").match(DETAIL_RE)?.[1]?.trim() ?? "";
}

/** YYYY-MM-DD from due_at, or from `期限はYYYY-MM-DD` in the explanation. */
export function dueOf(task: { due_at?: string | null; notes: string | null }): string | null {
  if (task.due_at && /^\d{4}-\d{2}-\d{2}/.test(task.due_at)) return task.due_at.slice(0, 10);
  const match = detailOf(task.notes).match(/期限は(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

/** Earlier deadline first. A deadline outranks a task with none. */
export function compareDue(
  a: { due_at?: string | null; notes: string | null },
  b: { due_at?: string | null; notes: string | null },
): number {
  const ad = dueOf(a);
  const bd = dueOf(b);
  if (ad && bd && ad !== bd) return ad < bd ? -1 : 1;
  if (ad && !bd) return -1;
  if (!ad && bd) return 1;
  return 0;
}

function withoutDetail(notes: string | null | undefined): string {
  return (notes ?? "").replace(DETAIL_RE, "").replace(/\s+/g, " ").trim();
}

function withDetail(notes: string, detail: string): string {
  return detail ? `${notes} detail=${detail}` : notes;
}

function stripPlace(notes: string | null | undefined): string {
  return withoutDetail(notes)
    .replace(/(?:^|\s)status=In progress(?=\s|$)/g, " ")
    .replace(/(?:^|\s)place=(?:TODO|WANT)(?=\s|$)/g, " ")
    .replace(/(?:^|\s)ord=-?\d+(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Optimistic notes. ord=-1 sorts above file ords (0, 1, …) until the write returns. */
export function notesForPlace(notes: string | null | undefined, place: Place): string {
  const mark = place === "In Progress" ? "status=In progress" : `place=${place}`;
  return withDetail(`${stripPlace(notes)} ${mark} ord=-1`.trim(), detailOf(notes));
}

export function notesWithOrd(notes: string | null | undefined, ord: number): string {
  const base = withoutDetail(notes).replace(/(?:^|\s)ord=-?\d+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
  return withDetail(`${base} ord=${ord}`.trim(), detailOf(notes));
}

function without<T extends { id: string }>(rows: T[], id: string): T[] {
  return rows.filter((row) => row.id !== id);
}

export function moveToColumn<T extends OrganizeTask>(
  buckets: Buckets<T>,
  taskId: string,
  place: Place,
): Buckets<T> | null {
  const task = [...buckets.inbox, ...buckets.soon, ...buckets.should, ...buckets.someday].find(
    (row) => row.id === taskId,
  );
  if (!task) return null;
  const moved = {
    ...task,
    horizon: place === "WANT" ? "someday" : "soon",
    notes: notesForPlace(task.notes, place),
  };
  const next: Buckets<T> = {
    inbox: without(buckets.inbox, taskId),
    soon: without(buckets.soon, taskId),
    should: without(buckets.should, taskId),
    someday: without(buckets.someday, taskId),
  };
  if (place === "WANT") next.someday = [moved, ...next.someday];
  else next.soon = [moved, ...next.soon];
  return next;
}

export function applyOrds<T extends { id: string; notes: string | null }>(
  buckets: Buckets<T>,
  ords: ReadonlyMap<string, number>,
): Buckets<T> {
  const mapRow = (row: T): T => {
    const ord = ords.get(row.id);
    if (ord === undefined) return row;
    return { ...row, notes: notesWithOrd(row.notes, ord) };
  };
  return {
    inbox: buckets.inbox.map(mapRow),
    soon: buckets.soon.map(mapRow),
    should: buckets.should.map(mapRow),
    someday: buckets.someday.map(mapRow),
  };
}

/** Title that should stay under the moved row, in the same markdown file. */
export function beforeTitleIn(list: OrganizeTask[], taskId: string): string {
  const index = list.findIndex((row) => row.id === taskId);
  if (index < 0) return "";
  const file = fileOf(list[index].notes);
  const later = list.slice(index + 1);
  const hit = file.endsWith("task-list.md") ? later.find((row) => fileOf(row.notes) === file) : later[0];
  return hit?.title ?? "";
}
