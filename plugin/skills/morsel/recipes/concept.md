# Recipe: concept diagram

## When to use it

The user asks to visualize, diagram or make easier to scan something already in the conversation: an explanation, a list of points, steps or a process, a timeline, a comparison, a SWOT or quadrant analysis, a hierarchy, or how parts relate. It's the PowerPoint SmartArt kind of picture: few words, clear structure, icons.

Use the chart recipe for numbers, the network graph recipe for many connected things to explore, and the size breakdown recipe for sizes of parts inside parts. For a picture that needs real interaction or a layout no template offers, write your own page with `d3@7`.

## How it works

The Morsel draws the diagram with AntV Infographic (`antv-infographic@0.2`) from its short text syntax. You choose a template and write the syntax; the template in `concept.html` draws it in the editor's colours and font with Fluent icons, fits it to the Morsel, and shows syntax errors in the Morsel.

## Content rules

- Condense, don't add. Keep every point the original makes, in its order, and add no claims, numbers or examples of your own.
- Labels are short: up to about 4 words. Put the rest in `desc`, up to about 12 words.
- About 3 to 8 items at each level. Split a longer list into groups or into two diagrams.
- Keep the conversation's language and its names for things.

## Choose a template

These read well at the width of a chat. Templates marked *wide* scroll sideways in the Morsel; prefer another when one fits.

| Content | Templates |
|---|---|
| Steps or a process, in order | `sequence-ascending-steps`, `sequence-snake-steps-compact-card`, `sequence-stairs-front-compact-card`, `list-row-horizontal-icon-arrow` (up to 5) |
| A timeline or roadmap | `sequence-timeline-simple`, `sequence-timeline-rounded-rect-node`, `sequence-roadmap-vertical-plain-text` |
| A funnel or a pyramid of levels | `sequence-funnel-simple`, `sequence-pyramid-simple` |
| A cycle | `sequence-circular-simple` |
| Parallel points or features | `list-grid-badge-card`, `list-column-vertical-icon-arrow`, `list-column-done-list` (a checklist) |
| Two things compared | `compare-binary-horizontal-badge-card-arrow`, `compare-binary-horizontal-underline-text-vs`, `compare-hierarchy-left-right-circle-node-pill-badge` |
| A 2×2 quadrant | `compare-quadrant-quarter-simple-card`, `compare-quadrant-quarter-circular` |
| A SWOT | `compare-swot` (wide) |
| A hierarchy or outline | `hierarchy-structure`, `hierarchy-tree-tech-style-badge-card` (wide), `hierarchy-mindmap-level-gradient-compact-card` (wide) |
| How parts connect, a flow with branches | `relation-dagre-flow-tb-badge-card`, `relation-dagre-flow-tb-simple-circle-node` |
| Exchanges between people or systems | `sequence-interaction-default-compact-card` |

AntV has about 276 templates; the template shows an error naming any unknown one.

## Syntax

The first line is `infographic` and the template name. Then a `data` block, indented two spaces per level. Each key and value is `key value` on one line; each list item starts with `- `. Use exactly one main data field, the one the template family takes:

| Template family | Main field |
|---|---|
| `list-*` | `lists` |
| `sequence-*` | `sequences` |
| `sequence-interaction-*` | `sequences` (one per party, with `children` steps) and `relations` |
| `compare-*` | `compares` |
| `hierarchy-structure` | `items` |
| other `hierarchy-*` | `root`, nested with `children` |
| `relation-*` | `nodes` and `relations` |

Each item has a `label` and may have `desc`, `icon`, `value` (a plain number) and `children`. `title` and `desc` at the top of `data` describe the whole diagram.

```
infographic sequence-ascending-steps
data
  title Release process
  desc From plan to marketplace
  sequences
    - label Plan
      desc Agree scope and owners
      icon clipboard check
    - label Build
      desc Implement and review
      icon code
    - label Ship
      desc Release to users
      icon rocket
```

Structures that need more:

- `compare-binary-*` and `compare-hierarchy-left-right-*`: exactly two items in `compares`, one for each side, with the points in each side's `children`.
- `compare-swot` and `compare-quadrant-*`: four items in `compares`, each with optional `children`.
- `relation-*`: give each node an `id`, then one relation per line under `relations`, such as `api - reads -> db` or `api -> db`.
- `sequence-interaction-*`: each step under a party's `children` has an `id` and a `step` number; steps with the same number line up. Relations connect step ids.

```
infographic relation-dagre-flow-tb-badge-card
data
  title How a request is handled
  nodes
    - id client
      label Client
      icon laptop
    - id api
      label API
      icon plug connected
    - id db
      label Database
      icon database
  relations
    client - request -> api
    api - query -> db
```

## Icons

Give each main item an `icon`: one or two plain words for its idea, such as `rocket`, `shield check`, `database`, `people`, `lightbulb`, `warning`, `code`, `calendar`, `money`, `target`, `cloud`, `lock`, `chart`, `person`, `settings`, `search`, `chat`, `document`, `server`, `trophy`, `clock`. They're matched to Fluent icons; a word with no match gets a plain circle. Never use URLs or icon IDs from other sets.

Leave out `theme` and `palette`: the template uses the editor's theme.

## Build it

1. Read `concept.html` from this folder.
2. Replace the example syntax in the `<script type="text/plain" id="diagram-syntax">` element with yours. Leave the rest of the template as it is.
3. Call `create_morsel` with a short title and the whole page, then call its show tool.

To change the diagram later, call `update_morsel` with `edits` to the syntax, such as a new template name on the first line or a changed item.

## Check it

- The Morsel shows the diagram, not an error. If it shows an error, fix the syntax it names.
- Every point from the original is there, and nothing was added.
- Each main item has an icon that suits it.
