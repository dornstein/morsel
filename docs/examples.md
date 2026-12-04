# Examples

[Home](../README.md)

Paste any of these prompts into a Copilot chat, then ask for changes. Swap in your own repository, package, or data.

For charts, diagrams, network graphs, and size breakdowns, see [Recipes](recipes.md).

## Watch CI without leaving the chat

"Show the latest GitHub Actions runs for microsoft/vscode with their status, and refresh every 2 minutes."

Swap in your own repository. Morsels' web requests carry no sign-in, so this works for public repositories.

![A VS Code chat prompt above the live CI panel it created: Code OSS is in progress, Component Fixtures succeeded, and the next refresh is counting down.](assets/live-ci-chat.png)

## Know whether it's you or GitHub

"Show GitHub's current status and any active incidents, refreshing every 5 minutes."

Pin it to a side view, and when Copilot or Actions misbehaves, check it at a glance.

![A VS Code chat prompt above the live GitHub status panel it created: overall status, one active Copilot incident being investigated, and a Refresh now button.](assets/github-status-chat.png)

## Explore what the agent just produced

After a test run: "Chart the test timings from that run, slowest first, and let me filter by file."

The agent already has the data; the Morsel makes it explorable.

![A VS Code chat prompt above the test-timings chart it created: 42 tests sorted slowest first with a bar for each, and a File filter.](assets/test-timings-chat.png)

## Build a tool for the problem at hand

"Make a regex tester preloaded with the log lines from the failing test."

A throwaway tool shaped to exactly what you're debugging.

![A VS Code chat prompt above the regex tester it created: the failing test's log lines with four matches highlighted, and the captured attempt numbers and error codes.](assets/regex-tester-chat.png)

## Size up a package before you add it

"Make a Morsel dashboard for the express npm package: a graph of its dependencies, a chart of its weekly downloads over the past year, and a diagram of how a request flows through its middleware."

One Morsel can combine all the [integrated libraries](libraries.md): d3 draws the dependency graph, Chart.js the downloads, and AntV Infographic the diagram. They're built into Morsel, so nothing loads from the web.