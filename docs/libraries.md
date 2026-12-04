# Integrated libraries

[Home](../README.md)

Morsel includes a few well-known browser libraries, so any Morsel can draw charts and diagrams without downloading anything.

| Library | Draws | Used by | Name in a Morsel |
| --- | --- | --- | --- |
| [Chart.js](#chartjs) | Charts | [Chart](recipes/chart.md) recipe | `chart.js@4` |
| [d3](#d3) | Custom visualizations, graphs, and treemaps | [Network graph](recipes/network.md) and [size breakdown](recipes/breakdown.md) recipes | `d3@7` |
| [AntV Infographic](#antv-infographic) | Diagrams like PowerPoint SmartArt | [Concept diagram](recipes/concept.md) recipe | `antv-infographic@0.2` |

## How they work

You don't need to do anything: ask for a chart or diagram, and Copilot picks the library. The [recipes](recipes.md) use them, and Copilot can use them in any Morsel.

A Morsel runs in a sandbox that can't load scripts from the web, so a library usually has to be bundled into the Morsel's page. Integrated libraries ship inside the Morsel plugin instead. The page names the library it needs, and when the Morsel starts, Morsel puts the library's code into the page. So:

- **Nothing loads from the web.** No CDN or library site sees your Morsels, and they work offline.
- **They're tested in Morsels.** Each library was tested in the chat's sandbox, and so was each recipe that uses it.
- **Morsels stay small.** A Morsel stores the library's name, not its code.
- **Saved Morsels keep working.** Each name includes the library's major version, such as `chart.js@4`. Morsel updates can bring fixes within that version; a new major version gets a new name.

To see which libraries a Morsel uses, open its **Trace**. Each one is listed as **Library loaded**, with its exact version and size.

Copilot can also bundle other npm packages that run in a browser. Those make the Morsel's page larger, and they must not load anything from the web, such as fonts, images, or more scripts.

## Chart.js

[Chart.js](https://www.chartjs.org) 4 draws bar, line, area, pie, doughnut, scatter, bubble, and radar charts, with tooltips and legends. The [chart recipe](recipes/chart.md) uses it, and redraws in the new colours when you switch the editor theme.

License: MIT.

## d3

[d3](https://d3js.org) 7 is the toolkit for custom data visualizations: scales, axes, shapes, force-directed graphs, treemaps, and much more, drawn as SVG. The [network graph](recipes/network.md) and [size breakdown](recipes/breakdown.md) recipes use it, and Copilot uses it for visualizations no recipe covers.

A Morsel that gets data from the web still asks for your [approval](users.md#approve-web-requests): it fetches through Morsel rather than d3's own loaders, such as `d3.json`, which don't work in a Morsel.

License: ISC.

## AntV Infographic

[AntV Infographic](https://github.com/antvis/Infographic) 0.2 draws diagrams like PowerPoint SmartArt from a short text description, with hundreds of templates for steps, timelines, comparisons, hierarchies, and flows. The [concept diagram recipe](recipes/concept.md) uses it.

Morsel builds its own copy that never contacts the internet:

- **Fonts:** AntV downloads its fonts from AntV's servers. Morsel's copy uses your editor's font.
- **Icons:** AntV looks up icons with an online search that sends your diagram's labels. Morsel's copy includes 175 [Fluent](https://github.com/microsoft/fluentui-system-icons) icons, Microsoft's icon set, and picks one by matching words such as "rocket" or "shield check."

Morsel's build fails if its copy contains the address of either service.

License: MIT. Fluent icons: MIT.
