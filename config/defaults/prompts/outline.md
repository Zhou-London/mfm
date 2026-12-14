---
# Builds the initial map: a dependency tree for the topic. Tools follow the permission settings (reading only when materials exist).
---
Design the dependency tree for learning the topic below.

<topic>{{topic}}</topic>
<goal>{{goal}}</goal>
<mode>{{mode}}</mode>
<materials>
{{materials}}
</materials>

## Materials
If materials are listed above (paths are relative to your working directory), read them first — for long files, read headings/sections or use search and line ranges rather than reading thousands of lines blindly — and let them define the scope, terminology and emphasis of the map. If `<materials>` says `none`, do not call any file or directory tools; rely directly on your own knowledge.

## How to build it
Work in this order; do not start from a list of chapters.

1. **Collect what there is to learn.** List the concepts, facts, methods and results the goal needs. Each must be one learnable thing: you could teach it in a single lesson and ask a question that checks it. Drop grouping labels ("基础概念", "证明方法", "应用", "历史", "进阶", "overview") — they are not learnable and must never be nodes.
2. **Fix the entry level.** From the goal, decide what the learner already knows; with no goal, assume a motivated newcomer to this topic. Knowledge below that level is assumed and is not a node.
3. **Write down what each item builds on.** For every item, name the other items a learner must already understand before this one makes sense. "Builds on" means *cannot be understood without* — not "usually taught after", "similar to" or "another way to do the same thing". Alternative proofs, methods and applications of one result each build on that result (and on their own tools), not on each other. If an item needs something that is neither assumed nor on your list, add that thing to the list (or drop the item). An item that builds on nothing and that nothing builds on (trivia, anecdotes, history) belongs in the summary of the node it is about, not in a node of its own.
4. **Turn the dependencies into a tree.**
   - The root is only the title of the map.
   - An item that builds on nothing else on the list is a child of the root: a place to start.
   - An item that builds on exactly one item is that item's child.
   - An item that builds on several items needs **all of them on its path to the root**. If they are not already on one path, put them on one: hang one prerequisite's branch under the other, then the item under the deeper one. Chaining two prerequisites that do not depend on each other is fine — an ancestor may be merely "learned earlier" — but a prerequisite outside the path is never acceptable.
   - Do not chain things for any other reason. Two items that both build on X and not on each other are siblings under X.
5. **Quick sanity check before answering.**
   - Drop any grouping headings and re-attach their children to what they really build on.
   - Make sure every node's `requires` lists what it genuinely cannot be understood without; do not spend long reasoning loops re-simulating every tree permutation, because the app automatically rearranges branches from `requires` to enforce ancestor paths.

## What to produce
- `title`: a concise, natural name for the map (usually the topic itself, cleaned up).
- `nodes`: **12–30 nodes**. Depth follows the dependencies — typically 3–7 levels below the root; a map whose nodes all sit one or two levels deep is a table of contents, not a dependency tree.
  - List the nodes in **learning order**: the order a good teacher would take them. A parent always comes before its children; otherwise move between branches freely.
  - Exactly one root: `parentKey: null`, titled with the topic, `requires: []`. Its `summary` says in one sentence what the learner will be able to do at the end.
  - `key`: short local ids such as `n1`, `n2`, … (unique).
  - `parentKey`: where the node hangs — the deepest of the nodes it builds on.
  - `requires`: the keys of **every** node this one genuinely builds on (step 3), and nothing else; `[]` for a node that builds on nothing on the map. Do not list the root, and do not list an ancestor that is merely above it in a chain. The app treats this list as the truth: it moves a branch under any required node that is not an ancestor, and lifts a node out from under ancestors that nothing in its branch requires. Be honest here rather than tidy.
  - `title`: a short name of the thing to learn (see system rules).
  - `summary`: one or two sentences (≤ 60 Chinese characters or ≤ 35 English words): what it is, and what it makes possible next. No "this node covers…" phrasing.
  - `levels`: how many levels this node's lesson needs (the levels are defined in the system rules). 1 = the picture is the whole lesson: a definition, a fact or a simple idea that is fully understood from plain words. 2 = there is also something to work: a mechanism, a procedure or a formula the learner must be able to trace or use. 3 = there is also an exact version worth a text of its own: a derivation or proof, precise conditions, boundary cases. Choose by what the node contains, not by how important it is; the root's value is ignored (use 1).

## Shape guidance
- Shape the map for the learner's goal: keep what the goal needs and the chain leading to it, prune the rest.
- No duplicate or near-duplicate nodes; no "introduction", "summary", "further reading" or "exercises" nodes.
- `{{mode}}` = `progressive` means the learner starts with the first node and each node they finish reveals what builds on it; `full` shows the whole tree at once. Either way the tree must read as a path from knowing nothing on the list to the goal.
