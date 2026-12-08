import assert from "node:assert/strict";
import {
  applyOrds,
  beforeTitleIn,
  columnOf,
  compareDue,
  cursorChatLabel,
  detailOf,
  dueOf,
  isTasksMdFile,
  moveToColumn,
  notesForPlace,
} from "./src/organize.ts";
import { promoteToInProgressPatch, shouldPromoteOnFirstMain } from "./src/lib/promote.ts";

const buckets = {
  inbox: [],
  soon: [
    {
      id: "a",
      title: "歯科",
      notes: "domain=health file=health/task-list.md ord=0",
      horizon: "soon",
    },
    {
      id: "b",
      title: "ドック",
      notes: "domain=health file=health/task-list.md ord=1",
      horizon: "soon",
    },
  ],
  should: [],
  someday: [
    {
      id: "c",
      title: "ポーチ",
      notes: "domain=health file=health/task-list.md ord=0",
      horizon: "someday",
    },
  ],
};

const moved = moveToColumn(buckets, "a", "WANT");
assert.ok(moved);
assert.equal(moved.soon.length, 1);
assert.equal(moved.someday[0].id, "a");
assert.equal(moved.someday[0].horizon, "someday");
assert.match(moved.someday[0].notes ?? "", /place=WANT/);
assert.equal(columnOf(moved.someday[0]), "WANT");
assert.equal(notesForPlace("domain=health status=In progress detail=株主優待", "TODO"), "domain=health place=TODO ord=-1 detail=株主優待");
assert.equal(detailOf("domain=assets ord=-1 detail=5884の株主優待"), "5884の株主優待");
assert.equal(dueOf({ notes: "detail=期限は2026-06-30", due_at: null }), "2026-06-30");
assert.equal(dueOf({ notes: "", due_at: "2026-12-01T00:00:00.000Z" }), "2026-12-01");
assert.ok(
  compareDue({ notes: "detail=期限は2026-06-30", due_at: null }, { notes: "", due_at: null }) < 0,
);
assert.ok(
  compareDue(
    { notes: "detail=期限は2026-06-30", due_at: null },
    { notes: "detail=期限は2026-12-01", due_at: null },
  ) < 0,
);
const doing = moveToColumn(buckets, "b", "In Progress");
assert.ok(doing);
assert.equal(doing.soon[0].id, "b");
assert.match(doing.soon[0].notes ?? "", /status=In progress/);
assert.equal(columnOf(doing.soon[0]), "In Progress");
assert.equal(notesForPlace(moved.someday[0].notes, "TODO"), "domain=health file=health/task-list.md place=TODO ord=-1");

const ordered = [moved.someday[0], moved.someday[1]];
assert.equal(beforeTitleIn(ordered, "a"), "ポーチ");

const renumbered = applyOrds(moved, new Map([["b", 0]]));
assert.match(renumbered.soon[0].notes ?? "", /ord=0/);
assert.doesNotMatch(renumbered.soon[0].notes ?? "", /ord=1/);

const todoTask = {
  id: "t",
  title: "x",
  notes: "domain=health place=TODO ord=0",
  horizon: "soon",
  due_at: null,
  status: "open",
  source: "md_list",
};
assert.equal(shouldPromoteOnFirstMain(todoTask), true);
assert.match(promoteToInProgressPatch(todoTask).notes ?? "", /status=In progress/);
assert.equal(shouldPromoteOnFirstMain({ ...todoTask, notes: "status=In progress ord=0" }), false);

assert.equal(cursorChatLabel({ title: "見出し", work_chat: "" }), "見出し");
assert.equal(cursorChatLabel({ title: "見出し", work_chat: "チャット" }), "チャット");
assert.equal(isTasksMdFile("engineering/tasks/foo.md"), true);
assert.equal(isTasksMdFile("health/task-list.md"), false);

console.log("organize check ok");
