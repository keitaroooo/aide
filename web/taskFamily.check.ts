import assert from "node:assert/strict";
import type { Task } from "./src/lib/api";
import { nestTasksByParent, taskFamilyNav } from "./src/lib/homeTasks";

function t(
  id: string,
  title: string,
  notes: string,
  parent_file?: string,
): Task {
  return {
    id,
    title,
    notes,
    horizon: "soon",
    due_at: null,
    status: "open",
    source: "md_list",
    parent_file,
  };
}

const home = [
  t("p", "親タスク", "file=engineering/tasks/parent.md kind=task"),
  t("c1", "子A", "file=engineering/tasks/child-a.md kind=task", "engineering/tasks/parent.md"),
  t("c2", "子B", "file=engineering/tasks/child-b.md kind=task", "engineering/tasks/parent.md"),
];

const child = home[1];
const navChild = taskFamilyNav(child, home);
assert.equal(navChild.parent?.id, "p");
assert.equal(navChild.children.length, 0);

const navParent = taskFamilyNav(home[0], home);
assert.equal(navParent.parent, null);
assert.deepEqual(
  navParent.children.map((x) => x.id),
  ["c1", "c2"],
);

assert.equal(taskFamilyNav(t("x", "orphan", "file=health/tasks/x.md"), home).parent, null);

const nested = nestTasksByParent(home);
assert.deepEqual(
  nested.map((r) => ({ id: r.task.id, depth: r.depth })),
  [
    { id: "p", depth: 0 },
    { id: "c1", depth: 1 },
    { id: "c2", depth: 1 },
  ],
);

const orphanChild = t(
  "o",
  "orphan child",
  "file=engineering/tasks/orphan.md",
  "engineering/tasks/missing-parent.md",
);
assert.deepEqual(nestTasksByParent([home[0], orphanChild, ...home.slice(1)]).map((r) => r.task.id), [
  "p",
  "c1",
  "c2",
  "o",
]);

console.log("taskFamily.check: ok");