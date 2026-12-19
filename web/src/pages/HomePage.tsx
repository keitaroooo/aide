import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  client,
  DOMAINS,
  domainOf,
  type CatalogGroup,
  type CatalogItem,
  type Domain,
  type Horizon,
  type Task,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import { BoardMessageBody } from "../lib/boardMessageBody";
import { buildTaskFileResolveMap, type TaskFileResolveMap } from "../lib/taskFileResolve";
import { EditableTaskTitle } from "../lib/editableTaskTitle";
import { localRenameTask, usesLocalFileBoard } from "../lib/localBoard";
import { nestTasksByParent } from "../lib/homeTasks";
import { AIDE_ROLE } from "../lib/principle";
import {
  applyOrds,
  beforeTitleIn,
  columnOf,
  detailOf,
  dueOf,
  compareDue,
  moveToColumn,
  type Place,
} from "../organize";

type CalEvent = { id: string; title: string; start_at: string | null; day?: string };

type LocalHomePayload = {
  inbox: Task[];
  soon: Task[];
  should: Task[];
  someday: Task[];
  catalog?: CatalogGroup[];
  today?: string;
  timezone?: string;
  source: "md";
  error?: string;
};

function isLocalHomePayload(data: unknown): data is LocalHomePayload {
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

function formatDayLabel(ymd: string, today: string, timeZone: string): string {
  if (ymd === today) return "今日";
  const tomYmd = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
  if (ymd === tomYmd) return "明日";
  const d = new Date(`${ymd}T12:00:00`);
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone,
    weekday: "short",
    month: "numeric",
    day: "numeric",
  }).format(d);
}

function formatEventTime(startAt: string | null, timeZone: string): string {
  if (!startAt) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(startAt)) return "終日";
  const d = new Date(startAt);
  if (Number.isNaN(d.getTime())) return startAt;
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function groupByDay(events: CalEvent[]): Array<{ day: string; items: CalEvent[] }> {
  const map = new Map<string, CalEvent[]>();
  for (const ev of events) {
    const day = ev.day || (ev.start_at ? ev.start_at.slice(0, 10) : "");
    if (!day) continue;
    const list = map.get(day) ?? [];
    list.push(ev);
    map.set(day, list);
  }
  return [...map.entries()].map(([day, items]) => ({ day, items }));
}

function sortTasks(a: Task, b: Task): number {
  const aDue = a.due_at ? 0 : 1;
  const bDue = b.due_at ? 0 : 1;
  if (aDue !== bDue) return aDue - bDue;
  if (a.due_at && b.due_at && a.due_at !== b.due_at) {
    return a.due_at < b.due_at ? -1 : 1;
  }
  return 0;
}

function byDomain(tasks: Task[], labels: readonly Domain[]): Task[] {
  if (labels.length === 0) return tasks;
  return tasks.filter((t) => {
    const d = domainOf(t);
    return d != null && labels.includes(d);
  });
}

function isInProgress(t: Task): boolean {
  return columnOf(t) === "In Progress";
}

function isCatalogTask(t: Task): boolean {
  return t.source === "catalog" || (t.source_ref?.startsWith("catalog:") ?? false);
}

function excludeCatalog(tasks: Task[]): Task[] {
  return tasks.filter((t) => !isCatalogTask(t));
}

const STATUS_TRUNCATE = 100;

function truncateStatus(text: string, max = STATUS_TRUNCATE): string {
  const raw = text.trim();
  if (!raw) return "";
  if (raw.includes("](") || raw.includes("https://")) return raw;
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

function taskStatusLines(t: Task): { current: string; next: string } {
  return {
    current: truncateStatus(t.last_progress ?? ""),
    next: truncateStatus(t.next_step ?? ""),
  };
}

const DOMAIN_ORDER = ["assets", "engineering", "health", "self", "trip", "career", "works"];

function ordOf(t: Task): number | null {
  const m = (t.notes ?? "").match(/(?:^|\s)ord=(-?\d+)/);
  return m ? Number(m[1]) : null;
}

function domainKey(t: Task): string {
  return (t.notes ?? "").match(/(?:^|\s)domain=([a-z]+)/i)?.[1]?.toLowerCase() ?? "";
}

function fileOf(t: Task): string {
  return (t.notes ?? "").match(/(?:^|\s)file=(\S+)/)?.[1] ?? "";
}

function sortSection(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    const byDue = compareDue(a, b);
    if (byDue !== 0) return byDue;
    const ao = ordOf(a);
    const bo = ordOf(b);
    if (ao != null && bo != null) {
      if (ao !== bo) return ao - bo;
      const ad = DOMAIN_ORDER.indexOf(domainKey(a));
      const bd = DOMAIN_ORDER.indexOf(domainKey(b));
      const ai = ad < 0 ? DOMAIN_ORDER.length : ad;
      const bi = bd < 0 ? DOMAIN_ORDER.length : bd;
      if (ai !== bi) return ai - bi;
      return 0;
    }
    if (ao != null) return -1;
    if (bo != null) return 1;
    return sortTasks(a, b);
  });
}

const PLACE_TONE: Record<Place, string> = {
  "In Progress": "place-progress",
  TODO: "place-todo",
  WANT: "place-want",
};

const LS_HOME_IN_PROGRESS_COLLAPSED = "aide.home.inProgressCollapsed";
const LS_HOME_IN_PROGRESS_COLLAPSED_LEGACY = "aide.home.progressCollapsed";
const LS_HOME_TODO_COLLAPSED = "aide.home.todoCollapsed";
const LS_HOME_WANT_COLLAPSED = "aide.home.wantCollapsed";
const LS_HOME_LIST_COLLAPSED = "aide.home.listCollapsed";

function readCollapsed(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(key: string, collapsed: boolean): void {
  try {
    localStorage.setItem(key, collapsed ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function readInProgressCollapsed(): boolean {
  try {
    const v = localStorage.getItem(LS_HOME_IN_PROGRESS_COLLAPSED);
    if (v !== null) return v === "1";
    const legacy = localStorage.getItem(LS_HOME_IN_PROGRESS_COLLAPSED_LEGACY);
    if (legacy !== null) return legacy === "1";
  } catch {
    /* ignore */
  }
  return false;
}

function TaskList({
  title,
  tasks,
  empty,
  onComplete,
  completingId,
  tone,
  extra,
  drag,
  onBoardOpen,
  onRename,
  renamingId,
  taskFileMap,
  collapsed,
  onToggleCollapsed,
  nestChildren,
}: {
  title: string;
  tasks: Task[];
  nestChildren?: boolean;
  empty: string;
  onComplete?: (task: Task) => void;
  completingId?: string | null;
  tone: string;
  extra?: ReactNode;
  onBoardOpen?: (task: Task) => void;
  onRename?: (task: Task, newTitle: string) => void | Promise<void>;
  renamingId?: string | null;
  taskFileMap?: TaskFileResolveMap;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  drag?: {
    overBeforeId: string | null;
    hot: boolean;
    draggingId: string | null;
    onStart: (id: string) => void;
    onEnd: () => void;
    onOver: (beforeId: string | null) => void;
    onDrop: (beforeId: string | null) => void;
  };
}) {
  const collapsible = onToggleCollapsed != null;
  const bodyOpen = !collapsible || !collapsed;
  const rows = nestChildren
    ? nestTasksByParent(tasks)
    : tasks.map((task) => ({ task, depth: 0 }));

  return (
    <section
      className={`card place-card ${tone}${drag?.hot ? " card-over" : ""}`}
      onDragOver={
        drag
          ? (e) => {
              e.preventDefault();
              drag.onOver(null);
            }
          : undefined
      }
      onDrop={
        drag
          ? (e) => {
              e.preventDefault();
              drag.onDrop(null);
            }
          : undefined
      }
    >
      <header className="place-head">
        {collapsible ? (
          <button
            type="button"
            className="place-head-toggle"
            onClick={onToggleCollapsed}
            aria-expanded={bodyOpen}
          >
            <h2 className="section-title">{title}</h2>
            <span className="place-count">{tasks.length}</span>
          </button>
        ) : (
          <>
            <h2 className="section-title">{title}</h2>
            <span className="place-count">{tasks.length}</span>
          </>
        )}
      </header>
      {bodyOpen && drag?.hot && <p className="drop-hint">ここに置く</p>}
      {bodyOpen && tasks.length === 0 && !drag?.hot && <p className="muted">{empty}</p>}
      {bodyOpen &&
        rows.map(({ task: t, depth }) => {
        const d = domainKey(t);
        const { current: statusCurrent, next: statusNext } = taskStatusLines(t);
        const statusResolve = taskFileMap
          ? { map: taskFileMap, contextFile: fileOf(t) || undefined }
          : undefined;
        return (
          <div
            className={`task${depth > 0 ? " task-nested" : ""}${drag ? " task-draggable" : ""}${drag?.overBeforeId === t.id ? " task-over" : ""}${drag?.draggingId === t.id ? " task-lift" : ""}`}
            key={t.id}
            data-task-id={t.id}
            style={
              depth > 0
                ? ({ "--task-nest-depth": String(depth) } as React.CSSProperties)
                : undefined
            }
            draggable={Boolean(drag)}
            onMouseDown={
              drag
                ? (e) => {
                    const onText = (e.target as HTMLElement).closest(".task-main");
                    e.currentTarget.draggable = !onText;
                  }
                : undefined
            }
            onDragStart={
              drag
                ? (e) => {
                    if ((e.target as HTMLElement).closest("input, label, button, .task-main")) {
                      e.preventDefault();
                      return;
                    }
                    e.dataTransfer.setData("text/plain", t.id);
                    e.dataTransfer.effectAllowed = "move";
                    drag.onStart(t.id);
                  }
                : undefined
            }
            onDragEnd={drag ? () => drag.onEnd() : undefined}
            onDragOver={
              drag
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    drag.onOver(t.id);
                  }
                : undefined
            }
            onDrop={
              drag
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    drag.onDrop(t.id);
                  }
                : undefined
            }
          >
            {onComplete && (
              <label className="task-check">
                <input
                  type="checkbox"
                  aria-label={`完了: ${t.title}`}
                  disabled={completingId === t.id}
                  onChange={() => onComplete(t)}
                />
              </label>
            )}
            <div
              className={`task-main${onBoardOpen ? " task-main-link" : ""}`}
              onClick={
                onBoardOpen
                  ? (e) => {
                      if ((e.target as HTMLElement).closest("a, .board-msg-link")) return;
                      onBoardOpen(t);
                    }
                  : undefined
              }
              onKeyDown={
                onBoardOpen
                  ? (e) => {
                      if (e.key === "Enter") onBoardOpen(t);
                    }
                  : undefined
              }
              role={onBoardOpen ? "link" : undefined}
              tabIndex={onBoardOpen ? 0 : undefined}
            >
              <div className="task-title-row">
                <EditableTaskTitle
                  title={t.title}
                  className="task-title"
                  editable={Boolean(onRename && usesLocalFileBoard(t))}
                  onSave={async (next) => {
                    if (!onRename || renamingId === t.id) return;
                    await onRename(t, next);
                  }}
                />
                {t.board_awaiting_reply && (
                  <span className="task-awaiting-badge" aria-label="回答待ち">
                    回答待ち
                  </span>
                )}
              </div>
              {(statusCurrent || statusNext) && (
                <div className="task-status-block" aria-label="進捗">
                  {statusCurrent && (
                    <div className="task-status-row">
                      <span className="task-status-label">現状</span>
                      <div className="task-status-value">
                        <BoardMessageBody content={statusCurrent} resolve={statusResolve} />
                      </div>
                    </div>
                  )}
                  {statusNext && (
                    <div className="task-status-row">
                      <span className="task-status-label">次の 1 手</span>
                      <div className="task-status-value">
                        <BoardMessageBody content={statusNext} resolve={statusResolve} />
                      </div>
                    </div>
                  )}
                </div>
              )}
              {detailOf(t.notes) && <div className="task-detail">{detailOf(t.notes)}</div>}
              <div className="muted">
                {d || "—"}
                {dueOf(t) ? ` · 期限 ${dueOf(t)}` : ""}
              </div>
            </div>
          </div>
        );
      })}
      {bodyOpen && extra}
    </section>
  );
}

function CatalogListSection({
  groups,
  itemCount,
  collapsed,
  onToggleCollapsed,
  onComplete,
  completingId,
}: {
  groups: CatalogGroup[];
  itemCount: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onComplete?: (item: CatalogItem) => void;
  completingId?: string | null;
}) {
  const bodyOpen = !collapsed;

  return (
    <section className="card place-card place-list">
      <header className="place-head">
        <button
          type="button"
          className="place-head-toggle"
          onClick={onToggleCollapsed}
          aria-expanded={bodyOpen}
        >
          <h2 className="section-title">LIST</h2>
          <span className="place-count">{itemCount}</span>
        </button>
      </header>
      {bodyOpen && itemCount === 0 && <p className="muted">なし</p>}
      {bodyOpen &&
        groups.map((g) => (
          <div key={g.id} className="catalog-group">
            <p className="catalog-group-label">{g.label}</p>
            {g.items.map((item) => (
              <div className="task" key={item.id} data-catalog-id={item.id}>
                {onComplete && (
                  <label className="task-check">
                    <input
                      type="checkbox"
                      aria-label={`完了: ${item.title}`}
                      disabled={completingId === item.id}
                      onChange={() => onComplete(item)}
                    />
                  </label>
                )}
                <div className="task-main">
                  <div className="task-title">{item.title}</div>
                  {detailOf(item.notes) && (
                    <div className="task-detail">{detailOf(item.notes)}</div>
                  )}
                  <div className="muted">
                    {item.domain}
                    {dueOf(item) ? ` · 期限 ${dueOf(item)}` : ""}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ))}
    </section>
  );
}

export function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [labels, setLabels] = useState<Domain[]>([]);
  const [inbox, setInbox] = useState<Task[]>([]);
  const [soon, setSoon] = useState<Task[]>([]);
  const [should, setShould] = useState<Task[]>([]);
  const [someday, setSomeday] = useState<Task[]>([]);
  const [weekEvents, setWeekEvents] = useState<CalEvent[]>([]);
  const [today, setToday] = useState("");
  const [timezone, setTimezone] = useState(user?.timezone ?? "Asia/Tokyo");
  const [notice, setNotice] = useState<string | null>(null);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<{ place: Place; beforeId: string | null } | null>(null);
  const [scrollTo, setScrollTo] = useState<string | null>(null);
  const [inProgressCollapsed, setInProgressCollapsed] = useState(readInProgressCollapsed);
  const [todoCollapsed, setTodoCollapsed] = useState(() => readCollapsed(LS_HOME_TODO_COLLAPSED));
  const [wantCollapsed, setWantCollapsed] = useState(() => readCollapsed(LS_HOME_WANT_COLLAPSED));
  const [listCollapsed, setListCollapsed] = useState(() => readCollapsed(LS_HOME_LIST_COLLAPSED));
  const [catalog, setCatalog] = useState<CatalogGroup[]>([]);
  const saveChain = useRef(Promise.resolve());
  const local = import.meta.env.DEV;

  const taskFileMap = useMemo(
    () => buildTaskFileResolveMap([...inbox, ...soon, ...should, ...someday]),
    [inbox, soon, should, someday],
  );

  async function loadHome() {
    if (local) {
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
      if (!res.ok) {
        const err =
          data &&
          typeof data === "object" &&
          "error" in data &&
          typeof (data as { error: unknown }).error === "string"
            ? (data as { error: string }).error
            : `home load failed (${res.status})`;
        setNotice(err);
        throw new Error(err);
      }
      if (!isLocalHomePayload(data)) {
        const err =
          "ローカル home が正しい JSON ではない（dev サーバの /__local を確認）";
        setNotice(err);
        throw new Error(err);
      }
      setInbox(data.inbox);
      setSoon(data.soon);
      setShould(data.should);
      setSomeday(data.someday);
      setCatalog(data.catalog ?? []);
      setToday(data.today ?? "");
      setTimezone(data.timezone ?? user?.timezone ?? "Asia/Tokyo");
      const items = [
        ...(data.inbox ?? []),
        ...(data.soon ?? []),
        ...(data.should ?? []),
        ...(data.someday ?? []),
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
      try {
        const sched = await client.home();
        setWeekEvents(sched.weekEvents);
        if (sched.today) setToday(sched.today);
        if (sched.timezone) setTimezone(sched.timezone);
      } catch {
        setWeekEvents([]);
      }
      return;
    }
    const data = await client.home();
    setInbox(data.inbox ?? []);
    setSoon(data.soon);
    setShould(data.should);
    setSomeday(data.someday ?? []);
    setCatalog(data.catalog ?? []);
    setWeekEvents(data.weekEvents);
    setToday(data.today);
    setTimezone(data.timezone);
  }

  useEffect(() => {
    void loadHome().catch(() => {});
  }, []);

  useEffect(() => {
    if (!scrollTo) return;
    const id = scrollTo;
    const frame = requestAnimationFrame(() => {
      document.querySelector(`[data-task-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start" });
      setScrollTo(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollTo, inbox, soon, should, someday]);

  function buckets() {
    return { inbox, soon, should, someday };
  }

  function columnFrom(
    source: { inbox: Task[]; soon: Task[]; should: Task[]; someday: Task[] },
    place: Place,
  ): Task[] {
    if (place === "WANT") return sortSection(byDomain(source.someday, labels));
    const rows = [...source.inbox, ...source.should, ...source.soon].filter((task) =>
      place === "In Progress" ? isInProgress(task) : !isInProgress(task),
    );
    return sortSection(byDomain(rows, labels));
  }

  function persistMove(task: Task, section: Place, before: string) {
    saveChain.current = saveChain.current.then(async () => {
      try {
        const res = await fetch("/__local/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            source_ref: task.source_ref ?? "",
            title: task.title,
            notes: task.notes ?? "",
            section,
            before_title: before,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          matched?: boolean;
          moved?: boolean;
          error?: string;
          items?: Array<{
            title: string;
            source_ref: string;
            done?: boolean;
            notes: string;
            horizon: Horizon;
          }>;
        };
        if (!res.ok || !body.matched) throw new Error(body.error || "移動できなかった");
        if (body.moved && body.items?.length) await client.importMdLists(body.items);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "移動できなかった");
        await loadHome();
      }
    });
  }

  function commit(next: { inbox: Task[]; soon: Task[]; should: Task[]; someday: Task[] }) {
    setInbox(next.inbox);
    setSoon(next.soon);
    setShould(next.should);
    setSomeday(next.someday);
  }

  function moveColumn(task: Task, place: Place) {
    const next = moveToColumn(buckets(), task.id, place);
    if (!next) return;
    commit(next);
    setScrollTo(task.id);
    persistMove(task, place, beforeTitleIn(columnFrom(next, place), task.id));
  }

  useEffect(() => {
    if (!searchParams.has("error")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("error");
    setSearchParams(next, { replace: true });
    setNotice("エラー");
  }, [searchParams, setSearchParams]);

  const dayGroups = useMemo(() => groupByDay(weekEvents), [weekEvents]);
  const open = useMemo(
    () => excludeCatalog([...inbox, ...should, ...soon]),
    [inbox, should, soon],
  );
  const inProgress = useMemo(
    () => sortSection(byDomain(open.filter(isInProgress), labels)),
    [open, labels],
  );
  const todo = useMemo(
    () => sortSection(byDomain(open.filter((t) => !isInProgress(t)), labels)),
    [open, labels],
  );

  async function completeCatalogItem(item: CatalogItem) {
    setCompletingId(item.id);
    setNotice(null);
    try {
      const res = await fetch("/__local/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source_ref: item.source_ref,
          title: item.title,
          notes: item.notes,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        matched?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "完了できなかった");
      setNotice(body.matched ? "完了" : "完了（ファイルには無かった）");
      await loadHome();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "完了できなかった");
    } finally {
      setCompletingId(null);
    }
  }

  async function renameTask(task: Task, toTitle: string) {
    setRenamingId(task.id);
    setNotice(null);
    try {
      const body = await localRenameTask(task, task.title, toTitle);
      if (!body.matched) throw new Error(body.error || "名前変更できなかった");
      setNotice(body.renamed ? `名前変更: ${body.to ?? toTitle}` : "変更なし");
      await loadHome();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "名前変更できなかった";
      setNotice(msg);
      throw err;
    } finally {
      setRenamingId(null);
    }
  }

  async function completeTask(task: Task) {
    setCompletingId(task.id);
    setNotice(null);
    try {
      const res = await fetch("/__local/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source_ref: task.source_ref ?? "",
          title: task.title,
          notes: task.notes ?? "",
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        matched?: boolean;
        task_lists?: string[];
        task_files?: string[];
        remote_error?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "完了できなかった");
      await client.patchTask(task.id, { status: "done" });
      setNotice(body.matched ? "完了" : "完了（task-list には無かった）");
      await loadHome();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "完了できなかった");
    } finally {
      setCompletingId(null);
    }
  }

  async function addTask() {
    const title = draft.trim();
    const domain = labels.length === 1 ? labels[0] : "";
    if (!title || !domain) return;
    setAdding(true);
    setNotice(null);
    try {
      const res = await fetch("/__local/add", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, domain, section: "TODO" }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        matched?: boolean;
        error?: string;
        remote_error?: string | null;
        item?: { title: string; source_ref: string; notes: string; horizon: Horizon };
      };
      if (!res.ok) throw new Error(body.error || "追加できなかった");
      if (!body.matched || !body.item) throw new Error(body.error || "追加できなかった");
      await client.importMdLists([
        {
          title: body.item.title,
          source_ref: body.item.source_ref,
          notes: body.item.notes,
          horizon: body.item.horizon,
        },
      ]);
      setDraft("");
      setNotice(`追加: ${domain}`);
      await loadHome();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "追加できなかった");
    } finally {
      setAdding(false);
    }
  }

  const want = useMemo(
    () => sortSection(byDomain(excludeCatalog(someday), labels)),
    [someday, labels],
  );

  const catalogGroups = useMemo(() => {
    const openGroups = catalog
      .map((g) => ({
        ...g,
        items: g.items
          .filter((item) => item.status === "open")
          .sort((a, b) => compareDue(a, b)),
      }))
      .filter((g) => g.items.length > 0);
    if (labels.length === 0) return openGroups;
    return openGroups.filter((g) => labels.includes(g.domain as Domain));
  }, [catalog, labels]);

  const catalogItemCount = useMemo(
    () => catalogGroups.reduce((n, g) => n + g.items.length, 0),
    [catalogGroups],
  );

  function placeDrag(place: Place) {
    if (!local) return undefined;
    return {
      overBeforeId: over?.place === place ? over.beforeId : null,
      hot: over?.place === place && over.beforeId === null && dragId !== null,
      draggingId: dragId,
      onStart: (id: string) => setDragId(id),
      onEnd: () => {
        setDragId(null);
        setOver(null);
      },
      onOver: (beforeId: string | null) => setOver({ place, beforeId }),
      onDrop: (beforeId: string | null) => {
        void dropTask(place, beforeId);
      },
    };
  }

  function placeTaskRows(place: Place): Task[] {
    if (place === "In Progress") return nestTasksByParent(inProgress).map((r) => r.task);
    if (place === "TODO") return nestTasksByParent(todo).map((r) => r.task);
    return want;
  }

  async function dropTask(place: Place, beforeId: string | null) {
    const task = [...inProgress, ...todo, ...want].find((t) => t.id === dragId);
    setDragId(null);
    setOver(null);
    if (!task || beforeId === task.id) return;
    const lists: Record<Place, Task[]> = {
      "In Progress": placeTaskRows("In Progress"),
      TODO: placeTaskRows("TODO"),
      WANT: want,
    };
    const target = lists[place].filter((t) => t.id !== task.id);
    const idx = beforeId ? target.findIndex((t) => t.id === beforeId) : target.length;
    const insertAt = idx < 0 ? target.length : idx;
    const next = [...target.slice(0, insertAt), task, ...target.slice(insertAt)];
    if (local && columnOf(task) !== place) {
      moveColumn(task, place);
      return;
    }
    if (local && columnOf(task) === place) {
      const ords = new Map(next.map((row, index) => [row.id, index]));
      commit(applyOrds(buckets(), ords));
      if (insertAt === 0) setScrollTo(task.id);
      persistMove(task, place, beforeTitleIn(next, task.id));
      return;
    }
    const file = fileOf(task);
    const before = file.endsWith("task-list.md")
      ? next.slice(insertAt + 1).find((t) => fileOf(t) === file)
      : next[insertAt + 1];
    setNotice(null);
    try {
      const res = await fetch("/__local/move", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source_ref: task.source_ref ?? "",
          title: task.title,
          notes: task.notes ?? "",
          section: place,
          before_title: before?.title ?? "",
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        matched?: boolean;
        moved?: boolean;
        error?: string;
        items?: Array<{
          title: string;
          source_ref: string;
          done?: boolean;
          notes: string;
          horizon: Horizon;
        }>;
      };
      if (!res.ok || !body.matched) throw new Error(body.error || "移動できなかった");
      if (body.moved && body.items?.length) {
        await client.importMdLists(body.items);
        await loadHome();
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "移動できなかった");
    }
  }

  return (
    <div className="stack fade-in">
      <header className="home-head">
        <div className="brand-row">
          <img className="brand-mark" src="/icon.svg" alt="" width={32} height={32} />
          <h1>Aide</h1>
        </div>
        <p className="muted" style={{ margin: "0.2rem 0 0" }}>
          {AIDE_ROLE}
        </p>
      </header>

      {notice && (
        <p className="muted" style={{ margin: 0 }}>
          {notice}
        </p>
      )}

      <div className="filter-bar" role="group" aria-label="フィルター">
        <button
          type="button"
          className={`filter-chip${labels.length === 0 ? " filter-on" : ""}`}
          aria-pressed={labels.length === 0}
          onClick={() => setLabels([])}
        >
          すべて
        </button>
        {DOMAINS.map((d) => {
          const on = labels.includes(d);
          return (
            <button
              key={d}
              type="button"
              className={`filter-chip${on ? " filter-on" : ""}`}
              aria-pressed={on}
              onClick={() =>
                setLabels((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))
              }
            >
              {d}
            </button>
          );
        })}
      </div>

      <TaskList
        title="In Progress"
        tasks={inProgress}
        empty="なし"
        onComplete={local ? completeTask : undefined}
        completingId={completingId}
        tone={PLACE_TONE["In Progress"]}
        collapsed={inProgressCollapsed}
        onToggleCollapsed={() =>
          setInProgressCollapsed((cur) => {
            const next = !cur;
            writeCollapsed(LS_HOME_IN_PROGRESS_COLLAPSED, next);
            return next;
          })
        }
        drag={inProgressCollapsed ? undefined : placeDrag("In Progress")}
        onBoardOpen={(t) => navigate(`/tasks/${t.id}/board`)}
        onRename={local ? renameTask : undefined}
        renamingId={renamingId}
        taskFileMap={taskFileMap}
        nestChildren
      />

      <TaskList
        title="TODO"
        tasks={todo}
        nestChildren
        empty="なし"
        onComplete={local ? completeTask : undefined}
        completingId={completingId}
        tone={PLACE_TONE.TODO}
        collapsed={todoCollapsed}
        onToggleCollapsed={() =>
          setTodoCollapsed((cur) => {
            const next = !cur;
            writeCollapsed(LS_HOME_TODO_COLLAPSED, next);
            return next;
          })
        }
        drag={todoCollapsed ? undefined : placeDrag("TODO")}
        onBoardOpen={(t) => navigate(`/tasks/${t.id}/board`)}
        onRename={local ? renameTask : undefined}
        renamingId={renamingId}
        taskFileMap={taskFileMap}
        extra={
          local ? (
            labels.length === 1 ? (
              <form
                className="add-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void addTask();
                }}
              >
                <span className="add-mark" aria-hidden>
                  +
                </span>
                <span className="add-domain">{labels[0]}</span>
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="TODO に追加"
                  aria-label="TODO に追加"
                  disabled={adding}
                />
              </form>
            ) : (
              <p className="add-hint">ドメインを1つ選ぶと、TODO に追加できる</p>
            )
          ) : undefined
        }
      />

      <TaskList
        title="WANT"
        tasks={want}
        empty="行きたい場所などは md / 取込から"
        onComplete={local ? completeTask : undefined}
        completingId={completingId}
        tone={PLACE_TONE.WANT}
        collapsed={wantCollapsed}
        onToggleCollapsed={() =>
          setWantCollapsed((cur) => {
            const next = !cur;
            writeCollapsed(LS_HOME_WANT_COLLAPSED, next);
            return next;
          })
        }
        drag={wantCollapsed ? undefined : placeDrag("WANT")}
        taskFileMap={taskFileMap}
      />

      <CatalogListSection
        groups={catalogGroups}
        itemCount={catalogItemCount}
        collapsed={listCollapsed}
        onToggleCollapsed={() =>
          setListCollapsed((cur) => {
            const next = !cur;
            writeCollapsed(LS_HOME_LIST_COLLAPSED, next);
            return next;
          })
        }
        onComplete={local ? completeCatalogItem : undefined}
        completingId={completingId}
      />

      <section className="card stack">
        <h2 className="section-title">SCHEDULE</h2>
        {dayGroups.length === 0 && <p className="muted">なし</p>}
        {dayGroups.map((group) => (
          <div key={group.day} className="stack" style={{ gap: "0.25rem" }}>
            <p className="timeline-day">{formatDayLabel(group.day, today, timezone)}</p>
            {group.items.map((ev) => (
              <div className="timeline-row" key={ev.id}>
                <div className="timeline-time muted">{formatEventTime(ev.start_at, timezone)}</div>
                <div className="timeline-body">{ev.title}</div>
              </div>
            ))}
          </div>
        ))}
      </section>
    </div>
  );
}
