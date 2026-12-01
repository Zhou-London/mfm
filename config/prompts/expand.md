---
# Adds child nodes below one existing node.
timeoutSec: 300
---
The learner wants to go deeper into one node of their mind map. Propose new sub-concepts for it.

<topic>{{topic}}</topic>
<goal>{{goal}}</goal>
<path>{{path}}</path>
<node>
title: {{title}}
summary: {{summary}}
</node>
<parent>{{parent}}</parent>
<siblings>
{{siblings}}
</siblings>
<existing_children>
{{existingChildren}}
</existing_children>

## What to produce
- `children`: **3–7 new nodes** that break "{{title}}" into its most important sub-concepts, mechanisms, cases or applications, ordered in a sensible learning sequence (prerequisites first).
  - `key`: short new ids such as `c1`, `c2`, … (unique; never reuse existing titles as keys).
  - `parentKey`: `null` for a direct child of "{{title}}". You may nest one more level by setting `parentKey` to the key of another new child listed **earlier** — only when that grouping is clearly helpful.
  - `title`, `summary`, `complexity` follow the same rules as the map: short concept names, one or two sentence summaries (≤ 60 Chinese characters or ≤ 35 English words), complexity 0–3 (3 = abstract/spatial/dynamic, strongly benefits from a visualization).
- `relations`: 0–4 cross-links that are not parent/child. `from`/`to` must be new keys or the literal `self` (meaning "{{title}}"). `label` is 1–4 words.

## Rules
- Do not repeat anything already in existing_children, siblings, parent or path — go deeper, not sideways.
- Stay within the scope of "{{title}}" as seen from the topic and goal; skip trivia.
- If the learner has materials in the working directory, align with them.
