import type { ReactNode } from "react";

export interface StudentMarkdownContentProps {
  content: string;
}

type BlockNode =
  | { kind: "code"; language: string; code: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] }
  | { kind: "p"; text: string };

const INLINE_PATTERN = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|(?<![A-Za-z0-9])_[^_\n]+_(?![A-Za-z0-9]))/g;

function renderInline(text: string, keyPrefix = "inl"): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let tokenIndex = 0;

  for (const match of text.matchAll(INLINE_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      nodes.push(text.slice(lastIndex, index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${tokenIndex}`;
    tokenIndex += 1;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code className="student-inline-code" key={key}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={key}>
          {renderInline(token.slice(2, -2), key)}
        </strong>,
      );
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      nodes.push(
        <em key={key}>
          {renderInline(token.slice(1, -1), key)}
        </em>,
      );
    } else {
      nodes.push(token);
    }

    lastIndex = index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes.length > 0 ? nodes : [text];
}

function parseMarkdownBlocks(raw: string): BlockNode[] {
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: BlockNode[] = [];

  let index = 0;
  let paragraphLines: string[] = [];

  function flushParagraph() {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join("\n").trim();
    if (text) {
      blocks.push({ kind: "p", text });
    }
    paragraphLines = [];
  }

  while (index < lines.length) {
    const line = lines[index] ?? "";

    const fenceMatch = line.match(/^\s*```([A-Za-z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      flushParagraph();
      const language = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index] ?? "")) {
        codeLines.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) {
        index += 1;
      }
      blocks.push({ kind: "code", language, code: codeLines.join("\n") });
      continue;
    }

    if (/^\s*$/.test(line)) {
      flushParagraph();
      index += 1;
      continue;
    }

    const unorderedMatch = line.match(/^\s*[-*]\s+(.+)$/);
    if (unorderedMatch) {
      flushParagraph();
      const items: string[] = [];
      while (index < lines.length) {
        const itemMatch = (lines[index] ?? "").match(/^\s*[-*]\s+(.+)$/);
        if (!itemMatch) break;
        items.push(itemMatch[1]!.trim());
        index += 1;
      }
      blocks.push({ kind: "ul", items });
      continue;
    }

    const orderedMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (orderedMatch) {
      flushParagraph();
      const items: string[] = [];
      while (index < lines.length) {
        const itemMatch = (lines[index] ?? "").match(/^\s*\d+\.\s+(.+)$/);
        if (!itemMatch) break;
        items.push(itemMatch[1]!.trim());
        index += 1;
      }
      blocks.push({ kind: "ol", items });
      continue;
    }

    paragraphLines.push(line);
    index += 1;
  }

  flushParagraph();

  if (blocks.length === 0) {
    blocks.push({ kind: "p", text: raw });
  }

  return blocks;
}

export function StudentMarkdownContent({ content }: StudentMarkdownContentProps) {
  const blocks = parseMarkdownBlocks(content);

  return (
    <div className="student-markdown">
      {blocks.map((block, index) => {
        const key = `blk-${index}`;
        if (block.kind === "code") {
          return (
            <pre className="student-code-block" key={key}>
              <code data-language={block.language || undefined}>{block.code}</code>
            </pre>
          );
        }
        if (block.kind === "ul") {
          return (
            <ul className="student-markdown-list" key={key}>
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-${itemIdx}`}>{renderInline(item, `${key}-${itemIdx}`)}</li>
              ))}
            </ul>
          );
        }
        if (block.kind === "ol") {
          return (
            <ol className="student-markdown-list" key={key}>
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-${itemIdx}`}>{renderInline(item, `${key}-${itemIdx}`)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p className="message-content" key={key}>
            {renderInline(block.text, key)}
          </p>
        );
      })}
    </div>
  );
}
