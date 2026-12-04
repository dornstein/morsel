# Recipe: chart the data in the conversation

## When to use it

The user asks to chart, graph or plot numbers that are already in the conversation: a tool's output, a table, test or benchmark results, or figures you've been discussing.

Use another approach for diagrams, outlines and flows, and for data the Morsel must fetch live: those need their own page, though Chart.js still suits a fetched series.

## What good looks like

The template in `chart.html` already does this; keep it rather than restyling:

- One clear chart in the editor's colours and font, about 240px tall.
- A title, and a short note saying where the data came from.
- A legend only when there's more than one series or slice.
- Axis titles with units, and exact values with units in the tooltips.
- A Show data button with a table of every value, for checking numbers and for screen readers.
- It redraws in the new colours when the editor theme changes.

Choose the kind from the data:

| Data | `kind` |
|---|---|
| Comparing categories | `bar`; add `"horizontal": true` for long labels or more than about 8 categories. Past about 15 bars the chart scrolls inside the Morsel, so every label stays readable |
| A trend over ordered steps or time | `line`; `area` to stress volume |
| Parts of one whole, up to about 6 | `pie` or `doughnut` |
| Two measurements per item | `scatter` |

Use `"stacked": true` with `bar` or `area` only when the series add up to a meaningful total.

## Data

Replace only the JSON in the `<script type="application/json" id="chart-data">` element:

```json
{
	"kind": "bar",
	"title": "Slowest test files",
	"note": "From the test run in this chat",
	"labels": ["history.test.mjs", "server.test.mjs"],
	"series": [{ "name": "Time", "values": [1677.3, 901.9] }],
	"x": { "label": "File" },
	"y": { "label": "Time", "unit": "ms" }
}
```

- `labels` are the categories or ordered steps; each series has one value per label, in the same order. Use `null` for a missing value.
- A `scatter` series has `points: [[x, y], ...]` instead of `values`, and no `labels`. `x.unit` and `y.unit` apply to each axis.
- `y` describes the values even for horizontal bars.
- Copy values exactly from the conversation. Don't invent, estimate, round or fill in values; if the data is incomplete, chart what's there and say what's missing in `note`.
- Sort categories when order helps reading (largest first) unless the order means something, such as time or steps.

## Build it

1. Read `chart.html` from this folder.
2. Replace the example JSON with the data. Leave the rest of the template as it is.
3. Call `create_morsel` with a short title and the whole page, then call its show tool.

To change the chart later, call `update_morsel` with `edits` that replace parts of the JSON, such as `"kind": "bar"` or one series' values. Don't rewrite the page.

## Pitfalls

- More than about 8 series or 12 slices is hard to read: chart the largest and group the rest, or make separate charts.
- Values on very different scales don't belong on one axis; make separate charts.
- The template shows an error in the Morsel when the data doesn't match its kind, such as a series with the wrong number of values. Read it and fix the JSON.

## Check it

- The Morsel shows the chart, not an error, and Show data lists every value.
- The numbers match the conversation exactly.
