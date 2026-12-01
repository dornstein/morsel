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
- **Can use npm packages.** The agent can bundle browser libraries, such as chart and diagram libraries, into it.

### Try these

- **Watch CI without leaving the chat.** "Show the latest GitHub Actions runs for microsoft/vscode with their status, and refresh every 2 minutes." Swap in your own repository. Morsels' web requests carry no sign-in, so this works for public repositories.

  ![A VS Code chat prompt above the live CI panel it created: Code OSS is in progress, Component Fixtures succeeded, and the next refresh is counting down.](docs/assets/live-ci-chat.png)

- **Know whether it's you or GitHub.** "Show GitHub's current status and any active incidents, refreshing every 5 minutes." Pin it to a side view, and when Copilot or Actions misbehaves, check it at a glance.

  ![A VS Code chat prompt above the live GitHub status panel it created: overall status, one active Copilot incident being investigated, and a Refresh now button.](docs/assets/github-status-chat.png)

- **Explore what the agent just produced.** After a test run: "Chart the test timings from that run, slowest first, and let me filter by file." The agent already has the data; the Morsel makes it explorable.

  ![A VS Code chat prompt above the test-timings chart it created: 42 tests sorted slowest first with a bar for each, and a File filter.](docs/assets/test-timings-chat.png)

- **Build a tool for the problem at hand.** "Make a regex tester preloaded with the log lines from the failing test." A throwaway tool shaped to exactly what you're debugging.

  ![A VS Code chat prompt above the regex tester it created: the failing test's log lines with four matches highlighted, and the captured attempt numbers and error codes.](docs/assets/regex-tester-chat.png)
