# Recipe: network graph

## When to use it

The user asks to see how many things connect: dependencies between modules or packages, calls between services, links between pages, people and who works with whom, or any list of "A uses B" facts from the conversation. It suits graphs too tangled to read as a list, where the user wants to explore: find the hubs, follow one node's connections.

For a small flow to explain, up to about 12 nodes, use the concept recipe's `relation-*` templates instead: they read better as a picture. For a hierarchy, use the concept recipe or the breakdown recipe.

## What good looks like

The template in `network.html` already does this with `d3@7`; keep it rather than restyling:

- The graph laid out before it's drawn, fitted to the Morsel, in the editor's colours and font.
- Nodes sized by how many connections they have, and coloured by group with a legend.
- Hovering or clicking a node highlights its neighbours and lists its connections under the graph. Drag moves a node; scroll zooms; Reset view refits.
- Past 40 nodes, only the 40 best-connected keep their labels until highlighted. Edge labels show when there are 30 edges or fewer.
- A Show list button with a table of every node's connections, for checking and for screen readers.

## Data

Replace only the JSON in the `<script type="application/json" id="graph-data">` element:

```json
{
	"title": "Service calls",
	"note": "From the traces in this chat",
	"directed": true,
	"nodes": [
		{ "id": "web", "label": "web-frontend", "group": "Frontend" },
		{ "id": "orders", "label": "orders-api", "group": "API", "detail": "3 replicas" }
	],
	"edges": [
		{ "from": "web", "to": "orders", "label": "REST" }
	]
}
```

- Each node needs a unique `id`. `label` is what's shown (the `id` if left out). `group` colours it and names it in the legend; `detail` is shown when it's highlighted.
- Each edge's `from` and `to` are node ids. `label` is optional and short.
- `directed: false` drops the arrows, for connections without a direction.
- Copy the nodes and connections exactly from the conversation. Don't add ones you expect but weren't shown; say what's missing in `note`.
- Up to about 8 groups. More share colours; merge small groups into "Other".

## Build it

1. Read `network.html` from this folder.
2. Replace the example JSON with the data. Leave the rest of the template as it is.
3. Call `create_morsel` with a short title and the whole page, then call its show tool.

To change the graph later, call `update_morsel` with `edits` that replace parts of the JSON, such as adding a node and its edges. Don't rewrite the page.

## Pitfalls

- Past a few hundred nodes the graph is a hairball and slow to lay out. Show one part, such as one package and its direct neighbours, or group nodes, and say so in `note`.
- An edge from a node to itself is listed but not drawn.
- The template shows an error in the Morsel when an edge names a node that doesn't exist or ids repeat. Read it and fix the JSON.

## Check it

- The Morsel shows the graph, not an error, and Show list has every node.
- The nodes and connections match the conversation exactly.
