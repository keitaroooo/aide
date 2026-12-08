import type { ReactNode } from "react";

export type BoardMessageSegment =
  | { type: "text"; value: string }
  | { type: "link"; label: string; href: string }
  | { type: "image"; alt: string; src: string };

const INLINE_MD_RE =
  /!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|(https?:\/\/[^\s<>\])"']+)/g;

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
      } else {
        segments.push({ type: "text", value: token });
      }
    } else if (token.startsWith("[")) {
      const href = normalizeHttpUrl(match[4]);
      if (href) {
        segments.push({ type: "link", label: match[3], href });
      } else {
        segments.push({ type: "text", value: token });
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

export function boardMessageBodyNodes(content: string): ReactNode[] {
  return segmentBoardMessageContent(content).map((seg, i) => {
    if (seg.type === "text") {
      return seg.value;
    }
    if (seg.type === "link") {
      return (
        <a
          key={i}
          className="board-msg-link"
          href={seg.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {seg.label}
        </a>
      );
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

export function BoardMessageBody({ content }: { content: string }) {
  return <div className="board-msg-body">{boardMessageBodyNodes(content)}</div>;
}