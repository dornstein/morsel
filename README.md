<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/morsel-inverse.svg">
  <img src="docs/assets/morsel.svg" width="64" height="64" alt="Morsel: a live mini-app inside a chat bubble">
</picture>

# Morsel

Small, live apps inside Copilot chat. Ask **"Show a countdown timer counting down from 100,"** then use it, change it, or clone it into another conversation.

## Install

Install the Morsel plugin [from GitHub](docs/users.md#install-from-github), then start a chat with the **Copilot** harness in VS Code or the GitHub Copilot app.

## Documentation

- **[Users](docs/users.md)** — install, create, reuse, and manage permissions.
- **[Examples](docs/examples.md)** — prompts to try, with what they make.
- **[Recipes](docs/recipes.md)** — charts, diagrams, network graphs, and size breakdowns that come out right the first time.
- **[Integrated libraries](docs/libraries.md)** — Chart.js, d3, and AntV Infographic, built into Morsel.
- **[How it works](docs/how-it-works.md)** — architecture, lifecycle, storage, and boundaries.
- **[Contributors](CONTRIBUTING.md)** — develop, test, and use the brand assets.

Only run Morsels from prompts and content you trust. Read the [limits and known risks](docs/users.md#limits-and-privacy).

## What Morsels are good for

A Morsel turns what your agent knows into something you can see and use, right where you're working. A Morsel:

- **Is live.** It's a real app in the chat: it refreshes, updates and responds to clicks.
- **Changes when you ask.** "Add a filter for failed runs" updates it in place.
- **Goes where you need it.** Keep it in the conversation or pin it to a side view while you work.
- **Can be reused.** Keep the ones you like, and clone them into other chats from the Morsel canvas.
- **Fetches live data with your permission.** It asks before sending a request you haven't approved, and you choose how widely to remember the answer.
- **Draws charts and diagrams.** [Recipes](docs/recipes.md) make polished charts, concept diagrams, network graphs, and size breakdowns with [libraries built into Morsel](docs/libraries.md). The agent can also bundle other browser packages from npm.

### Try it

**Watch CI without leaving the chat.** "Show the latest GitHub Actions runs for microsoft/vscode with their status, and refresh every 2 minutes." Swap in your own repository. Morsels' web requests carry no sign-in, so this works for public repositories.

![A VS Code chat prompt above the live CI panel it created: Code OSS is in progress, Component Fixtures succeeded, and the next refresh is counting down.](docs/assets/live-ci-chat.png)

See [more examples](docs/examples.md).
