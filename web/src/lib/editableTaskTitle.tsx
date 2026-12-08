import { useEffect, useId, useRef, useState } from "react";

export function EditableTaskTitle({
  title,
  editable,
  className,
  inputClassName,
  onSave,
}: {
  title: string;
  editable: boolean;
  className?: string;
  inputClassName?: string;
  onSave: (next: string) => void | Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [saving, setSaving] = useState(false);
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setDraft(title);
  }, [title, editing]);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  async function commit() {
    const next = draft.trim();
    if (!next || next === title) {
      setEditing(false);
      setDraft(title);
      return;
    }
    setSaving(true);
    try {
      await onSave(next);
      setEditing(false);
    } catch {
      setDraft(title);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  function startEdit(e?: React.SyntheticEvent) {
    e?.stopPropagation();
    if (!editable || saving) return;
    setDraft(title);
    setEditing(true);
  }

  if (!editable) {
    return <span className={className}>{title}</span>;
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        id={inputId}
        className={inputClassName ?? "task-title-input"}
        value={draft}
        disabled={saving}
        aria-label="タスク名"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            setDraft(title);
            setEditing(false);
          }
        }}
        onBlur={() => void commit()}
      />
    );
  }

  return (
    <span className="task-title-wrap">
      <span className={className} onDoubleClick={startEdit} title="ダブルクリックで名前変更">
        {title}
      </span>
      <button
        type="button"
        className="task-title-edit-btn"
        aria-label="タイトルを編集"
        onClick={startEdit}
      >
        ✎
      </button>
    </span>
  );
}