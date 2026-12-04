import { Fragment, type ReactNode } from "react";

// Trình hiển thị Markdown tối giản và an toàn (không dùng innerHTML).
const safeUrl = (u: string) => /^(\/images\/[\w.-]+|https:\/\/[^\s]+)$/.test(u);

function inline(text: string): ReactNode[] {
  const parts = text.split(/(!\[[^\]]*\]\([^)\s]+\)|\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`|_[^_]+_|\*[^*]+\*)/g);
  return parts.map((p, i) => {
    const img = p.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (img) {
      return safeUrl(img[2]) ? (
        <a key={i} href={img[2]} target="_blank" rel="noreferrer">
          <img className="md-img" src={img[2]} alt={img[1]} loading="lazy" />
        </a>
      ) : (
        <Fragment key={i}>{img[1]}</Fragment>
      );
    }
    const link = p.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link) {
      return safeUrl(link[2]) ? (
        <a key={i} href={link[2]} target="_blank" rel="noreferrer">
          {link[1]}
        </a>
      ) : (
        <Fragment key={i}>{link[1]}</Fragment>
      );
    }
    if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (/^`[^`]+`$/.test(p)) return <code key={i}>{p.slice(1, -1)}</code>;
    if (/^(_[^_]+_|\*[^*]+\*)$/.test(p)) return <em key={i}>{p.slice(1, -1)}</em>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}

export function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[] } | null = null;
  const flush = () => {
    if (!list) return;
    out.push(list.ordered ? <ol key={out.length}>{list.items}</ol> : <ul key={out.length}>{list.items}</ul>);
    list = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    const ul = line.match(/^\s*[-*•]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (h) {
      flush();
      const level = Math.min(h[1].length + 2, 6);
      const Tag = `h${level}` as "h3";
      out.push(<Tag key={out.length}>{inline(h[2])}</Tag>);
    } else if (ul || ol) {
      const ordered = Boolean(ol);
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push(<li key={list.items.length}>{inline((ul ?? ol)![1])}</li>);
    } else if (/^---+$/.test(line)) {
      flush();
      out.push(<hr key={out.length} />);
    } else if (line.trim() === "") {
      flush();
    } else {
      flush();
      out.push(<p key={out.length}>{inline(line)}</p>);
    }
  }
  flush();
  return <div className="md">{out}</div>;
}
