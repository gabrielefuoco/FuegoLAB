import "katex/dist/katex.min.css";
import "./markdown.css";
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
const REHYPE_PLUGINS: ReactMarkdownOptions["rehypePlugins"] = [
  [rehypeKatex, { strict: false }],
];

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

export function Markdown({ source, className }: MarkdownProps) {
  return (
    <div className={cn("md-prose", className)}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        urlTransform={defaultUrlTransform}
        components={MARKDOWN_COMPONENTS}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}

export default Markdown;
