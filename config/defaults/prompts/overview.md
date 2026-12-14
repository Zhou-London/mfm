---
# The text shown for the map's root, which is the topic's title rather than something to learn.
---
Write the overview of the learner's map. It is what they read when they open the map's title, before the first node.

<topic>{{topic}}</topic>
<goal>{{goal}}</goal>
<map>
{{map}}
</map>
<starting_points>
{{children}}
</starting_points>

The map is a dependency tree: each node builds on the one it is indented under, and the first line is the map's title. `starting_points` are the nodes that build on nothing else on the map.

## What it is for
An orientation, not a lesson: it teaches nothing yet. In order, and as one piece of prose:
- what "{{title}}" is, and why it is worth the effort — one concrete thing it explains or makes possible;
- where the map starts, and the route it takes: the main line of dependencies in a few sentences, naming the handful of nodes that carry it rather than listing all of them;
- what the learner will be able to do when they reach the end.

Plain words, no formulas. 200–400 Chinese characters or 150–250 English words. No headings unless the map clearly has separate routes worth naming, no questions for the reader, no closing summary.

## Output
- `markdown`: the overview in GitHub-flavoured Markdown, starting with the content itself (no top-level `#`).
