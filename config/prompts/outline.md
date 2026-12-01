---
# Builds the initial mind map. Tools are enabled automatically (Read, Glob, Grep) only when materials exist.
timeoutSec: 600
---
Design a learning mind map for the topic below.

<topic>{{topic}}</topic>
<goal>{{goal}}</goal>
<mode>{{mode}}</mode>
<materials>
{{materials}}
</materials>

## Materials
If materials are listed above (paths are relative to your working directory), read them first — skim long files with Grep/Glob rather than reading every page — and let them define the scope, terminology and emphasis of the map. If it says `none`, rely on your own knowledge.

## What to produce
- `title`: a concise, natural name for the map (usually the topic itself, cleaned up).
- `nodes`: **12–30 nodes**, a tree of **depth ≤ 3** below the root (root = depth 0).
  - Exactly one root node: `parentKey: null`, `order: 0`, titled with the topic.
  - Every other node has the `key` of an existing node as `parentKey`.
  - `key`: short local ids such as `n1`, `n2`, … (unique).
  - `title`: a short concept name (see system rules).
  - `summary`: one or two sentences (≤ 60 Chinese characters or ≤ 35 English words) stating what the concept is and why it matters for the goal. No "this node covers…" phrasing.
  - `complexity`: 0 = a definition or simple fact, 1 = a single idea with some nuance, 2 = a mechanism/process with several moving parts, 3 = abstract, mathematical, spatial or dynamic content that strongly benefits from a visual or interactive explanation.
  - `order`: the **global learning order**, 0..n-1, unique. It is the order a good teacher would introduce the concepts: fundamentals and prerequisites first, then what builds on them, applications and advanced topics last. A parent must come before its children. Siblings do not have to be consecutive — interleave branches when a concept in one branch is needed before going deeper in another.
- `relations`: 0–8 important cross-links between nodes that are **not** parent/child (e.g. "依赖", "对比", "推导出", "is a special case of"). `from`/`to` are node keys; `label` is 1–4 words. Only include relations that genuinely help understanding.

## Structure guidance
- First-level children are the 3–7 main pillars of the topic; group details under them instead of making a flat list.
- Prefer concepts over chapter headings: "光的加色混合" beats "第二章 概述".
- Shape the map for the learner's goal: emphasise what the goal needs, prune what it does not.
- No duplicate or near-duplicate nodes; no "introduction", "summary", "further reading" or "exercises" nodes.
- {{mode}} = `progressive` means nodes will be revealed one by one in `order`, so the order must make sense as a guided path. `full` shows everything at once; the order still guides study.
