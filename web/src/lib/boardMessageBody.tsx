import type { MouseEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  resolveTaskIdFromHref,
  type TaskFileResolve,
} from "./taskFileResolve";

export type BoardMessageSegment =
  | { type: "text"; value: string }
  | { type: "link"; label: string; href: string }
  | { type: "localLink"; label: string; path: string }
  | { type: "image"; alt: string; src: string }
  | { type: "imageAlt"; alt: string };

const INLINE_MD_RE =
  /!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|(https?:\/\/[^\s<>\])"']+)/g;

const INLINE_FMT_RE = /\*\*([^*]+)\*\*|`([^`]+)`/g;

/** Home row `.task-main` navigates on click — links must win. */
function stopMessageLinkBubble(e: MouseEvent) {
  e.stopPropagation();
}

function normalizeHttpUrl(raw: string): string | null {
  const s = raw.trim();
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

function textInlineNodes(text: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  const re = new RegExp(INLINE_FMT_RE.source, INLINE_FMT_RE.flags);
  let match: RegExpExecArray | null;
  let n = 0;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
    }
    if (match[1] !== undefined) {
      nodes.push(
        <strong key={`${keyBase}-s${n}`}>{match[1]}</strong>,
      );
    } else if (match[2] !== undefined) {
      nodes.push(
        <code key={`${keyBase}-c${n}`} className="board-msg-code">
          {match[2]}
        </code>,
      );
    }
    n += 1;
    last = re.lastIndex;
  }
  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes.length > 0 ? nodes : [text];
}

/** Inline markdown images, links, and bare https URLs — not full markdown. */
export function segmentBoardMessageContent(content: string): BoardMessageSegment[] {
  const segments: BoardMessageSegment[] = [];
  let lastIndex = 0;
  const re = new RegExp(INLINE_MD_RE.source, INLINE_MD_RE.flags);
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: "text", value: content.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith("![")) {
      const href = normalizeHttpUrl(match[2]);
      if (href) {
        segments.push({ type: "image", alt: match[1], src: href });
      } else if (match[1]) {
        segments.push({ type: "imageAlt", alt: match[1] });
      }
    } else if (token.startsWith("[")) {
      const href = normalizeHttpUrl(match[4]);
      if (href) {
        segments.push({ type: "link", label: match[3], href });
      } else {
        segments.push({ type: "localLink", label: match[3], path: match[4].trim() });
      }
    } else {
      const href = normalizeHttpUrl(match[5]);
      if (href) {
        segments.push({ type: "link", label: match[5], href });
      } else {
        segments.push({ type: "text", value: match[5] });
      }
    }
    lastIndex = re.lastIndex;
  }
  if (lastIndex < content.length) {
    segments.push({ type: "text", value: content.slice(lastIndex) });
  }
  return segments;
}

export type ResolvedTaskLink = { id: string; label: string };

export function resolvedTaskLinksInText(
  content: string,
  resolve?: TaskFileResolve,
): ResolvedTaskLink[] {
  if (!resolve?.map || Object.keys(resolve.map).length === 0) return [];
  const seen = new Set<string>();
  const out: ResolvedTaskLink[] = [];
  for (const seg of segmentBoardMessageContent(content)) {
    if (seg.type !== "localLink") continue;
    const id = resolveTaskIdFromHref(seg.path, resolve.map, resolve.contextFile);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: seg.label });
  }
  return out;
}

export function boardMessageBodyNodes(
  content: string,
  resolve?: TaskFileResolve,
): ReactNode[] {
  return segmentBoardMessageContent(content).map((seg, i) => {
    if (seg.type === "text") {
      return <span key={i}>{textInlineNodes(seg.value, `t${i}`)}</span>;
    }
    if (seg.type === "localLink") {
      const taskId = resolve
        ? resolveTaskIdFromHref(seg.path, resolve.map, resolve.contextFile)
        : undefined;
      if (taskId) {
        return (
          <Link
            key={i}
            className="board-msg-link board-msg-link--task"
            to={`/tasks/${taskId}/board`}
            onMouseDown={stopMessageLinkBubble}
            onClick={stopMessageLinkBubble}
          >
            {textInlineNodes(seg.label, `l${i}`)}
          </Link>
        );
      }
      return (
        <span key={i} className="board-msg-link board-msg-link--local">
          {textInlineNodes(seg.label, `l${i}`)}
        </span>
      );
    }
    if (seg.type === "link") {
      return (
        <a
          key={i}
          className="board-msg-link"
          href={seg.href}
          target="_blank"
          rel="noopener noreferrer"
          onMouseDown={stopMessageLinkBubble}
          onClick={stopMessageLinkBubble}
        >
          {textInlineNodes(seg.label, `a${i}`)}
        </a>
      );
    }
    if (seg.type === "imageAlt") {
      return <span key={i}>{seg.alt}</span>;
    }
    return (
      <img
        key={i}
        className="board-msg-img"
        src={seg.src}
        alt={seg.alt}
        loading="lazy"
      />
    );
  });
}

export function BoardMessageBody({
  content,
  resolve,
}: {
  content: string;
  resolve?: TaskFileResolve;
}) {
  return (
    <div className="board-msg-body">{boardMessageBodyNodes(content, resolve)}</div>
  );
}