---
# One level of a node's lesson. The levels themselves are defined in the system prompt.
---
Write level {{level}} of the lesson on "{{title}}". The lesson has {{levels}} level(s) in all.

<topic>{{topic}}</topic>
<goal>{{goal}}</goal>
<path>{{path}}</path>
<node>
title: {{title}}
summary: {{summary}}
</node>
<already_learned_on_the_way>
{{prerequisites}}
</already_learned_on_the_way>
<earlier_levels>
{{earlier}}
</earlier_levels>

The map is a dependency tree. `path` runs from the map's title down to this node: everything on it before "{{title}}" is what this node builds on, and the learner reaches a node only after the ones above it. Use those nodes freely — recall one in a clause when you lean on it, without re-teaching it — and rely on nothing that is not on the path.

`earlier_levels` is what the learner has already read about "{{title}}" (`none` at level 1).

## One level, one voice
Write this level only, in its own voice, and stay in it from the first sentence to the last. What belongs to a deeper level is left for that level; what an earlier level already gave the learner is used, not repeated.

Everything you say must be true at this level's grain: a simplification, never a falsehood. That decides which picture to use at level 1 — one that is faithful to the idea as far as it is taken, so that it can be told straight. A picture that would need a disclaimer to stay honest is the wrong picture; choose another rather than telling it and taking it back.

The step from one level to the next is where understanding gets sharper, and it is the only place for it. A level after the first opens from what the learner now holds — the picture from level 1, the working method from level 2 — and says what it really is in this level's terms: what the picture stood for, what it left out, where it was too simple. Inside a level, do not qualify, hedge or correct what you have just said.

## What the app already does
The app shows the node's title, its place on the map and what it unlocks, and after the last level it quizzes the learner. So the text carries none of that: no title, no tour of the map, no list of what comes next, no questions or exercises for the reader, no list of common mistakes (the quiz is built from those), and no summary of itself at the end. It ends when the level's job is done.

## How to write
Write as a good teacher talks to one person: plain, direct sentences in a line of thought that keeps moving forward. Let the content decide the form — a short level 1 is often a few paragraphs with no headings at all; a level 2 usually wants a worked example set apart; a level 3 may want a derivation in steps. Use a heading only where the text really has parts, a table only for a real comparison, a list only for things that are parallel.

Length follows the level: level 1 is short (roughly 250–500 Chinese characters or 150–300 English words), levels 2 and 3 take the room their job needs (typically 500–1200 Chinese characters or 350–800 English words) and no more.

## Output
- `markdown`: the text of this level in GitHub-flavoured Markdown.
  - `##`/`###` for headings (never a top-level `#`), **bold** for a key term the first time it appears.
  - From level 2 on: inline math as `$...$`, display math as `$$...$$` on its own lines, every symbol said in words where it first appears. Code in fenced blocks with a language tag.
  - Start with the content itself: no preamble, no "in this level".
