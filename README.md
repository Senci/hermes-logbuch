# Logbuch for Hermes

![Logbuch: a laurelled bust beside an open book that ranks sessions](docs/assets/cover.jpg)

[![Release](https://img.shields.io/github/v/release/Senci/hermes-logbuch?labelColor=1e1033&color=8b5cf6&style=flat-square)](https://github.com/Senci/hermes-logbuch/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/Senci/hermes-logbuch/check.yml?branch=main&label=CI&labelColor=1e1033&style=flat-square)](https://github.com/Senci/hermes-logbuch/actions/workflows/check.yml)
[![Hermes 1.0.8 or newer](https://img.shields.io/badge/Hermes-%3E=_1.0.8-8b5cf6?labelColor=1e1033&style=flat-square)](https://github.com/NousResearch/hermes-agent)
[![Hermes Marketplace](https://img.shields.io/badge/Marketplace-listed-8b5cf6?labelColor=1e1033&style=flat-square)](https://hermes-agent.nousresearch.com/marketplace/logbuch)
[![MIT license](https://img.shields.io/badge/license-MIT-8b5cf6?labelColor=1e1033&style=flat-square)](LICENSE)
[![Stars](https://img.shields.io/github/stars/Senci/hermes-logbuch?labelColor=1e1033&color=8b5cf6&style=flat-square)](#star-history)

**Your Hermes sessions, ranked by what they were worth, inside Hermes Desktop.**

> *Logbuch* is German for a ship's log. Captain's log, supplemental: which of these sessions mattered?

[Install](#install) | [Use](#use) | [Settings](#settings) | [How it works](#how-it-works) | [Safety](#safety-and-privacy) | [Troubleshooting](#limits-and-troubleshooting) | [Docs](#documentation) | [Development](#development)

## What it does

- **Ranks sessions.** Grouped by topic, sorted by business value and then by what they shipped: commit and merge
  request (MR) calls.
- **Finds loose ends.** Each session has one state, such as waiting for your go, not merged, or shipped.
- **Labels in three layers.** Your rules come first, a model fills the gaps when you ask it to, and your own edits
  always win.
- **Writes the weekly digest.** One ISO week as a Markdown file.
- **Marks the sidebar.** `P1` and `P2` badges in the Sessions list.

It covers the interactive sessions (desktop and CLI) of the profile the backend runs in.

## Install

Needs Hermes 1.0.8 or newer. The pane and the page need Hermes Desktop.

```sh
hermes plugins install logbuch --enable
```

The desktop half of a plugin starts switched off. In Hermes Desktop open **Capabilities > Plugins** and switch on
**Logbuch**. If Hermes was already running, restart the backend or the app once so the plugin's routes load.

Later: `hermes plugins update logbuch` updates it, `hermes plugins remove logbuch` removes it.

## Use

Open the **Logbuch** tab beside Files with `Ctrl+Alt+L` (`Cmd+Option+L` on macOS), or the full page from the sidebar.

| To | Do this |
|---|---|
| open a session | click its row |
| label new sessions | press **Label**. It sends the newest unlabelled ones to the model you set |
| correct a label | use the `...` menu of the row. Automatic labelling never overwrites your edit |
| close a loose end | mark it done in the same menu |
| write the digest | pick a week, then press **Digest** |

By default the list shows P1 and P2. The chips filter by value, loose end and state:

| State | Meaning |
|---|---|
| `critical` | a P1 session that ended on a provider problem |
| `waiting_go` | the last reply waits for your decision |
| `interrupted` | the same provider problem on a session that is not P1 |
| `not_merged` | the work is done but not merged |
| `todo` | something is still open |
| `shipped` | commit or MR calls, and nothing open |
| `none` | nothing open and nothing shipped |

The tab has no close button. Hide or show it from the tab menu or the command palette.

## Settings

In Hermes Desktop under **Settings > Plugins > Logbuch**, or with `hermes plugins config logbuch`:

| Key | Default | Meaning |
|---|---|---|
| `data_file` | empty | path of your data file. Empty means `$HERMES_HOME/logbuch/data.json` if it exists, else a neutral built-in set |
| `classify_model` | `claude-haiku-5-5` | model behind the **Label** button |
| `provider` | `anthropic` | Hermes provider for that model |
| `profile` | empty | empty uses the backend's profile. Another value must name that same profile |
| `classify_limit` | `20` | sessions per press of **Label**, at most 50 |

Topics, rules and the value scale live in the data file. Start from
[examples/data.example.json](examples/data.example.json):

```json
{
  "topics": { "SHOP": "Storefront and checkout", "INFRA": "Infrastructure and deployments" },
  "rules": [
    { "name": "path:storefront", "field": "path", "pattern": "/src/storefront(/|$)", "topic": "SHOP", "value": 3 }
  ]
}
```

Edits apply without a restart. The [reference](docs/reference.md#data-file) explains every key.

## How it works

```mermaid
flowchart LR
  DB[("sessions database<br/>read-only")] --> R["1. Rules<br/>from your data file"]
  R --> M["2. Model<br/>only when you press Label"]
  M --> Y["3. Your edits<br/>always win"]
  Y --> L["Pane, page, badges"]
  Y --> D["Weekly digest"]
```

The list refreshes every 60 seconds, and every 3 seconds while labelling runs. States come only from the last assistant
message and the session's commit and MR calls, never from tool output.

## Safety and privacy

- The sessions database is only read. Labels are stored in `$HERMES_HOME/logbuch/labels.db`, digests in
  `$HERMES_HOME/logbuch/digests/`.
- Only labelling sends text to a model: the first prompt and the last reply of a session, redacted and cut to 400
  characters each. A text that shows signs of a key is withheld completely.
- The call uses your own Hermes login. Its temporary session is deleted as soon as the reply is read.
- The plugin never writes into a chat.

[What is sent, step by step](docs/reference.md#data-flow)

## Limits and troubleshooting

| What you see | Why | What to do |
|---|---|---|
| No **Logbuch** tab | the desktop half is off, or the tab is hidden | switch it on, or show it from the command palette |
| The pane names a backend it cannot reach | that backend is down or does not have the plugin | install and enable the plugin there |
| Your topics are missing | the data file cannot be read or is invalid, so the built-in set is used | look for the error in the backend log and fix the file |
| Sidebar badges only on the focused session | Hermes 1.0.8 tells the sidebar slot nothing but a session ID | nothing, this is a known limit |
| A banner about the sessions database | it lacks a column that Logbuch reads, so counts are less exact | labels still work. [Open an issue](https://github.com/Senci/hermes-logbuch/issues) with your Hermes version |

## Documentation

| Kind | Read this when you want to |
|---|---|
| [Reference](docs/reference.md) | look up the data file, rules, states, actions, data flow and REST routes |
| [Example data file](examples/data.example.json) | start your own topics and rules |
| [Releases](https://github.com/Senci/hermes-logbuch/releases) | see what changed |

## Development

Tests need Python 3.11+ and Node.js 22+. The rebuild also needs npm.

```sh
python3 -m unittest discover -s tests -v
node --test tests/*.test.mjs
sh scripts/rebuild.sh        # desktop/src -> desktop/plugin.js
```

Commit the source and the rebuilt bundle together: CI fails if they differ. The build uses pinned versions of esbuild
and [hermes-plugin-ui-kit](https://www.npmjs.com/package/hermes-plugin-ui-kit).

## The family

Seven projects for [Hermes Agent](https://github.com/NousResearch/hermes-agent), one purple aesthetic.

| Project | What it does |
|---|---|
| [Kanban Graph](https://github.com/Senci/hermes-kanban-graph) | Live dependency graph of your kanban boards |
| **Logbuch** (you are here) | Your sessions, ranked by value, with a weekly digest |
| [Mergeable](https://github.com/Senci/hermes-mergeable) | GitLab merge requests and Renovate audits |
| [Lavish Status](https://github.com/Senci/hermes-lavish-status) | Status bar badge for reviews that wait on you |
| [Epeios](https://github.com/Senci/hermes-epeios) | Turns ideas into tested Svelte apps |
| [Pyrakmon](https://github.com/Senci/pyrakmon) | SVG drawing and laser preparation |
| [Hygieia](https://github.com/Senci/hygieia) | Audits and trims a Hermes setup |

## Star history

One chart for the whole family. A star moves the line.

<a href="https://star-history.com/#Senci/hermes-kanban-graph&Senci/hermes-logbuch&Senci/hermes-mergeable&Senci/hermes-lavish-status&Senci/hermes-epeios&Senci/pyrakmon&Senci/hygieia&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Senci/hermes-kanban-graph,Senci/hermes-logbuch,Senci/hermes-mergeable,Senci/hermes-lavish-status,Senci/hermes-epeios,Senci/pyrakmon,Senci/hygieia&type=Date&theme=dark">
    <img alt="Star history of the seven projects" src="https://api.star-history.com/svg?repos=Senci/hermes-kanban-graph,Senci/hermes-logbuch,Senci/hermes-mergeable,Senci/hermes-lavish-status,Senci/hermes-epeios,Senci/pyrakmon,Senci/hygieia&type=Date">
  </picture>
</a>

## License

[MIT](LICENSE). The icons are Material Line Icons by Vjacheslav Trushkin, also [MIT](desktop/src/icons/LICENSE).
