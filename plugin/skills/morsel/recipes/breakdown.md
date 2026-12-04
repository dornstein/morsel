# Recipe: size breakdown

## When to use it

The user asks what takes up the space, time or money in something with parts inside parts: disk usage by folder, bundle size by package, a budget by team and line item, test time by suite and file, cloud cost by service and resource. It shows each level as blocks sized by their share; clicking a block opens it.

Use the chart recipe when there's only one level, or for comparing a few numbers precisely. Use the concept recipe for a hierarchy without sizes.

## What good looks like

The template in `breakdown.html` already does this with `d3@7`; keep it rather than restyling:

- One level at a time as a treemap, largest first, in colours mixed with the editor's background so the text reads in any theme.
- Each block named, with its size and share of the level. Names that don't fit are cut short; blocks too small for text still have a tooltip.
- Clicking a block with parts inside opens it; the path above the map goes back up, with the level's total and its share of the whole.
- A Show data button with a table of the level shown, for checking and for screen readers.

## Data

Replace only the JSON in the `<script type="application/json" id="breakdown-data">` element:

```json
{
	"title": "Disk use in src",
	"note": "From du in this chat",
	"unit": "MB",
	"root": {
		"name": "src",
		"children": [
			{ "name": "assets", "children": [
				{ "name": "video", "value": 412 },
				{ "name": "images", "value": 88.5 }
			] },
			{ "name": "lib", "value": 12.1 }
		]
	}
}
```

- Give a `value` only to items without `children`. An item with children is the sum of its parts; the template adds them up.
- Values are plain numbers of zero or more, all in `unit`. Convert to one unit first, choosing one that keeps the numbers readable, such as KB, MB, hours or $K.
- Copy the values exactly from the conversation. Don't invent, estimate or fill in values. If the parts the conversation shows don't add up to a known total, add an item such as "Other" for the rest only when the total itself was shown, and say so in `note`.
- Keep the conversation's names for things.

## Build it

1. Read `breakdown.html` from this folder.
2. Replace the example JSON with the data. Leave the rest of the template as it is.
3. Call `create_morsel` with a short title and the whole page, then call its show tool.

To change the breakdown later, call `update_morsel` with `edits` that replace parts of the JSON. Don't rewrite the page.

## Pitfalls

- More than about 30 items at one level makes tiny blocks: group the smallest into "Other" with its parts inside.
- A level where one item is nearly everything makes the rest unreadable. That's fine when it's the point; otherwise start the root one level down.
- The template shows an error in the Morsel when an item has both a value and children, or a value isn't a number of zero or more. Read it and fix the JSON.

## Check it

- The Morsel shows the map, not an error, and Show data lists the top level.
- The numbers match the conversation exactly.
