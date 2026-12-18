import "katex/dist/katex.min.css";
import "./markdown.css";
import { Children, isValidElement, memo, type ReactNode } from "react";
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
  type Options as ReactMarkdownOptions,
} from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { cn } from "@/core/ui";
import { LinkPreview } from "./LinkPreview";
import { MermaidDiagram } from "./MermaidDiagram";
import { remarkCallouts } from "./remarkCallouts";
import { remarkHtmlFences } from "./remarkHtmlFences";
import { YouTubeEmbed } from "./YouTubeEmbed";
import { parseYouTubeId } from "./youtube";

export interface MarkdownProps {
  source: string;
  className?: string;
}

const REMARK_PLUGINS: ReactMarkdownOptions["remarkPlugins"] = [
  remarkGfm,
  remarkMath,
  remarkHtmlFences,
  remarkCallouts,
];

/**
 * Schema GitHub-like, esteso con i tag utili alla prosa e con `strip` più severo:
 * script/style/svg/iframe spariscono con tutto il loro contenuto. `on*` e
 * `javascript:` sono già fuori dallo schema di default; `rehype-raw` parsifica
 * l'HTML e `rehype-sanitize` lo ripulisce **prima** di KaTeX.
 */
const HTML_SCHEMA = {
  ...defaultSchema,
  strip: [
    ...(defaultSchema.strip ?? []),
    "style",
    "svg",
    "math",
    "iframe",
    "object",
    "embed",
    "form",
    "template",
    "meta",
    "link",
    "base",
  ],
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "figure",
    "figcaption",
    "mark",
    "time",
    "small",
  ],
  attributes: {
    ...defaultSchema.attributes,
    time: ["dateTime"],
    // I callout (`remarkCallouts`) sono `<div class="md-callout md-callout-<tipo>">`: la
    // sanificazione deve lasciar passare la classe, o il div torna nudo (QA UI).
    div: ["className", "dataCallout"],
  },
};

// L'ordine conta: rehype-raw crea i nodi HTML, rehype-sanitize li pulisce, KaTeX
// genera l'HTML fidato dei math dopo la sanificazione.
const REHYPE_PLUGINS: ReactMarkdownOptions["rehypePlugins"] = [
  rehypeRaw,
  [rehypeSanitize, HTML_SCHEMA],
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

function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return nodeText(node.props.children);
  }
  return "";
}

function meaningfulChildren(children: ReactNode): ReactNode[] {
  return Children.toArray(children).filter(
    (child) => !(typeof child === "string" && child.trim() === ""),
  );
}

function standaloneLink(
  children: ReactNode,
): { href: string; children: ReactNode } | null {
  const nodes = meaningfulChildren(children);
  if (nodes.length !== 1) return null;
  const only = nodes[0];
  if (!isValidElement<{ href?: unknown; children?: ReactNode }>(only)) {
    return null;
  }
  if (typeof only.props.href !== "string" || !only.props.href) return null;
  return { href: only.props.href, children: only.props.children };
}

function fenceFromChildren(
  children: ReactNode,
): { lang: string | null; text: string } | null {
  const nodes = meaningfulChildren(children);
  if (nodes.length !== 1) return null;
  const only = nodes[0];
  if (!isValidElement<{ className?: string; children?: ReactNode }>(only)) {
    return null;
  }
  const className =
    typeof only.props.className === "string" ? only.props.className : "";
  const match = /(?:^|\s)language-([^\s]+)/.exec(className);
  return {
    lang: match ? match[1]!.toLowerCase() : null,
    text: nodeText(only.props.children),
  };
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
  p({ children, node: _node, ...rest }) {
    const link = standaloneLink(children);
    if (link) {
      const safeHref = defaultUrlTransform(link.href);
      if (safeHref && isExternalUrl(safeHref)) {
        const videoId = parseYouTubeId(safeHref);
        if (videoId) return <YouTubeEmbed videoId={videoId} />;
        return <LinkPreview href={safeHref}>{link.children}</LinkPreview>;
      }
    }
    return <p {...rest}>{children}</p>;
  },
  pre({ children, node: _node, ...rest }) {
    const fence = fenceFromChildren(children);
    if (fence?.lang === "mermaid") {
      return <MermaidDiagram code={fence.text} />;
    }
    if (fence?.lang === "youtube") {
      const videoId = parseYouTubeId(fence.text);
      if (videoId) return <YouTubeEmbed videoId={videoId} />;
    }
    return <pre {...rest}>{children}</pre>;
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
        <div className="whitespace-pre-wrap font-mono text-meta text-secondary">
          {pendingMath}
        </div>
      )}
    </div>
  );
});

export default Markdown;
