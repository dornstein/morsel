# Size breakdown recipe

[Home](../../README.md) › [Recipes](../recipes.md)

Shows what takes up the space, time, or money in something with parts inside parts, as blocks sized by their share that you open level by level.

## Try asking

- "What takes up the space in my VS Code installation? Show it as a Morsel."
- "Break down this repo's node_modules by package, as a Morsel."
- After Copilot reads a cost report: "Show the cost by service and resource as a Morsel."

## What you get

- One level at a time, largest first, each block showing its size and share.
- Click a block to open it. The path above the blocks takes you back up and shows the level's total and its share of the whole.
- **Show data** opens a table of the level you're looking at.
- Colours that read in light and dark themes.

## Tips

- Sizes are copied exactly from the conversation, and each group is the sum of its parts.
- Ask for a unit, such as "in MB."
- If a level has many tiny parts, ask to group the smallest into "Other."
- To compare a few numbers on one level, a [chart](chart.md) is more precise.

Uses [d3](../libraries.md#d3).
