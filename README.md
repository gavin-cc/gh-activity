# gh-activity

A tiny command-line tool that prints a short report of a GitHub user's **public** activity. No token, no account, no dependencies — it only calls GitHub's public REST API.

## What the report shows

- Profile: name, bio, location, join date, followers / following
- Public repos: count and total stars
- Top 10 repos by stars, with stars, forks, language, description and last-updated date
- The 10 most recent public events (pushes, PRs, issues, stars, …)

## Install

Requires Node.js 18 or newer (uses the built-in `fetch`).

```sh
npm install -g gh-activity
```

Or run it without installing, straight from the project folder:

```sh
node main.js <username>
```

## Usage

```sh
gh-activity torvalds
gh-activity gavin-cc --output report.md
gh-activity gavin-cc --json --output report.json
gh-activity gavin-cc --top 5 --events 5
```

Options:

- `<username>` — GitHub username to report on (required)
- `--output <file>` / `-o <file>` — also write the report to `<file>` (Markdown, or JSON when `--json` is given)
- `--json` — output JSON instead of text/Markdown, for scripts and other tools
- `--top <n>` — show the top n repos by stars (1–100, default 10)
- `--events <n>` — show the n most recent public events (1–30, default 10)
- `--help` / `-h` — show usage

Example output:

```
GitHub activity report: torvalds
==================================================
Name:          Linus Torvalds
Bio:           —
Location:      Portland, OR
Profile:       https://github.com/torvalds
Joined:        2011-09-03
Followers:     269000   Following: 0
Public repos:  9   Total stars: 231000

Top 10 repos by stars:
  linux  ★ 201000  ⑂ 58000  [C]
    Linux kernel source tree
    https://github.com/torvalds/linux  (updated 2026-12-02)
...
```

## Errors

The tool explains problems in plain language and exits with code 1:

- `No GitHub user with that name.` — check the spelling
- `GitHub API rate limit reached (60 requests per hour without a token).` — wait a while, or set a token (below) to raise the limit to 5000/hour
- `GitHub rejected the token (HTTP 401).` — the token in `GH_TOKEN` / `GITHUB_TOKEN` is invalid
- `Could not reach GitHub (...)` — network / connection problem

## Optional token

Without a token, GitHub allows 60 API requests per hour. If you run the tool a lot, set a personal access token (no scopes needed, read-only) to raise that to 5000/hour:

```sh
export GH_TOKEN=ghp_your_token_here
gh-activity torvalds
```

(`GITHUB_TOKEN` works too. The token is only sent to api.github.com, and only in the `Authorization` header.)

## Privacy

It only reads data GitHub already makes public. It never asks for a token, never sends anything to GitHub besides the three read requests, and never stores your data.

## License

MIT — see [LICENSE](LICENSE).
