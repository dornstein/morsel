# Chart recipe

[Home](../../README.md) › [Recipes](../recipes.md)

Turns numbers into a clean chart in the chat: bar, line, area, pie, doughnut, or scatter.

## Try asking

- "Chart the weekly npm downloads of vue, svelte, and solid-js over the last 6 months as a Morsel."
- After a test run: "Chart the 20 slowest tests as a Morsel."
- After Copilot shows a table: "Make that a pie chart Morsel."

## What you get

- The kind of chart that suits the data: bars to compare, lines for trends, pies for parts of a whole, and scatter for two measurements.
- Axis titles with units, exact values when you hover, and a legend when there's more than one series.
- **Show data** opens a table of every value.
- A long list of bars scrolls inside the Morsel, so every label stays readable.

## Tips

- The values are copied exactly from the conversation. If some are missing, the chart's note says so; nothing is estimated.
- Ask for changes in the same chat, such as "make it a bar chart," "stack the series," or "only the top 10." The Morsel updates in place.
- Values on very different scales read better as separate charts. Ask for two.

Uses [Chart.js](../libraries.md#chartjs).
