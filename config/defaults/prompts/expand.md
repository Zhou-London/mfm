---
# Grows the map past one node: adds what can be learned next, building on it.
---
The learner wants to go further from one node of their map. Propose what can be learned next, building on it.

<topic>{{topic}}</topic>
<goal>{{goal}}</goal>
<map>
{{map}}
</map>
<node>
title: {{title}}
summary: {{summary}}
</node>
<already_learned_on_the_way>
{{prerequisites}}
</already_learned_on_the_way>
<existing_children>
{{existingChildren}}
</existing_children>

The map above is a dependency tree: each node builds on its parent, and everything a node builds on is one of its ancestors. The new nodes must keep it that way.

## What to produce
- `children`: **3–7 new nodes**, each one learnable thing that **builds on "{{title}}"** — a learner who has just understood "{{title}}" (and everything above it in the map) is ready for it, and could not have understood it before. Typical candidates: the next idea it leads to, a method that uses it, a consequence, a special case worth its own lesson, a common application.
  - List them in learning order.
  - `key`: short new ids such as `c1`, `c2`, … (unique).
  - `parentKey`: `null` when the node builds directly on "{{title}}". When a new node builds on another new node, set `parentKey` to that node's key (it must be listed **earlier**).
  - `requires`: the keys of every **new** node this one genuinely builds on, plus the literal `self` when it builds on "{{title}}" itself — and nothing else. If it builds on two new nodes, put those two on one path (one under the other) and this node under the deeper one. The app treats this list as the truth: it moves a branch under any required node that is not an ancestor, and lifts a node out from under new nodes that nothing in its branch requires.
  - `title`, `summary` follow the same rules as the map: short names of the thing to learn, one or two sentence summaries (≤ 60 Chinese characters or ≤ 35 English words) saying what it is and what it makes possible.
  - `levels`: how many levels this node's lesson needs (the levels are defined in the system rules). 1 = the picture is the whole lesson: fully understood from plain words. 2 = there is also something to work: a mechanism, a procedure or a formula to trace or use. 3 = there is also an exact version worth a text of its own: a derivation or proof, precise conditions, boundary cases.

## Rules
- A new node may build only on "{{title}}", on its ancestors, or on other new nodes. If a candidate needs something that sits in another branch of the map, it does not belong here — leave it out.
- Nothing that is already anywhere in the map, under any wording.
- No grouping labels ("应用", "进阶", "更多…"): every node is one learnable thing.
- No steps of a procedure as separate nodes unless each step is a result worth learning on its own.
- Stay within the topic and goal; skip trivia. If the learner has materials in the working directory, align with them.
