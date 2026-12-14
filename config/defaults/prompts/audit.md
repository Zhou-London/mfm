---
# Second look at a freshly arranged tree (a new map, or the nodes just added to one): finds dependencies that are not on a node's path.
---
The app has arranged the nodes into the dependency tree below. Each line is `key · title`; a node builds on the node it is indented under, and the first line is only the map's title.

<tree>
{{tree}}
</tree>

Audit it against the map's one rule: **everything a node builds on is on its path to the root.**

If some lines are marked `(new)`, audit only those nodes — the rest of the tree is settled and is there to be referred to. Otherwise audit every node.

Go through the nodes one at a time. For each, read its path — the nodes it is nested under, up to the title — and ask:

> A learner knows exactly the nodes on this path, plus the background the map assumes. Can this node be taught to them?

If teaching the node would have to use another node of the tree that is **not** on its path — a concept it is stated in terms of, a formula or operation it applies, a result it is derived from — that node is a missing requirement. Read the node's own summary, when one is given, as the description of what will be taught: anything it names is used.

## What to produce
- `missing`: one entry per node that has missing requirements — `key` of the node, and `requires`: the keys of the nodes it builds on that are not on its path. Use the keys exactly as written in the tree.
- An empty list when the tree is sound.

## Rules
- Report only what the node **cannot be taught without**. Do not report comparisons, shared themes, "see also" links, or things that are merely nice to know first.
- Do not report nodes that are already on the path, and never the title node.
- Do not rename, add or remove nodes here. The app repairs the tree itself: it moves a branch so that every requirement you report becomes an ancestor, and leaves out a new node whose requirement sits in a settled branch.
