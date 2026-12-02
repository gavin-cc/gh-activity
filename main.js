#!/usr/bin/env node
// gh-activity — print a short report of a GitHub user's public activity.
// Uses only public GitHub REST endpoints. No token, no dependencies.

import { writeFile } from "node:fs/promises";

const API = "https://api.github.com";
const HEADERS = { "User-Agent": "gh-activity", Accept: "application/vnd.github+json" };
const TOP_REPOS = 10;
const RECENT_EVENTS = 10;

function printUsage() {
  console.log(`Usage: gh-activity <username> [--output <file>]

  <username>       GitHub username to report on
  --output <file>  also write the report as Markdown to <file>
  -o <file>        short form of --output
  --help, -h       show this help

Examples:
  gh-activity torvalds
  gh-activity gavin-cc --output report.md`);
}

function parseArgs(argv) {
  const args = { username: null, output: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      printUsage();
      process.exit(0);
    } else if (a === "--output" || a === "-o") {
      const next = argv[++i];
      if (!next) {
        console.error("Error: --output needs a file name.");
        process.exit(1);
      }
      args.output = next;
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
  if (res.status === 404) {
    throw new Error("No GitHub user with that name. Check the spelling and try again.");
  }
  if (res.status === 403 && remaining === "0") {
    throw new Error("GitHub API rate limit reached (60 requests per hour without a token). Wait a while and try again.");
  }
  if (!res.ok) {
    throw new Error(`GitHub returned an unexpected error (HTTP ${res.status}). Try again later.`);
  }
  return { data: await res.json(), remaining };
}

function fmtDate(iso) {
  return iso ? new Date(iso).toISOString().slice(0, 10) : "—";
}

function eventLine(ev) {
  const type = String(ev.type ?? "").replace(/Event$/, "");
  return `${fmtDate(ev.created_at)}  ${type}  ${ev.repo?.name ?? "?"}`;
}

function buildReport(user, repos, events, remaining) {
  const top = [...repos]
    .sort((a, b) => b.stargazers_count - a.stargazers_count)
    .slice(0, TOP_REPOS);
  return {
    user,
    top,
    repoCount: repos.length,
    totalStars: repos.reduce((n, r) => n + r.stargazers_count, 0),
    recent: events.slice(0, RECENT_EVENTS),
    remaining,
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
    lines.push("", `GitHub API requests left this hour: ${r.remaining}/60 (no token used)`);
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
    lines.push("", `_GitHub API requests left this hour: ${r.remaining}/60 (no token used)._`);
  }
  return lines.join("\n");
}

async function main() {
  const { username, output } = parseArgs(process.argv.slice(2));
  const name = encodeURIComponent(username);
  try {
    const { data: user, remaining } = await fetchJson(`${API}/users/${name}`);
    const [{ data: repos }, { data: events }] = await Promise.all([
      fetchJson(`${API}/users/${name}/repos?per_page=100&sort=updated`),
      fetchJson(`${API}/users/${name}/events/public?per_page=30`),
    ]);
    const report = buildReport(user, repos, events, remaining);
    console.log(renderText(report));
    if (output) {
      await writeFile(output, renderMarkdown(report) + "\n", "utf8");
      console.log(`\nSaved Markdown report to ${output}`);
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
