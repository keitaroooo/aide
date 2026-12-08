import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { columnOf, detailOf } from "../organize";
import { client, type Task } from "../lib/api";
import type { Horizon } from "../lib/api";

type BoardMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  parent_id: string | null;
  created_at: string;
};

type SelectionMenu = {
  text: string;
  anchorId: string;
  x: number;
  y: number;
};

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
  const [task, setTask] = useState<Task | null>(null);
  const [messages, setMessages] = useState<BoardMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<SelectionMenu | null>(null);
  const [digressionId, setDigressionId] = useState<string | null>(null);
  const [digDraft, setDigDraft] = useState("");
  const [returnSummary, setReturnSummary] = useState("");
  const threadEnd = useRef<HTMLDivElement>(null);

  async function load() {
    if (!taskId) return;
    const data = await client.board(taskId);
    setTask(data.task);
    setMessages(data.messages);
  }

  useEffect(() => {
    void load().catch((e) => setError(e instanceof Error ? e.message : "読み込み失敗"));
  }, [taskId]);

  useEffect(() => {
    threadEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, digressionId]);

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

  async function sendMain(content: string, quoteAnchor?: string, quote?: string) {
    if (!taskId || !content.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await client.boardSend(taskId, {
        content: content.trim(),
        parent_id: null,
        quote: quote ?? (quoteAnchor ? selection?.text : undefined),
      });
      setTask(res.task);
      setMessages((cur) => [...cur, ...res.messages]);
      setDraft("");
      if (res.promoted && res.task) await persistLocalMove(res.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : "送信失敗");
    } finally {
      setSending(false);
    }
  }

  async function startDigression(quote: string, anchorId: string) {
    setDigressionId(anchorId);
    setDigDraft(quote ? `（選択）${quote}\n` : "");
  }

  async function sendDigression() {
    if (!taskId || !digressionId || !digDraft.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await client.boardSend(taskId, {
        content: digDraft.trim(),
        parent_id: digressionId,
      });
      setMessages((cur) => [...cur, ...res.messages]);
      setDigDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "送信失敗");
    } finally {
      setSending(false);
    }
  }

  async function returnToMain() {
    if (!taskId || !digressionId || !returnSummary.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await client.boardReturn(taskId, digressionId, returnSummary.trim());
      setMessages((cur) => [...cur, ...res.messages]);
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

  if (!taskId) return <p className="muted">タスクがありません</p>;

  return (
    <div className="board-page stack fade-in" onMouseUp={onMouseUp}>
      <header className="board-head">
        <Link to="/" className="board-back">
          ← ホーム
        </Link>
        <h1 className="board-title">{task?.title ?? "…"}</h1>
        {task && (
          <p className="muted board-meta">
            {columnOf(task)}
            {detailOf(task.notes) ? ` · ${detailOf(task.notes)}` : ""}
          </p>
        )}
      </header>

      {error && <p className="board-error">{error}</p>}

      <div className="board-thread card">
        {mainMessages.length === 0 && <p className="muted">本筋の会話を始めましょう（PC向け）</p>}
        {mainMessages.map((m) => (
          <div
            key={m.id}
            className={`board-msg board-msg-${m.role}`}
            data-msg-id={m.id}
          >
            <span className="board-msg-role">{m.role === "user" ? "あなた" : "Aide"}</span>
            <pre className="board-msg-body">{m.content}</pre>
          </div>
        ))}
        <div ref={threadEnd} />
      </div>

      {!digressionId && (
        <form
          className="board-compose card"
          onSubmit={(e) => {
            e.preventDefault();
            void sendMain(draft);
          }}
        >
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="本筋で聞く…"
            rows={3}
            disabled={sending}
          />
          <button type="submit" disabled={sending || !draft.trim()}>
            送信
          </button>
        </form>
      )}

      {digressionId && (
        <aside className="board-digression card">
          <header className="board-dig-head">
            <h2 className="section-title">寄り道</h2>
            <button type="button" className="linkish" onClick={() => setDigressionId(null)}>
              閉じる
            </button>
          </header>
          <div className="board-dig-thread">
            {digMessages.map((m) => (
              <div key={m.id} className={`board-msg board-msg-${m.role}`} data-msg-id={m.id}>
                <span className="board-msg-role">{m.role === "user" ? "あなた" : "Aide"}</span>
                <pre className="board-msg-body">{m.content}</pre>
              </div>
            ))}
          </div>
          <textarea
            value={digDraft}
            onChange={(e) => setDigDraft(e.target.value)}
            placeholder="寄り道で聞く…"
            rows={2}
            disabled={sending}
          />
          <button type="button" onClick={() => void sendDigression()} disabled={sending || !digDraft.trim()}>
            寄り道へ送信
          </button>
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

      {selection && (
        <div
          className="board-sel-menu"
          style={{ left: selection.x, top: selection.y - 8 }}
          role="menu"
        >
          <button
            type="button"
            onClick={() => {
              void sendMain(`（選択について）\n${selection.text}`, selection.anchorId, selection.text);
              setSelection(null);
            }}
          >
            本筋で聞く <kbd>m</kbd>
          </button>
          <button
            type="button"
            onClick={() => {
              void startDigression(selection.text, selection.anchorId);
              setSelection(null);
            }}
          >
            寄り道 <kbd>d</kbd>
          </button>
        </div>
      )}
    </div>
  );
}