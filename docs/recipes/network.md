# Network graph recipe

[Home](../../README.md) › [Recipes](../recipes.md)

Shows how many things connect, such as dependencies, service calls, or links, as a graph you can explore.

## Try asking

- "Show how the d3 modules depend on each other, as a Morsel."
- "Graph which of this repo's modules import which, as a Morsel."
- "From these logs, show which services call which, as a Morsel."

## What you get

- Hubs stand out: nodes with more connections are bigger. Colours show groups, with a legend.
- Hover over or click a node to highlight its neighbours and list its connections below the graph.
- Drag nodes, scroll to zoom, and choose **Reset view** to fit the whole graph again.
- **Show list** opens a table of every node and its connections.
- In a large graph, only the 40 best-connected nodes are labelled until you highlight one.

## Tips

- Only connections from the conversation are drawn; none are guessed.
- A few hundred nodes work well. For a bigger graph, ask for one part, such as one package and its neighbours.
- To explain a small flow, up to about a dozen steps, a [concept diagram](concept.md) reads better.

Uses [d3](../libraries.md#d3).
