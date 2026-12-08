import { type Task } from "./api";
import { columnOf, notesForPlace } from "../organize";

/** TODO / WANT 列（本筋未着手）なら、ボード本筋の初回送信で In Progress に上げる。 */
export function shouldPromoteOnFirstMain(task: Task): boolean {
  return columnOf(task) !== "In Progress";
}

export function promoteToInProgressPatch(task: Task): Pick<Task, "notes" | "horizon"> {
  return {
    notes: notesForPlace(task.notes, "In Progress"),
    horizon: task.horizon === "someday" ? "soon" : task.horizon,
  };
}