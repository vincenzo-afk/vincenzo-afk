#!/usr/bin/env node
/**
 * Daily profile refresh: GitHub GraphQL API -> assets/cards/*.svg and the
 * <!-- AUTO:name --> regions in README.md. Node 18+, no dependencies.
 *
 *   GITHUB_TOKEN=xxx node scripts/update-readme.mjs
 *
 * Everything is fetched and rendered before the first write, so a failed run
 * exits non-zero and leaves the last good README and cards in place.
 * Private repositories are ignored, whatever the token can see.
 */
import fs from "node:fs";

const USER = process.env.GH_USERNAME || "vincenzo-afk";
const TOKEN = process.env.GITHUB_TOKEN;
if (!TOKEN) throw new Error("GITHUB_TOKEN is required");

// ---------------- data ----------------
async function gql(query, variables, attempt = 1) {
  let retryable = true;
  try {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: `bearer ${TOKEN}`, "User-Agent": "profile-readme" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(30000),
    });
    retryable = res.status >= 500 || res.status === 403 || res.status === 429;
    if (!res.ok) throw new Error(`GitHub API returned ${res.status}`);
    const { data, errors } = await res.json();
    if (errors) throw new Error(errors.map((e) => e.message).join("; "));
    return data;
  } catch (e) {
    if (!retryable || attempt === 3) throw e;
    await new Promise((r) => setTimeout(r, 5000 * attempt));
    return gql(query, variables, attempt + 1);
  }
}

const fetchProfile = () => gql(`query($u:String!){ user(login:$u){
  id name createdAt followers{totalCount}
  contributionsCollection{
    totalCommitContributions totalPullRequestContributions totalIssueContributions
    contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount } } }
    commitContributionsByRepository(maxRepositories:100){
      repository{ isPrivate primaryLanguage{name color} } contributions{totalCount}
    }
  }
}}`, { u: USER });

async function fetchRepos() {
  const repos = [];
  let after = null;
  do {
    const { user } = await gql(`query($u:String!,$after:String){ user(login:$u){
      repositories(first:100, after:$after, privacy:PUBLIC, ownerAffiliations:OWNER,
                   orderBy:{field:PUSHED_AT,direction:DESC}){
        pageInfo{hasNextPage endCursor}
        nodes{ name url isFork stargazerCount pushedAt primaryLanguage{name color} }
      }
    }}`, { u: USER, after });
    repos.push(...user.repositories.nodes);
    const { hasNextPage, endCursor } = user.repositories.pageInfo;
    after = hasNextPage ? endCursor : null;
  } while (after);
  return repos;
}

/** My newest commits across the public repos I pushed to most recently. */
async function fetchCommits(authorId, repos) {
  const { user } = await gql(`query($u:String!,$id:ID!,$n:Int!){ user(login:$u){
    repositories(first:$n, privacy:PUBLIC, ownerAffiliations:OWNER, isFork:false,
                 orderBy:{field:PUSHED_AT,direction:DESC}){
      nodes{ name url defaultBranchRef{ target{ ... on Commit {
        history(first:10, author:{id:$id}){ nodes{ messageHeadline url committedDate } }
      } } } }
    }
  }}`, { u: USER, id: authorId, n: Math.min(15, repos.length) });
  return user.repositories.nodes
    .filter((r) => r.name.toLowerCase() !== USER.toLowerCase()) // this repo is mostly the daily bot commit
    .flatMap((r) => (r.defaultBranchRef?.target.history?.nodes || []).map((c) => ({ ...c, repo: r })))
    .filter((c) => !c.messageHeadline.startsWith("Merge "))
    .sort((a, b) => new Date(b.committedDate) - new Date(a.committedDate))
    .slice(0, 8);
}

const [{ user }, repos] = await Promise.all([fetchProfile(), fetchRepos()]);
const commits = await fetchCommits(user.id, repos);
const contrib = user.contributionsCollection;
const projects = JSON.parse(fs.readFileSync("data/projects.json", "utf8")).missions;

// ---------------- cards (Nord dark) ----------------
const C = { bg: "#2e3440", title: "#88c0d0", text: "#e5e9f0", dim: "#aeb8c9", grid: "#434c5e", area: "#81a1c1" };
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (n) => n.toLocaleString("en-US");
const card = (w, title, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="200" viewBox="0 0 ${w} 200" role="img" aria-label="${esc(title)}" font-family="'Segoe UI',Ubuntu,Helvetica,Arial,sans-serif">
<title>${esc(title)}</title>
<rect width="${w}" height="200" rx="6" fill="${C.bg}"/>
<text x="24" y="38" font-size="20" fill="${C.title}">${esc(title)}</text>
${body}
</svg>
`;

function statsCard() {
  const rows = [
    ["Total stars", repos.reduce((s, r) => s + r.stargazerCount, 0)],
    ["Commits (last year)", contrib.totalCommitContributions],
    ["Pull requests (last year)", contrib.totalPullRequestContributions],
    ["Issues (last year)", contrib.totalIssueContributions],
    ["Public repos", repos.length],
  ];
  return card(340, "Stats", rows.map(([k, v], i) => {
    const y = 72 + i * 26;
    return `<circle cx="29" cy="${y - 5}" r="4" fill="${C.title}"/><text x="44" y="${y}" font-size="15" fill="${C.text}">${k}</text><text x="316" y="${y}" font-size="15" font-weight="600" text-anchor="end" fill="${C.text}">${num(v)}</text>`;
  }).join("\n"));
}

/** items: [{ language: {name, color} | null, count }] */
function languageCard(title, items) {
  const byLang = new Map();
  for (const { language, count } of items) {
    if (!language) continue;
    const e = byLang.get(language.name) || { name: language.name, color: language.color || C.dim, count: 0 };
    e.count += count;
    byLang.set(e.name, e);
  }
  const sorted = [...byLang.values()].sort((a, b) => b.count - a.count);
  const slices = sorted.slice(0, 5);
  const rest = sorted.slice(5).reduce((s, l) => s + l.count, 0);
  if (rest) slices.push({ name: "Other", color: "#7b88a1", count: rest });
  const total = slices.reduce((s, l) => s + l.count, 0);
  if (!total) return card(340, title, `<text x="24" y="100" font-size="15" fill="${C.dim}">No public data yet</text>`);

  const cx = 256, cy = 118, outer = 57, inner = 31;
  const at = (r, turn) => {
    const a = (turn - 0.25) * 2 * Math.PI;
    return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  };
  let used = 0;
  const ring = slices.map((l) => {
    const from = used / total;
    used += l.count;
    const to = Math.min(used / total, from + 0.9999); // a full-circle arc would collapse to nothing
    const large = to - from > 0.5 ? 1 : 0;
    return `<path d="M${at(outer, from)}A${outer} ${outer} 0 ${large} 1 ${at(outer, to)}L${at(inner, to)}A${inner} ${inner} 0 ${large} 0 ${at(inner, from)}Z" fill="${l.color}" stroke="${C.bg}" stroke-width="1.5"/>`;
  });
  const legend = slices.map((l, i) => {
    const y = 70 + i * 22;
    return `<rect x="24" y="${y - 11}" width="13" height="13" rx="2" fill="${l.color}"/><text x="46" y="${y}" font-size="14" fill="${C.text}">${esc(l.name)}</text><text x="174" y="${y}" font-size="13" text-anchor="end" fill="${C.dim}">${Math.round((l.count / total) * 100)}%</text>`;
  });
  return card(340, title, [...legend, ...ring].join("\n"));
}

function activityCard() {
  const weeks = contrib.contributionCalendar.weeks.map((w) => ({
    date: w.contributionDays[0].date,
    count: w.contributionDays.reduce((s, d) => s + d.contributionCount, 0),
  }));
  const x0 = 270, x1 = 676, y0 = 164, y1 = 66;
  const max = Math.max(1, ...weeks.map((w) => w.count));
  const px = (i) => x0 + (i / Math.max(1, weeks.length - 1)) * (x1 - x0);
  const pts = weeks.map((w, i) => `${px(i).toFixed(1)},${(y0 - (w.count / max) * (y0 - y1)).toFixed(1)}`);
  const facts = [
    `${num(contrib.contributionCalendar.totalContributions)} contributions in the last year`,
    `${num(repos.length)} public repos`,
    `${num(user.followers.totalCount)} followers`,
    `Joined GitHub in ${user.createdAt.slice(0, 4)}`,
  ];
  const ticks = [0, 13, 26, 39, 52].filter((i) => i < weeks.length).map((i) =>
    `<text x="${px(i).toFixed(1)}" y="184" font-size="11" text-anchor="middle" fill="${C.dim}">${weeks[i].date.slice(2, 7).replace("-", "/")}</text>`);
  return card(700, `${user.name || USER} (@${USER})`, `${facts.map((f, i) =>
    `<circle cx="29" cy="${75 + i * 28}" r="4" fill="${C.title}"/><text x="44" y="${80 + i * 28}" font-size="14" fill="${C.text}">${f}</text>`).join("\n")}
<text x="${x1}" y="52" font-size="12" text-anchor="end" fill="${C.dim}">contributions per week, peak ${num(max)}</text>
<path d="M${x0} ${y1}H${x1}M${x0} ${(y0 + y1) / 2}H${x1}M${x0} ${y0}H${x1}" stroke="${C.grid}"/>
<polygon points="${x0},${y0} ${pts.join(" ")} ${x1},${y0}" fill="${C.area}" opacity=".45"/>
<polyline points="${pts.join(" ")}" fill="none" stroke="${C.title}" stroke-width="2" stroke-linejoin="round"/>
${ticks.join("\n")}`);
}

// ---------------- README regions ----------------
const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const byName = new Map(repos.map((r) => [r.name.toLowerCase(), r]));

// Commit messages are free text: show them literally, with no markup, links or @mentions.
const literal = (s) => {
  const t = s.length > 72 ? `${s.slice(0, 71).trimEnd()}…` : s;
  return esc(t).replace(/[\\`*_{}[\]()#+!|~:@-]/g, (c) => `&#${c.charCodeAt(0)};`);
};

const regions = {
  commits: ["| When | Repo | What I committed |", "|:--|:--|:--|", ...commits.map((c) =>
    `| ${day(c.committedDate)} | [${c.repo.name}](${c.repo.url}) | ${literal(c.messageHeadline)} ([view](${c.url})) |`)].join("\n"),
  latest: repos
    .filter((r) => !r.isFork && r.name.toLowerCase() !== USER.toLowerCase())
    .slice(0, 5)
    .map((r) => `[**${r.name}**](${r.url})${r.primaryLanguage ? ` · ${r.primaryLanguage.name}` : ""} · pushed ${day(r.pushedAt)}`)
    .join("<br>\n"),
  // A project that was deleted, renamed or made private drops out instead of leaving a dead link.
  projects: ["| Project | What it is | Stars |", "|:--|:--|--:|", ...projects.flatMap((p) => {
    const r = byName.get(p.repo.split("/")[1].toLowerCase());
    if (!r) {
      console.warn(`skipping ${p.repo}: not a public repo`);
      return [];
    }
    return [`| [**${p.name}**](${r.url}) | ${p.objective.replace(/\|/g, "\\|")} | ${r.stargazerCount} |`];
  })].join("\n"),
  // shields.io turns the timestamp into "5 hours ago" at view time, so it stays right between runs.
  updated: `![Last updated](https://img.shields.io/date/${Math.floor(Date.now() / 1000)}?label=updated&style=flat&color=5e81ac)`,
};

let readme = fs.readFileSync("README.md", "utf8");
for (const [name, content] of Object.entries(regions)) {
  const re = new RegExp(`(<!-- AUTO:${name} -->)[\\s\\S]*?(<!-- /AUTO:${name} -->)`);
  if (!re.test(readme)) throw new Error(`README.md is missing the AUTO:${name} markers`);
  readme = readme.replace(re, (_, open, close) => `${open}\n${content}\n${close}`);
}

const files = {
  "assets/cards/stats.svg": statsCard(),
  "assets/cards/repos-per-language.svg": languageCard("Repos per language",
    repos.filter((r) => !r.isFork).map((r) => ({ language: r.primaryLanguage, count: 1 }))),
  "assets/cards/commits-per-language.svg": languageCard("Commits per language",
    contrib.commitContributionsByRepository.filter((c) => !c.repository.isPrivate)
      .map((c) => ({ language: c.repository.primaryLanguage, count: c.contributions.totalCount }))),
  "assets/cards/activity.svg": activityCard(),
  "README.md": readme,
};
for (const [path, content] of Object.entries(files)) {
  if (path.endsWith(".svg") && /\b(undefined|NaN|null)\b/.test(content)) throw new Error(`${path} contains a placeholder value`);
}
fs.mkdirSync("assets/cards", { recursive: true });
for (const [path, content] of Object.entries(files)) {
  fs.writeFileSync(path, content);
  console.log("wrote", path);
}
