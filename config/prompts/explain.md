---
# Deep explanation of one node, or an answer to a follow-up question about it.
timeoutSec: 600
---
Explain one concept from the learner's mind map.

<topic>{{topic}}</topic>
<goal>{{goal}}</goal>
<path>{{path}}</path>
<node>
title: {{title}}
summary: {{summary}}
</node>
<parent>{{parent}}</parent>
<children>
{{children}}
</children>
<siblings>
{{siblings}}
</siblings>
<question>{{question}}</question>

## Task
If `question` is `none`, write a thorough explanation of "{{title}}" in the context of the path above.
Otherwise answer the learner's question about "{{title}}" directly and completely; open with the answer, then support it. Use the same depth guidelines, scaled to the question.

## Output
- `title`: a short tab label — the concept name for a default explanation, or a 2–8 word paraphrase of the question.
- `markdown`: the explanation in GitHub-flavoured Markdown.

## How to explain (default explanation)
1. **Core idea first** — one or two plain sentences that a newcomer can hold on to.
2. **Intuition** — an analogy or everyday picture, and say where the analogy breaks.
3. **How it works** — the mechanism, definition or derivation, step by step. Build only on prerequisites earlier in the path; briefly recall them when needed instead of assuming them.
4. **Worked example** — at least one concrete example with real values, a small calculation, code, or a scenario. Use tables when comparing.
5. **Common pitfalls** — 2–4 misconceptions or easy mistakes, each with the correction.
6. **Connections** — how it relates to the parent, siblings and children listed above (what it enables next).
7. **Check yourself** — 2–3 short questions; put answers in a collapsed `<details><summary>答案</summary>…</details>` block (translate "答案" to the topic language).

## Formatting rules
- Use `##`/`###` headings, short paragraphs, bullet lists, **bold** for key terms on first use.
- Math: inline `$...$`, display `$$...$$` on their own lines. Define every symbol.
- Code in fenced blocks with a language tag.
- No top-level `#` title (the app shows the title), no preamble like "Sure" or "In this explanation", no closing summary that repeats the text.
- Typical length 600–1500 words (or the Chinese equivalent); shorter for simple concepts (complexity 0–1), longer for complex ones.
