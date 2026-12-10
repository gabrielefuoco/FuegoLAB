import "katex/dist/katex.min.css";
import "./markdown.css";
import { memo } from "react";
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
  type Options as ReactMarkdownOptions,
} from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { cn } from "@/core/ui";

export interface MarkdownProps {
  source: string;
  className?: string;
}

const REMARK_PLUGINS: ReactMarkdownOptions["remarkPlugins"] = [
  remarkGfm,
  remarkMath,
];
// rehype-katex v7 omits throwOnError from Options because its catch handler always falls back to throwOnError: false.
const REHYPE_PLUGINS: ReactMarkdownOptions["rehypePlugins"] = [
  [rehypeKatex, { strict: false }],
];

export interface SplitDisplayMathResult {
  stable: string;
  pendingMath: string | null;
}

/** Split trailing unclosed `$$...` blocks so live streaming renders raw text instead of a KaTeX error. */
export function splitUnclosedDisplayMath(source: string): SplitDisplayMathResult {
  let i = 0;
  let openIndex: number | null = null;
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  let atLineStart = true;

  while (i < source.length) {
    if (atLineStart) {
      let spaceCount = 0;
      while (
        spaceCount < 3 &&
        i + spaceCount < source.length &&
        source[i + spaceCount] === " "
      ) {
        spaceCount += 1;
      }
      const marker = source[i + spaceCount];
      if (marker === "`" || marker === "~") {
        let run = 0;
        while (source[i + spaceCount + run] === marker) {
          run += 1;
        }
        if (run >= 3) {
          const lineEnd = source.indexOf("\n", i + spaceCount + run);
          const restOfLine =
            lineEnd === -1
              ? source.slice(i + spaceCount + run)
              : source.slice(i + spaceCount + run, lineEnd);
          if (fenceChar === null && (marker !== "`" || !restOfLine.includes("`"))) {
            fenceChar = marker;
            fenceLen = run;
            i = lineEnd === -1 ? source.length : lineEnd + 1;
            atLineStart = true;
            continue;
          }
          if (fenceChar === marker && run >= fenceLen && /^[ \t\r]*$/.test(restOfLine)) {
            fenceChar = null;
            fenceLen = 0;
            i = lineEnd === -1 ? source.length : lineEnd + 1;
            atLineStart = true;
            continue;
          }
        }
      }
    }

    const ch = source[i]!;
    if (ch === "\n") {
      atLineStart = true;
      i += 1;
      continue;
    }
    atLineStart = false;

    if (fenceChar !== null) {
      i += 1;
      continue;
    }

    if (ch === "\\") {
      i += 2;
      continue;
    }

    if (ch === "`" && openIndex === null) {
      let tickLen = 0;
      while (source[i + tickLen] === "`") {
        tickLen += 1;
      }
      let search = i + tickLen;
      let closed = false;
      while (search < source.length) {
        if (source[search] === "`") {
          let closeLen = 0;
          while (source[search + closeLen] === "`") {
            closeLen += 1;
          }
          if (closeLen === tickLen) {
            i = search + closeLen;
            closed = true;
            break;
          }
          search += closeLen;
        } else {
          search += 1;
        }
      }
      if (!closed) {
        i += tickLen;
      }
      continue;
    }

    if (ch === "$" && source[i + 1] === "$") {
      openIndex = openIndex === null ? i : null;
      i += 2;
      continue;
    }

    i += 1;
  }

  if (openIndex === null) {
    return { stable: source, pendingMath: null };
  }
  return {
    stable: source.slice(0, openIndex),
    pendingMath: source.slice(openIndex),
  };
}

export function isExternalUrl(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

const MARKDOWN_COMPONENTS: Components = {
  a({ href, children, node: _node, ...rest }) {
    const safeHref = href ? defaultUrlTransform(href) : "";
    if (!safeHref) {
      return <span>{children}</span>;
    }
    const external = isExternalUrl(safeHref);
    return (
      <a
        {...rest}
        href={safeHref}
        target={external ? "_blank" : undefined}
        rel={external ? "noopener noreferrer" : undefined}
      >
        {children}
      </a>
    );
  },
  table({ children, node: _node, ...rest }) {
    return (
      <div className="md-table-wrap">
        <table {...rest}>{children}</table>
      </div>
    );
  },
};

export const Markdown = memo(function Markdown({
  source,
  className,
}: MarkdownProps) {
  const { stable, pendingMath } = splitUnclosedDisplayMath(source);
  return (
    <div className={cn("md-prose", className)}>
      {stable && (
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={REHYPE_PLUGINS}
          urlTransform={defaultUrlTransform}
          components={MARKDOWN_COMPONENTS}
        >
          {stable}
        </ReactMarkdown>
      )}
      {pendingMath && (
        <div className="whitespace-pre-wrap font-mono text-[0.85em] text-secondary">
          {pendingMath}
        </div>
      )}
    </div>
  );
});

export default Markdown;
