/** Mirrors web/src/organize.ts — keep in sync for column / notes rules. */
export type Place = "In Progress" | "TODO" | "WANT";

const DETAIL_RE = /(?:^|\s)detail=([\s\S]*)$/;

export function detailOf(notes: string | null | undefined): string {
  return (notes ?? "").match(DETAIL_RE)?.[1]?.trim() ?? "";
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

export function notesForPlace(notes: string | null | undefined, place: Place): string {
  const mark = place === "In Progress" ? "status=In progress" : `place=${place}`;
  return withDetail(`${stripPlace(notes)} ${mark} ord=-1`.trim(), detailOf(notes));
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