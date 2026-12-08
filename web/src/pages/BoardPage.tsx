import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { cursorChatLabel, detailOf, fileOf } from "../organize";
import { client, type Task } from "../lib/api";
import {
  notifyBoardReply,
  prepareBoardReplyNotification,
} from "../lib/boardNotify";
import {
  allHomeTasks,
  isInProgressTask,
  loadHomeBuckets,
  openTasks,
  taskFamilyNav,
} from "../lib/homeTasks";
import type { Horizon } from "../lib/api";
import {
  localAppendProgress,
  localBoardAppend,
  localBoardChat,
  localBoardList,
  localRenameTask,
  type LocalBoardMessage,
  usesLocalFileBoard,
} from "../lib/localBoard";
import { EditableTaskTitle } from "../lib/editableTaskTitle";
import "./board.css";
import { BoardMessageBody, resolvedTaskLinksInText } from "../lib/boardMessageBody";
import {
  buildTaskFileResolveMap,
  type TaskFileResolveMap,
} from "../lib/taskFileResolve";
import { promoteToInProgressPatch, shouldPromoteOnFirstMain } from "../lib/promote";

type BoardMessage = LocalBoardMessage;

type SelectionMenu = {
  text: string;
  anchorId: string;
  x: number;
  y: number;
};

function userContentWithQuote(content: string, quote?: string): string {
  return quote?.trim() ?
      `（選択引用）\n> ${quote.trim()}\n\n${content.trim()}`
    : content.trim();
}

function isComposerSubmit(e: React.KeyboardEvent) {
  return e.key === "Enter" && !e.shiftKey;
}

const THINKING_CONTENT = "考え中…";

function isThinkingSticky(m: BoardMessage): boolean {
  return m.id.startsWith("temp-asst-") && m.content === THINKING_CONTENT;
}

function thinkingBody(startedAt: number | null): string {
  if (!startedAt) return THINKING_CONTENT;
  const s = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  return `${THINKING_CONTENT} ${s}s`;
}

function optimisticSticky(
  id: string,
  role: BoardMessage["role"],
  content: string,
  parent_id: string | null,
): BoardMessage {
  return {
    id,
    role,
    content,
    parent_id,
    created_at: new Date().toISOString(),
  };
}

function swapTempsForReal(
  cur: BoardMessage[],
  tempUserId: string,
  tempAsstId: string,
  real: BoardMessage[],
): BoardMessage[] {
  return [...cur.filter((m) => m.id !== tempUserId && m.id !== tempAsstId), ...real];
}

function dropThinkingSticky(cur: BoardMessage[], tempAsstId: string): BoardMessage[] {
  return cur.filter((m) => m.id !== tempAsstId);
}

/** Even count so user/assistant pairs stay aligned in the default window. */
const MAIN_HISTORY_CHUNK = 12;
const DIG_HISTORY_CHUNK = 10;
function expandOlderChunk(
  setVisible: React.Dispatch<React.SetStateAction<number>>,
  chunk: number,
  total: number,
  scrollEl: HTMLElement | null,
) {
  const prevHeight = scrollEl?.scrollHeight ?? 0;
  const prevTop = scrollEl?.scrollTop ?? 0;
  setVisible((c) => Math.min(total, c + chunk));
  requestAnimationFrame(() => {
    if (!scrollEl) return;
    scrollEl.scrollTop = prevTop + (scrollEl.scrollHeight - prevHeight);
  });
}

async function persistLocalMove(task: Task) {
  if (!import.meta.env.DEV) return;
  const section = "In Progress" as const;
  try {
    const res = await fetch("/__local/move", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source_ref: task.source_ref ?? "",
        title: task.title,
        notes: promoteToInProgressPatch(task).notes ?? task.notes ?? "",
        section,
        before_title: "",
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      matched?: boolean;
      moved?: boolean;
      items?: Array<{
        title: string;
        source_ref: string;
        notes: string;
        horizon: Horizon;
      }>;
    };
    if (res.ok && body.moved && body.items?.length) await client.importMdLists(body.items);
  } catch {
    // task-list 同期はベストエフォート
  }
}

export function BoardPage() {
  const { id: taskId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [task, setTask] = useState<Task | null>(null);
  const [otherInProgress, setOtherInProgress] = useState<Task[]>([]);
  const [messages, setMessages] = useState<BoardMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<SelectionMenu | null>(null);
  const [digressionId, setDigressionId] = useState<string | null>(null);
  const [digDraft, setDigDraft] = useState("");
  const [returnSummary, setReturnSummary] = useState("");
  const [mainVisibleCount, setMainVisibleCount] = useState(MAIN_HISTORY_CHUNK);
  const [digVisibleCount, setDigVisibleCount] = useState(DIG_HISTORY_CHUNK);
  const [taskNextStep, setTaskNextStep] = useState("");
  const [taskProgress, setTaskProgress] = useState<string[]>([]);
  const [taskWorkChat, setTaskWorkChat] = useState("");
  const [taskFileMap, setTaskFileMap] = useState<TaskFileResolveMap>({});
  const [homeTasks, setHomeTasks] = useState<Task[]>([]);
  const threadEnd = useRef<HTMLDivElement>(null);
  const mainCanvasRef = useRef<HTMLElement>(null);
  const digThreadRef = useRef<HTMLDivElement>(null);
  const digThreadEnd = useRef<HTMLDivElement>(null);
  const scrollMainToEnd = useRef(false);
  const scrollDigToEnd = useRef(false);
  const sendingRef = useRef(false);
  const inflightAbortRef = useRef<AbortController | null>(null);
  const [activeThinkingId, setActiveThinkingId] = useState<string | null>(null);
  const [thinkingStartedAt, setThinkingStartedAt] = useState<number | null>(null);
  const [, setThinkingTick] = useState(0);

  const localBoard = task ? usesLocalFileBoard(task) : false;

  function beginInflightWait(tempAsstId: string) {
    inflightAbortRef.current?.abort();
    const ac = new AbortController();
    inflightAbortRef.current = ac;
    setActiveThinkingId(tempAsstId);
    setThinkingStartedAt(Date.now());
    return ac;
  }

  function endInflightWait() {
    inflightAbortRef.current = null;
    setActiveThinkingId(null);
    setThinkingStartedAt(null);
  }

  function cancelInflightWait() {
    const thinkingId = activeThinkingId;
    inflightAbortRef.current?.abort();
    inflightAbortRef.current = null;
    if (thinkingId) {
      setMessages((cur) => dropThinkingSticky(cur, thinkingId));
    }
    sendingRef.current = false;
    setSending(false);
    setActiveThinkingId(null);
    setThinkingStartedAt(null);
  }

  function applyLocalTaskProgress(loc: {
    next_step?: string;
    progress?: string[];
    work_chat?: string;
  }) {
    setTaskNextStep(loc.next_step?.trim() ?? "");
    setTaskProgress(loc.progress ?? []);
    setTaskWorkChat(loc.work_chat?.trim() ?? "");
  }

  async function refreshLocalTaskStatus(current: Task) {
    const loc = await localBoardList(current);
    if (loc.matched) applyLocalTaskProgress(loc);
  }

  async function renameBoardTitle(toTitle: string) {
    if (!task) return;
    setError(null);
    try {
      const body = await localRenameTask(task, task.title, toTitle);
      if (!body.matched) throw new Error(body.error || "名前変更できなかった");
      const buckets = await loadHomeBuckets();
      const all = allHomeTasks(buckets);
      setHomeTasks(all);
      setTaskFileMap(buildTaskFileResolveMap(all));
      const updated = all.find((t) => t.id === task.id);
      if (updated) setTask(updated);
      setOtherInProgress(
        openTasks(buckets)
          .filter((t) => isInProgressTask(t) && t.id !== task.id)
          .sort((a, b) => a.title.localeCompare(b.title, "ja")),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "名前変更できなかった");
      throw e;
    }
  }

  async function load() {
    if (!taskId) return;
    const data = await client.board(taskId);
    setTask(data.task);
    if (usesLocalFileBoard(data.task)) {
      const loc = await localBoardList(data.task);
      if (!loc.matched) {
        setMessages([]);
        setTaskNextStep("");
        setTaskProgress([]);
        setTaskWorkChat("");
        setError(loc.error ?? "tasks/*.md が見つかりません（notes に file= が必要）");
      } else {
        setMessages(loc.messages);
        applyLocalTaskProgress(loc);
      }
    } else {
      setMessages(data.messages);
      setTaskNextStep("");
      setTaskProgress([]);
      setTaskWorkChat(data.task.work_chat?.trim() ?? "");
    }
  }

  useEffect(() => {
    void load().catch((e) => setError(e instanceof Error ? e.message : "読み込み失敗"));
  }, [taskId]);

  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    void loadHomeBuckets()
      .then((buckets) => {
        if (cancelled) return;
        const all = allHomeTasks(buckets);
        setHomeTasks(all);
        setTaskFileMap(buildTaskFileResolveMap(all));
        const list = openTasks(buckets)
          .filter((t) => isInProgressTask(t) && t.id !== taskId)
          .sort((a, b) => a.title.localeCompare(b.title, "ja"));
        setOtherInProgress(list);
      })
      .catch(() => {
        if (!cancelled) {
          setOtherInProgress([]);
          setHomeTasks([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  useEffect(() => {
    if (!thinkingStartedAt) return;
    const id = window.setInterval(() => setThinkingTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [thinkingStartedAt]);

  useEffect(() => {
    setMainVisibleCount(MAIN_HISTORY_CHUNK);
    setDigVisibleCount(DIG_HISTORY_CHUNK);
  }, [taskId]);

  useEffect(() => {
    setDigVisibleCount(DIG_HISTORY_CHUNK);
    scrollDigToEnd.current = true;
  }, [digressionId]);

  useEffect(() => {
    if (!scrollMainToEnd.current) return;
    threadEnd.current?.scrollIntoView({ behavior: "smooth" });
    scrollMainToEnd.current = false;
  }, [messages, mainVisibleCount]);

  useEffect(() => {
    if (!scrollDigToEnd.current) return;
    digThreadEnd.current?.scrollIntoView({ behavior: "smooth" });
    scrollDigToEnd.current = false;
  }, [messages, digVisibleCount, digressionId]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!selection) return;
      if (e.key === "m") {
        e.preventDefault();
        void sendMain(selection.text, selection.anchorId);
        setSelection(null);
      }
      if (e.key === "d") {
        e.preventDefault();
        void startDigression(selection.text, selection.anchorId);
        setSelection(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, taskId, draft, digressionId]);

  function onMouseUp(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest(".board-sel-menu")) return;
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    if (!text) {
      setSelection(null);
      return;
    }
    const node = (e.target as HTMLElement).closest("[data-msg-id]");
    if (!node) {
      setSelection(null);
      return;
    }
    const anchorId = node.getAttribute("data-msg-id");
    if (!anchorId) return;
    const range = sel?.getRangeAt(0);
    const rect = range?.getBoundingClientRect();
    setSelection({
      text,
      anchorId,
      x: rect ? rect.left + rect.width / 2 : e.clientX,
      y: rect ? rect.top : e.clientY,
    });
  }

  async function maybePromoteOnFirstMain(current: Task, mainThread: BoardMessage[]) {
    if (!shouldPromoteOnFirstMain(current) || mainThread.length > 0) {
      return { task: current, promoted: false };
    }
    const { task: updated } = await client.patchTask(current.id, promoteToInProgressPatch(current));
    setTask(updated);
    return { task: updated, promoted: true };
  }

  async function sendMain(content: string, quoteAnchor?: string, quote?: string) {
    if (!taskId || !content.trim() || !task || sendingRef.current) return;
    const quoteText = quote ?? (quoteAnchor ? selection?.text : undefined);
    const mainThread = messages.filter((m) => m.parent_id === null && !m.id.startsWith("temp-"));
    const userBody = userContentWithQuote(content, quoteText);
    const tempUserId = crypto.randomUUID();
    const tempAsstId = `temp-asst-${crypto.randomUUID()}`;
    const sentDraft = content.trim();

    sendingRef.current = true;
    setSending(true);
    setError(null);
    prepareBoardReplyNotification();
    const inflight = beginInflightWait(tempAsstId);
    setMessages((cur) => [
      ...cur,
      optimisticSticky(tempUserId, "user", userBody, null),
      optimisticSticky(tempAsstId, "assistant", THINKING_CONTENT, null),
    ]);
    setMainVisibleCount((c) => Math.max(c, mainThread.length + 2));
    scrollMainToEnd.current = true;
    setDraft("");

    try {
      if (localBoard) {
        let current = task;
        let promoted = false;
        if (shouldPromoteOnFirstMain(current) && mainThread.length === 0) {
          const p = await maybePromoteOnFirstMain(current, mainThread);
          current = p.task;
          promoted = p.promoted;
        }
        const userMsg = await localBoardAppend(current, {
          id: tempUserId,
          role: "user",
          content: userBody,
          parent_id: null,
        });
        const chat = await localBoardChat(
          current,
          {
            history: mainThread.map((m) => ({ role: m.role, content: m.content })),
            content: sentDraft,
            quote: quoteText,
          },
          inflight.signal,
        );
        const assistantMsg = await localBoardAppend(current, {
          id: crypto.randomUUID(),
          role: "assistant",
          content: chat.reply,
          parent_id: null,
        });
        await localAppendProgress(current, chat.progress_line);
        await refreshLocalTaskStatus(current);
        setMessages((cur) => swapTempsForReal(cur, tempUserId, tempAsstId, [userMsg, assistantMsg]));
        notifyBoardReply(current.title);
        if (promoted) await persistLocalMove(current);
        return;
      }

      const res = await client.boardSend(
        taskId,
        {
          content: sentDraft,
          parent_id: null,
          quote: quoteText,
        },
        inflight.signal,
      );
      setTask(res.task);
      setMessages((cur) => swapTempsForReal(cur, tempUserId, tempAsstId, res.messages));
      setMainVisibleCount((c) => Math.max(c, mainThread.length + res.messages.length));
      notifyBoardReply(res.task.title);
      if (res.promoted && res.task) await persistLocalMove(res.task);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setMessages((cur) => dropThinkingSticky(cur, tempAsstId));
      setError(err instanceof Error ? err.message : "送信失敗");
    } finally {
      endInflightWait();
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function startDigression(quote: string, anchorId: string) {
    setDigressionId(anchorId);
    setDigDraft(quote ? `（選択）${quote}\n` : "");
  }

  async function sendDigression() {
    if (!taskId || !digressionId || !digDraft.trim() || !task || sendingRef.current) return;
    const digThread = messages.filter(
      (m) => m.parent_id === digressionId && !m.id.startsWith("temp-"),
    );
    const sentDraft = digDraft.trim();
    const tempUserId = crypto.randomUUID();
    const tempAsstId = `temp-asst-${crypto.randomUUID()}`;

    sendingRef.current = true;
    setSending(true);
    setError(null);
    prepareBoardReplyNotification();
    const inflight = beginInflightWait(tempAsstId);
    setMessages((cur) => [
      ...cur,
      optimisticSticky(tempUserId, "user", sentDraft, digressionId),
      optimisticSticky(tempAsstId, "assistant", THINKING_CONTENT, digressionId),
    ]);
    setDigVisibleCount((c) => Math.max(c, digThread.length + 2));
    scrollDigToEnd.current = true;
    setDigDraft("");

    try {
      if (localBoard) {
        const userMsg = await localBoardAppend(task, {
          id: tempUserId,
          role: "user",
          content: sentDraft,
          parent_id: digressionId,
        });
        const chat = await localBoardChat(
          task,
          {
            history: digThread.map((m) => ({ role: m.role, content: m.content })),
            content: sentDraft,
          },
          inflight.signal,
        );
        const assistantMsg = await localBoardAppend(task, {
          id: crypto.randomUUID(),
          role: "assistant",
          content: chat.reply,
          parent_id: digressionId,
        });
        setMessages((cur) => swapTempsForReal(cur, tempUserId, tempAsstId, [userMsg, assistantMsg]));
        notifyBoardReply(task.title);
        return;
      }

      const res = await client.boardSend(
        taskId,
        {
          content: sentDraft,
          parent_id: digressionId,
        },
        inflight.signal,
      );
      setMessages((cur) => swapTempsForReal(cur, tempUserId, tempAsstId, res.messages));
      setDigVisibleCount((c) => Math.max(c, digThread.length + res.messages.length));
      notifyBoardReply(task.title);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setMessages((cur) => dropThinkingSticky(cur, tempAsstId));
      setError(err instanceof Error ? err.message : "送信失敗");
    } finally {
      endInflightWait();
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function returnToMain() {
    if (!taskId || !digressionId || !returnSummary.trim() || !task) return;
    setSending(true);
    setError(null);
    const summary = returnSummary.trim();
    const userLine = `（寄り道から本筋へ）\n${summary}`;
    try {
      if (localBoard) {
        const userMsg = await localBoardAppend(task, {
          id: crypto.randomUUID(),
          role: "user",
          content: userLine,
          parent_id: null,
        });
        const assistantMsg = await localBoardAppend(task, {
          id: crypto.randomUUID(),
          role: "assistant",
          content: "本筋に戻しました。続きをどうぞ。",
          parent_id: null,
        });
        const progressLine =
          summary.length > 80 ? `ボード: 寄り道から本筋へ — ${summary.slice(0, 79)}…` : `ボード: 寄り道から本筋へ — ${summary}`;
        await localAppendProgress(task, progressLine);
        await refreshLocalTaskStatus(task);
        setMessages((cur) => {
          const next = [...cur, userMsg, assistantMsg];
          const mainLen = next.filter((m) => m.parent_id === null).length;
          setMainVisibleCount((c) => Math.max(c, mainLen));
          return next;
        });
        scrollMainToEnd.current = true;
        setDigressionId(null);
        setReturnSummary("");
        setDigDraft("");
        return;
      }

      const mainBefore = messages.filter((m) => m.parent_id === null).length;
      const res = await client.boardReturn(taskId, digressionId, summary);
      setMessages((cur) => [...cur, ...res.messages]);
      setMainVisibleCount((c) => Math.max(c, mainBefore + res.messages.length));
      scrollMainToEnd.current = true;
      setDigressionId(null);
      setReturnSummary("");
      setDigDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "返却失敗");
    } finally {
      setSending(false);
    }
  }

  const mainMessages = messages.filter((m) => m.parent_id === null);
  const digMessages =
    digressionId ? messages.filter((m) => m.parent_id === digressionId) : [];
  const mainHiddenCount = Math.max(0, mainMessages.length - mainVisibleCount);
  const visibleMainMessages =
    mainHiddenCount > 0 ? mainMessages.slice(-mainVisibleCount) : mainMessages;
  const digHiddenCount =
    digressionId ? Math.max(0, digMessages.length - digVisibleCount) : 0;
  const visibleDigMessages =
    digHiddenCount > 0 ? digMessages.slice(-digVisibleCount) : digMessages;
  const metaDetail = task ? detailOf(task.notes) : "";
  const currentProgress = (taskProgress[0] ?? "").trim();
  const showCurrentProgress = localBoard && currentProgress.length > 0;
  const showNextStep = localBoard && taskNextStep.trim().length > 0;
  const workChat = task
    ? cursorChatLabel({
        work_chat: taskWorkChat || task.work_chat,
        title: task.title,
      })
    : "";
  const showWorkChat = Boolean(task);
  const boardFileResolve = useMemo(() => {
    if (Object.keys(taskFileMap).length === 0) return undefined;
    const contextFile = task ? fileOf(task.notes) : "";
    return {
      map: taskFileMap,
      contextFile: contextFile || undefined,
    };
  }, [taskFileMap, task?.notes]);
  const statusRelatedLinks = useMemo(() => {
    if (!boardFileResolve) return [];
    const merged = [
      ...resolvedTaskLinksInText(currentProgress, boardFileResolve),
      ...resolvedTaskLinksInText(taskNextStep, boardFileResolve),
    ];
    const seen = new Set<string>();
    return merged.filter((link) => {
      if (seen.has(link.id)) return false;
      seen.add(link.id);
      return true;
    });
  }, [boardFileResolve, currentProgress, taskNextStep]);
  const showRelated = statusRelatedLinks.length > 0;
  const showTaskStatus =
    showWorkChat || showCurrentProgress || showNextStep || showRelated;
  const taskFamily = useMemo(
    () => (task ? taskFamilyNav(task, homeTasks) : { parent: null, children: [] }),
    [task, homeTasks],
  );
  const showTaskFamily = Boolean(taskFamily.parent || taskFamily.children.length > 0);

  if (!taskId) return <p className="muted">タスクがありません</p>;

  return (
    <div className="board-page fade-in" onMouseUp={onMouseUp}>
      <header className="board-head">
        <Link to="/" className="board-back">
          ← ホーム
        </Link>
        <h1 className="board-title">
          {task ? (
            <EditableTaskTitle
              title={task.title}
              className="task-title"
              inputClassName="board-title-input"
              editable={usesLocalFileBoard(task)}
              onSave={renameBoardTitle}
            />
          ) : (
            "…"
          )}
        </h1>
        {metaDetail && <p className="muted board-meta">{metaDetail}</p>}
      </header>

      {showTaskFamily && (
        <nav className="board-task-family" aria-label="親子タスク">
          {taskFamily.parent && (
            <div className="board-task-family-row">
              <span className="board-task-family-label">親</span>
              <Link
                className="board-task-family-link"
                to={`/tasks/${taskFamily.parent.id}/board`}
              >
                {taskFamily.parent.title}
              </Link>
            </div>
          )}
          {taskFamily.children.length > 0 && (
            <div className="board-task-family-row">
              <span className="board-task-family-label">子</span>
              <span className="board-task-family-children">
                {taskFamily.children.map((c) => (
                  <Link
                    key={c.id}
                    className="board-task-family-link"
                    to={`/tasks/${c.id}/board`}
                  >
                    {c.title}
                  </Link>
                ))}
              </span>
            </div>
          )}
        </nav>
      )}

      {showTaskStatus && (
        <section className="board-task-status" aria-label="進捗">
          {showWorkChat && (
            <p className="board-work-chat muted">Cursor · {workChat}</p>
          )}
          {showCurrentProgress && (
            <div className="task-status-row">
              <span className="task-status-label">現状</span>
              <div className="task-status-value">
                <BoardMessageBody content={currentProgress} resolve={boardFileResolve} />
              </div>
            </div>
          )}
          {showNextStep && (
            <div className="task-status-row">
              <span className="task-status-label">次の 1 手</span>
              <div className="task-status-value">
                <BoardMessageBody content={taskNextStep} resolve={boardFileResolve} />
              </div>
            </div>
          )}
          {showRelated && (
            <div className="task-status-row task-status-row--related">
              <span className="task-status-label">関連</span>
              <span className="task-status-related">
                {statusRelatedLinks.map((link) => (
                  <Link
                    key={link.id}
                    className="board-msg-link board-msg-link--task"
                    to={`/tasks/${link.id}/board`}
                  >
                    {link.label}
                  </Link>
                ))}
              </span>
            </div>
          )}
        </section>
      )}

      {otherInProgress.length > 0 && (
        <nav className="board-other-progress" aria-label="他の In Progress">
          {otherInProgress.map((t) => (
            <button
              key={t.id}
              type="button"
              className="board-other-progress-item linkish"
              onClick={() => navigate(`/tasks/${t.id}/board`)}
            >
              <span
                className={
                  t.board_awaiting_reply
                    ? "board-other-progress-mark board-other-progress-mark--awaiting"
                    : "board-other-progress-mark board-other-progress-mark--idle"
                }
                aria-label={t.board_awaiting_reply ? "回答待ち" : "返答待ちなし"}
                title={t.board_awaiting_reply ? "回答待ち" : "最新は Aide 側（または未送信）"}
              >
                {t.board_awaiting_reply ? "待" : "・"}
              </span>
              <span className="board-other-progress-title">{t.title}</span>
            </button>
          ))}
        </nav>
      )}

      {error && <p className="board-error">{error}</p>}

      <div className={`board-workspace${digressionId ? " board-workspace--digression" : ""}`}>
        <section className="board-canvas" ref={mainCanvasRef} aria-label="本筋">
          <div className="board-main-flow">
            {mainHiddenCount > 0 && (
              <button
                type="button"
                className="board-history-more linkish"
                onClick={() =>
                  expandOlderChunk(
                    setMainVisibleCount,
                    MAIN_HISTORY_CHUNK,
                    mainMessages.length,
                    mainCanvasRef.current,
                  )
                }
              >
                以前を見る
              </button>
            )}
            {visibleMainMessages.map((m) => (
              <article
                key={m.id}
                className={`board-sticky board-sticky-${m.role}${
                  digressionId === m.id ? " board-sticky--anchor" : ""
                }${isThinkingSticky(m) ? " board-sticky--thinking" : ""}`}
                data-msg-id={m.id}
              >
                <span className="board-msg-role">{m.role === "user" ? "あなた" : "Aide"}</span>
                {isThinkingSticky(m) ? (
                  <div className="board-thinking-row">
                    <pre className="board-msg-body">{thinkingBody(thinkingStartedAt)}</pre>
                    {activeThinkingId === m.id && (
                      <button
                        type="button"
                        className="board-thinking-cancel linkish"
                        onClick={() => cancelInflightWait()}
                      >
                        中止
                      </button>
                    )}
                  </div>
                ) : (
                  <BoardMessageBody content={m.content} resolve={boardFileResolve} />
                )}
              </article>
            ))}
          </div>
          {!digressionId && (
            <form
              className="board-compose-sticky"
              onSubmit={(e) => {
                e.preventDefault();
                if (sendingRef.current || !draft.trim()) return;
                void sendMain(draft);
              }}
            >
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (!isComposerSubmit(e)) return;
                  e.preventDefault();
                  if (sendingRef.current || !draft.trim()) return;
                  void sendMain(draft);
                }}
                placeholder="聞く…"
                rows={3}
              />
            </form>
          )}
          <div ref={threadEnd} />
        </section>

        {digressionId && (
          <aside className="board-dig-sticky" aria-label="寄り道">
            <header className="board-dig-head">
              <h2 className="section-title">寄り道</h2>
              <button type="button" className="linkish" onClick={() => setDigressionId(null)}>
                閉じる
              </button>
            </header>
            <div className="board-dig-thread" ref={digThreadRef}>
              {digHiddenCount > 0 && (
                <button
                  type="button"
                  className="board-history-more linkish"
                  onClick={() =>
                    expandOlderChunk(
                      setDigVisibleCount,
                      DIG_HISTORY_CHUNK,
                      digMessages.length,
                      digThreadRef.current,
                    )
                  }
                >
                  以前を見る
                </button>
              )}
              {visibleDigMessages.map((m) => (
                <article
                  key={m.id}
                  className={`board-sticky board-sticky--dig board-sticky-${m.role}${
                    isThinkingSticky(m) ? " board-sticky--thinking" : ""
                  }`}
                  data-msg-id={m.id}
                >
                  <span className="board-msg-role">{m.role === "user" ? "あなた" : "Aide"}</span>
                  {isThinkingSticky(m) ? (
                    <div className="board-thinking-row">
                      <pre className="board-msg-body">{thinkingBody(thinkingStartedAt)}</pre>
                      {activeThinkingId === m.id && (
                        <button
                          type="button"
                          className="board-thinking-cancel linkish"
                          onClick={() => cancelInflightWait()}
                        >
                          中止
                        </button>
                      )}
                    </div>
                  ) : (
                    <BoardMessageBody content={m.content} resolve={boardFileResolve} />
                  )}
                </article>
              ))}
              <div ref={digThreadEnd} />
            </div>
            <textarea
              value={digDraft}
              onChange={(e) => setDigDraft(e.target.value)}
              onKeyDown={(e) => {
                if (!isComposerSubmit(e)) return;
                e.preventDefault();
                if (sendingRef.current || !digDraft.trim()) return;
                void sendDigression();
              }}
              placeholder="聞く…"
              rows={2}
            />
            <div className="board-return">
              <input
                value={returnSummary}
                onChange={(e) => setReturnSummary(e.target.value)}
                placeholder="本筋への短いまとめ"
                disabled={sending}
              />
              <button
                type="button"
                onClick={() => void returnToMain()}
                disabled={sending || !returnSummary.trim()}
              >
                本筋に返す
              </button>
            </div>
          </aside>
        )}
      </div>

      {selection && (
        <div
          className="board-sel-menu"
          style={{ left: selection.x, top: selection.y - 8 }}
          role="menu"
          onMouseDown={(e) => e.preventDefault()}
          onMouseUp={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={sending}
            onMouseDown={(e) => {
              if (e.button !== 0 || sendingRef.current) return;
              e.preventDefault();
              e.stopPropagation();
              const { text, anchorId } = selection;
              void sendMain(`（選択について）\n${text}`, anchorId, text);
              setSelection(null);
            }}
          >
            本筋
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.stopPropagation();
              const { text, anchorId } = selection;
              void startDigression(text, anchorId);
              setSelection(null);
            }}
          >
            寄り道
          </button>
        </div>
      )}
    </div>
  );
}