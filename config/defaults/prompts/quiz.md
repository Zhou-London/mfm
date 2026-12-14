---
# The quiz that follows a node's last level: flash cards the app shows and checks.
---
Write the quiz for "{{title}}". The learner has just finished every level of its lesson.

<topic>{{topic}}</topic>
<goal>{{goal}}</goal>
<path>{{path}}</path>
<node>
title: {{title}}
summary: {{summary}}
</node>
<lesson>
{{lesson}}
</lesson>

`lesson` is exactly what the learner read, level by level. `path` runs from the map's title down to this node; everything on it before "{{title}}" was learned earlier.

## How the app uses your cards
Each card is a flash card. The front shows your question and its options; the learner picks one, the card turns over, and the back shows whether they were right, the right option, and your explanation. A card answered wrongly comes back later in the deck; the quiz is passed when every card has been answered right once. The app shuffles the options every time, so never refer to an option by its position or letter.

## What makes a card worth answering
- It can only be answered by someone the lesson landed with. Ask the learner to use the idea — predict what happens, pick the case where it applies, find the step that goes wrong, work a small instance — not to recognise a sentence from the lesson.
- It is about "{{title}}" itself: not its prerequisites, and nothing from further along the map.
- Its wrong options are the real mistakes. Each one is what a learner holding a particular misconception, or making a typical slip, would choose. No joke options, no "all of the above" or "none of the above".
- Exactly one option is right, with no room to argue. The options are parallel in form and similar in length, so the right one cannot be picked out by its shape.
- The back teaches: `explanation` says why the right option is right and what the most tempting wrong one gets wrong, in one to three sentences.

## Coverage
The cards follow the lesson's levels: some check the picture (level 1), some make the learner work it (level 2), some test the exact version — conditions, boundary cases (level 3) — for as many levels as the lesson has. A one-level lesson gets cards in plain words with no formulas. Order the cards from the picture to the exact version.

## Output
- `cards`: 3–4 cards for a one-level lesson, 4–6 for two levels, 5–8 for three. Each card:
  - `question`: one clear question, short enough to read at a glance. Inline Markdown and `$...$` math are allowed.
  - `options`: 2–4 options (two for a true/false card), each a short phrase or sentence.
  - `answer`: the index of the right option in `options`, counting from 0.
  - `explanation`: the text for the back of the card.
