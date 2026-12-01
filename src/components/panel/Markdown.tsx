"use client";

import "katex/dist/katex.min.css";
import { memo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

const remarkPlugins = [remarkGfm, remarkMath];
const rehypePlugins = [rehypeKatex];

function MarkdownImpl({ children }: { children: string }) {
  return (
    <div className="mfm-md">
      <ReactMarkdown
        components={{
          a: ({ href, title, children }) => (
            <a href={href} rel="noreferrer" target="_blank" title={title}>
              {children}
            </a>
          ),
        }}
        rehypePlugins={rehypePlugins}
        remarkPlugins={remarkPlugins}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownImpl);
