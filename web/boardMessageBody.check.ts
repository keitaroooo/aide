import assert from "node:assert/strict";
import { segmentBoardMessageContent } from "./src/lib/boardMessageBody.tsx";
import {
  buildTaskFileResolveMap,
  resolveTaskIdFromHref,
} from "./src/lib/taskFileResolve.ts";

const segs = segmentBoardMessageContent(
  "Hi\n![pic](https://ex.com/a.png)\nGo [docs](https://ex.com/d) or https://ex.com/bare",
);
assert.equal(segs[0].type, "text");
assert.match((segs[0] as { value: string }).value, /^Hi\n/);
assert.deepEqual(segs[1], {
  type: "image",
  alt: "pic",
  src: "https://ex.com/a.png",
});
assert.deepEqual(segs[2], { type: "text", value: "\nGo " });
assert.deepEqual(segs[3], {
  type: "link",
  label: "docs",
  href: "https://ex.com/d",
});
assert.deepEqual(segs[4], { type: "text", value: " or " });
assert.deepEqual(segs[5], {
  type: "link",
  label: "https://ex.com/bare",
  href: "https://ex.com/bare",
});
assert.deepEqual(segmentBoardMessageContent("![x](javascript:alert(1))")[0], {
  type: "imageAlt",
  alt: "x",
});
assert.deepEqual(segmentBoardMessageContent("see [tasks](../tasks/foo.md)")[0], {
  type: "text",
  value: "see ",
});
assert.deepEqual(segmentBoardMessageContent("see [tasks](../tasks/foo.md)")[1], {
  type: "localLink",
  label: "tasks",
  path: "../tasks/foo.md",
});
assert.deepEqual(segmentBoardMessageContent("**bold** and `code`")[0], {
  type: "text",
  value: "**bold** and `code`",
});

const map = buildTaskFileResolveMap([
  {
    id: "task-abc",
    title: "Foo",
    notes: "file=engineering/tasks/foo.md domain=engineering",
    horizon: "should",
    status: "open",
    source: "md_list",
  },
]);
assert.equal(
  resolveTaskIdFromHref(
    "../tasks/foo.md",
    map,
    "engineering/tasks/parent.md",
  ),
  "task-abc",
);
assert.equal(
  resolveTaskIdFromHref("foo.md", map, "engineering/tasks/parent.md"),
  "task-abc",
);
assert.equal(resolveTaskIdFromHref("foo.md", map, "health/task-list.md"), undefined);