# Recipes

[Home](../README.md)

Recipes are tested designs for the kinds of Morsel people ask for most. When your request fits one, Copilot follows it instead of writing a page from scratch, so the result is right the first time:

- It fits the chat and follows your editor's theme, light or dark, even when you switch.
- It shows your data exactly, with a table to check every value.
- When the data doesn't fit, the Morsel says what's wrong instead of drawing something misleading.
- It changes in place when you ask, such as "make it a line chart."

## Use a recipe

Ask for what you want, and say "Morsel": "Chart these timings as a Morsel." Copilot picks the recipe. Without "Morsel", VS Code may answer with its own built-in chart instead, which is fine for a quick look.

Recipes draw data that's in the conversation: a tool's output, a file, test results, or something Copilot looked up. Copilot can get the data in the same request, as in the prompts below.

| Recipe | Makes | Good for | Try asking |
| --- | --- | --- | --- |
| [Chart](recipes/chart.md) | Bar, line, area, pie, and scatter charts | Comparing numbers and showing trends | "Chart the weekly npm downloads of vue, svelte, and solid-js over the last 6 months as a Morsel." |
| [Concept diagram](recipes/concept.md) | Diagrams like PowerPoint SmartArt, with icons | Steps, timelines, comparisons, hierarchies, and flows | "Explain how a TLS handshake works, as a Morsel diagram." |
| [Network graph](recipes/network.md) | A graph you can explore | Dependencies, service calls, and other connections | "Show how the d3 modules depend on each other, as a Morsel." |
| [Size breakdown](recipes/breakdown.md) | Blocks sized by their share, which open to show their parts | Disk space, bundle size, cost, and time | "What takes up the space in my VS Code installation? Show it as a Morsel." |

## Beyond recipes

For anything else, Copilot writes the Morsel's page itself, and it can still use the [integrated libraries](libraries.md). See [Examples](examples.md).
