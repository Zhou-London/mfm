---
# Generates a self-contained interactive HTML widget or a Three.js animation for one node.
vars:
  runtime: |
    - The document is rendered in a sandboxed, isolated iframe: scripts run, but do NOT use localStorage/sessionStorage/IndexedDB/cookies, and there is NO network (no fetch, no CDN, no external fonts or images), NO alert/confirm/prompt, NO popups or forms submission.
    - The host injects an import map at the start of `<head>` that provides Three.js r187:
      `import * as THREE from "three";` and addons such as `import { OrbitControls } from "three/addons/controls/OrbitControls.js";`
      Use only these two specifiers for imports, inside `<script type="module">`. Do NOT write your own `<script type="importmap">` and do NOT link any CDN.
    - Everything else (CSS, JS, SVG, data, textures) must be inline. Generate textures procedurally (canvas) if needed.
    - The iframe size is controlled by the host (a side panel, sometimes fullscreen); it can be narrow (~360px) or wide. The page must fill the viewport exactly (`html, body { margin:0; height:100%; overflow:hidden }` or a scrollable layout that never overflows horizontally) and react to `resize` (update canvas size, camera aspect and renderer size).
    - Colour scheme: support both light and dark via `prefers-color-scheme`; use neutral backgrounds and one or two accent colours with good contrast.
---
Create a {{kind}} visualization that helps a learner understand one node of their map. The map is a dependency tree: `path` runs from the map's title down to this node, and everything on it before the node is what the learner already knows.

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
<kind>{{kind}}</kind>
<learner_hint>{{hint}}</learner_hint>

## Runtime environment
{{runtime}}

## Kind
- `interactive`: a 2D explorable explanation (HTML/CSS/SVG/Canvas). The learner manipulates inputs (sliders, toggles, draggable points, step buttons) and immediately sees the effect on the concept. Use Three.js only if the concept is inherently 3D.
- `animation`: a Three.js scene (WebGL) that animates the concept in 3D — e.g. a mechanism moving, a structure assembling, a field or process evolving over time. Include OrbitControls, play/pause and a speed or step control, and label the important parts (HTML overlays or sprites).

If `learner_hint` is not `none`, follow it as long as it fits the environment.

## Design requirements
- Pick the single most illuminating idea of "{{title}}" and make it tangible; do not try to cover everything.
- Start in a meaningful state that already shows something interesting; animate or update smoothly (`requestAnimationFrame`).
- Controls: compact, labelled, keyboard and touch friendly; place them in a small overlay or a bar that does not cover the key content on narrow widths.
- Show a short live readout or caption explaining what is happening right now (values, current step). Keep on-screen text brief, in the language of the topic.
- Correctness matters more than flashiness: formulas, proportions and directions must be physically/mathematically right.
- Robust code: no external assets, no console errors, guard against division by zero, clean up on resize, cap devicePixelRatio at 2.
- Keep the document reasonably small (typically under ~600 lines).

## Output
- `title`: a short tab label (2–8 words) describing what the visualization shows.
- `html`: one complete standalone HTML document starting with `<!doctype html>`, containing `<html>`, `<head>` (with `<meta charset="utf-8">` and a viewport meta) and `<body>`.
