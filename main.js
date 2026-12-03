#!/usr/bin/env node
// gh-activity — print a short report of a GitHub user's public activity.
// Uses only public GitHub REST endpoints. No token, no dependencies.

import { writeFile } from "node:fs/promises";

const API = "https://api.github.com";
// Optional token (GH_TOKEN or GITHUB_TOKEN) raises the rate limit
// from 60 to 5000 requests/hour. Without one, everything still works.
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || null;
const HEADERS = { "User-Agent": "gh-activity", Accept: "application/vnd.github+json" };
if (TOKEN) HEADERS.Authorization = `Bearer ${TOKEN}`;
const DEFAULT_TOP_REPOS = 10;
const DEFAULT_RECENT_EVENTS = 10;

function printUsage() {
  console.log(`Usage: gh-activity <username> [--output <file>] [--json] [--top <n>] [--events <n>]

  <username>       GitHub username to report on
  --output <file>  also write the report to <file>
  -o <file>        short form of --output
  --json           output JSON instead of text/Markdown
  --top <n>        show the top n repos by stars (1-100, default 10)
  --events <n>     show the n most recent public events (1-30, default 10)
  --help, -h       show this help

Examples:
  gh-activity torvalds
  gh-activity gavin-cc --output report.md
  gh-activity gavin-cc --json --output report.json
  gh-activity gavin-cc --top 5 --events 5`);
}

function parseCount(flag, value, min, max) {
  if (value == null) {
    console.error(`Error: ${flag} needs a number.`);
    process.exit(1);
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    console.error(`Error: ${flag} must be a whole number from ${min} to ${max}.`);
    process.exit(1);
  }
  return n;
}

function parseArgs(argv) {
  const args = { username: null, output: null, json: false, top: DEFAULT_TOP_REPOS, events: DEFAULT_RECENT_EVENTS };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      printUsage();
      process.exit(0);
    } else if (a === "--json") {
      args.json = true;
    } else if (a === "--output" || a === "-o") {
      const next = argv[++i];
      if (!next) {
        console.error("Error: --output needs a file name.");
        process.exit(1);
      }
      args.output = next;
    } else if (a === "--top") {
      args.top = parseCount("--top", argv[++i], 1, 100);
    } else if (a === "--events") {
      args.events = parseCount("--events", argv[++i], 1, 30);
    } else if (a.startsWith("-")) {
      console.error(`Error: unknown option "${a}".`);
      printUsage();
      process.exit(1);
    } else if (!args.username) {
      args.username = a;
    } else {
      console.error(`Error: unexpected extra argument "${a}".`);
      printUsage();
      process.exit(1);
    }
  }
  if (!args.username) {
    console.error("Error: please give a GitHub username.");
    printUsage();
    process.exit(1);
  }
  return args;
}

async function fetchJson(url) {
  let res;
  try {
    res = await fetch(url, { headers: HEADERS });
  } catch (err) {
    throw new Error(`Could not reach GitHub (${err.message}). Check your internet connection and try again.`);
  }
  const remaining = res.headers.get("x-ratelimit-remaining");
  const limit = res.headers.get("x-ratelimit-limit");
  if (res.status === 401) {
    throw new Error("GitHub rejected the token (HTTP 401). Check GH_TOKEN / GITHUB_TOKEN and try again.");
  }
  if (res.status === 404) {
    throw new Error("No GitHub user with that name. Check the spelling and try again.");
  }
  if (res.status === 403 && remaining === "0") {
    const perHour = limit ?? (TOKEN ? "5000" : "60");
    throw new Error(`GitHub API rate limit reached (${perHour} requests per hour${TOKEN ? " with a token" : " without a token"}). Wait a while and try again.`);
  }
  if (!res.ok) {
    throw new Error(`GitHub returned an unexpected error (HTTP ${res.status}). Try again later.`);
  }
  return { data: await res.json(), remaining, limit };
}

function fmtDate(iso) {
  return iso ? new Date(iso).toISOString().slice(0, 10) : "—";
}

function eventLine(ev) {
  const type = String(ev.type ?? "").replace(/Event$/, "");
  return `${fmtDate(ev.created_at)}  ${type}  ${ev.repo?.name ?? "?"}`;
}

function buildReport(user, repos, events, remaining, limit, topN = DEFAULT_TOP_REPOS, eventsN = DEFAULT_RECENT_EVENTS) {
  const top = [...repos]
    .sort((a, b) => b.stargazers_count - a.stargazers_count)
    .slice(0, topN);
  return {
    user,
    top,
    repoCount: repos.length,
    totalStars: repos.reduce((n, r) => n + r.stargazers_count, 0),
    recent: events.slice(0, eventsN),
    remaining,
    limit,
  };
}

function renderText(r) {
  const u = r.user;
  const lines = [
    `GitHub activity report: ${u.login}`,
    "=".repeat(50),
    `Name:          ${u.name ?? "—"}`,
    `Bio:           ${u.bio ?? "—"}`,
    `Location:      ${u.location ?? "—"}`,
    `Profile:       ${u.html_url}`,
    `Joined:        ${fmtDate(u.created_at)}`,
    `Followers:     ${u.followers}   Following: ${u.following}`,
    `Public repos:  ${r.repoCount}   Total stars: ${r.totalStars}`,
    "",
    `Top ${r.top.length} repos by stars:`,
  ];
  if (!r.top.length) lines.push("  (no public repos)");
  for (const repo of r.top) {
    lines.push(`  ${repo.name}  ★ ${repo.stargazers_count}  ⑂ ${repo.forks_count}  [${repo.language ?? "—"}]`);
    if (repo.description) lines.push(`    ${repo.description}`);
    lines.push(`    ${repo.html_url}  (updated ${fmtDate(repo.updated_at)})`);
  }
  lines.push("", `Recent public events (${r.recent.length}):`);
  if (!r.recent.length) lines.push("  (no recent public events)");
  for (const ev of r.recent) lines.push(`  ${eventLine(ev)}`);
  if (r.remaining != null) {
    const perHour = r.limit ?? (TOKEN ? "5000" : "60");
    lines.push("", `GitHub API requests left this hour: ${r.remaining}/${perHour}${TOKEN ? " (token used)" : " (no token used)"}`);
  }
  return lines.join("\n");
}

function renderMarkdown(r) {
  const u = r.user;
  const lines = [
    `# GitHub activity report: ${u.login}`,
    "",
    `- **Name:** ${u.name ?? "—"}`,
    `- **Bio:** ${u.bio ?? "—"}`,
    `- **Location:** ${u.location ?? "—"}`,
    `- **Profile:** ${u.html_url}`,
    `- **Joined:** ${fmtDate(u.created_at)}`,
    `- **Followers:** ${u.followers} · **Following:** ${u.following}`,
    `- **Public repos:** ${r.repoCount} · **Total stars:** ${r.totalStars}`,
    "",
    `## Top ${r.top.length} repos by stars`,
    "",
  ];
  if (!r.top.length) lines.push("No public repos.");
  for (const repo of r.top) {
    lines.push(`- [${repo.name}](${repo.html_url}) — ★ ${repo.stargazers_count} · ⑂ ${repo.forks_count} · ${repo.language ?? "—"} · updated ${fmtDate(repo.updated_at)}`);
    if (repo.description) lines.push(`  - ${repo.description}`);
  }
  lines.push("", `## Recent public events (${r.recent.length})`, "");
  if (!r.recent.length) lines.push("No recent public events.");
  for (const ev of r.recent) lines.push(`- ${eventLine(ev)}`);
  if (r.remaining != null) {
    const perHour = r.limit ?? (TOKEN ? "5000" : "60");
    lines.push("", `_GitHub API requests left this hour: ${r.remaining}/${perHour}${TOKEN ? " (token used)" : " (no token used)"}._`);
  }
  return lines.join("\n");
}

function renderJson(r) {
  const u = r.user;
  return JSON.stringify(
    {
      login: u.login,
      name: u.name ?? null,
      bio: u.bio ?? null,
      location: u.location ?? null,
      profile: u.html_url,
      joined: fmtDate(u.created_at),
      followers: u.followers,
      following: u.following,
      publicRepos: r.repoCount,
      totalStars: r.totalStars,
      topRepos: r.top.map((repo) => ({
        name: repo.name,
        stars: repo.stargazers_count,
        forks: repo.forks_count,
        language: repo.language ?? null,
        description: repo.description ?? null,
        url: repo.html_url,
        updated: fmtDate(repo.updated_at),
      })),
      recentEvents: r.recent.map((ev) => ({
        date: fmtDate(ev.created_at),
        type: String(ev.type ?? "").replace(/Event$/, ""),
        repo: ev.repo?.name ?? null,
      })),
      apiRequestsLeft: r.remaining != null ? Number(r.remaining) : null,
      apiRequestsPerHour: r.limit != null ? Number(r.limit) : (TOKEN ? 5000 : 60),
      tokenUsed: Boolean(TOKEN),
    },
    null,
    2
  );
}

async function main() {
  const { username, output, json, top, events } = parseArgs(process.argv.slice(2));
  const name = encodeURIComponent(username);
  try {
    const { data: user, remaining, limit } = await fetchJson(`${API}/users/${name}`);
    const [{ data: repos }, { data: events }] = await Promise.all([
      fetchJson(`${API}/users/${name}/repos?per_page=100&sort=updated`),
      fetchJson(`${API}/users/${name}/events/public?per_page=30`),
    ]);
    const report = buildReport(user, repos, events, remaining, limit, top, events);
    if (json) {
      console.log(renderJson(report));
      if (output) {
        await writeFile(output, renderJson(report) + "\n", "utf8");
        console.log(`\nSaved JSON report to ${output}`);
      }
    } else {
      console.log(renderText(report));
      if (output) {
        await writeFile(output, renderMarkdown(report) + "\n", "utf8");
        console.log(`\nSaved Markdown report to ${output}`);
      }
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
