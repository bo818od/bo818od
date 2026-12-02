import { writeFileSync } from 'node:fs';

const { GITHUB_TOKEN, USERNAME } = process.env;
async function graphql(query, variables) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + GITHUB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const result = await response.json();
  if (!response.ok || result.errors?.length) {
    throw new Error('GitHub GraphQL query failed: ' + JSON.stringify(result.errors ?? response.status));
  }
  return result.data;
}

const repositories = [];
let cursor = null;
let authorId;
do {
  const { user } = await graphql(`
    query($login: String!, $cursor: String) {
      user(login: $login) {
        id
        repositories(first: 100, after: $cursor, privacy: PUBLIC, isFork: false, ownerAffiliations: [OWNER]) {
          pageInfo { endCursor hasNextPage }
          nodes { name primaryLanguage { name } }
        }
      }
    }`, { login: USERNAME, cursor });
  authorId = user.id;
  repositories.push(...user.repositories.nodes.filter(repo =>
    repo.name.toLowerCase() !== USERNAME.toLowerCase() && repo.primaryLanguage));
  cursor = user.repositories.pageInfo.hasNextPage ? user.repositories.pageInfo.endCursor : null;
} while (cursor);

const commits = new Map();
const repos = new Map();
const increment = (map, key, count) => map.set(key, (map.get(key) || 0) + count);
for (const repo of repositories) {
  const lang = repo.primaryLanguage.name;
  increment(repos, lang, 1);
  const { repository } = await graphql(`
    query($owner: String!, $repo: String!, $author: ID!) {
      repository(owner: $owner, name: $repo) {
        defaultBranchRef {
          target { ... on Commit { history(first: 1, author: { id: $author }) { totalCount } } }
        }
      }
    }`, { owner: USERNAME, repo: repo.name, author: authorId });
  const authored = repository?.defaultBranchRef?.target?.history?.totalCount ?? 0;
  if (authored) increment(commits, lang, authored);
}

const palette = ['#007988', '#3779c0', '#795ab6', '#52afa2', '#b47c3e', '#79919b'];
const esc = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function chart(title, subtitle, data) {
  const sorted = [...data].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = sorted.reduce((sum, [, n]) => sum + n, 0);
  const entries = sorted.slice(0, 5);
  if (sorted.length > 5) entries.push(['Other', sorted.slice(5).reduce((sum, [, n]) => sum + n, 0)]);
  const length = 2 * Math.PI * 56;
  let offset = 0;
  const arcs = entries.map(([, n], i) => {
    const width = n / total * length;
    const arc = '<circle cx="344" cy="129" r="56" fill="none" stroke="' + palette[i] +
      '" stroke-width="23" stroke-dasharray="' + width + ' ' + length + '" stroke-dashoffset="' +
      -offset + '" transform="rotate(-90 344 129)"/>';
    offset += width;
    return arc;
  }).join('');
  const legend = entries.map(([name, n], i) =>
    '<rect x="22" y="' + (79 + i * 21) + '" width="9" height="9" rx="2" fill="' + palette[i] +
    '"/><text class="legend" x="38" y="' + (88 + i * 21) + '">' + esc(name) + '</text>' +
    '<text class="label" x="240" y="' + (88 + i * 21) + '" text-anchor="end">' +
    (100 * n / total).toFixed(1) + '%</text>').join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="455" height="220" viewBox="0 0 455 220">' +
    '<title>' + esc(title) + '</title>' +
    '<style>.panel{fill:#f4faf9;stroke:#c9e0e0}.track{stroke:#d9ebed}text{fill:#103740;font-family:system-ui,sans-serif}.head{font:24px Georgia,serif}.label{fill:#436875;font-size:11px}.legend{font-size:13px}.number{font-size:19px;font-weight:700}@media(prefers-color-scheme:dark){.panel{fill:#081d25;stroke:#225260}.track{stroke:#24444f}text{fill:#e4f5f5}.label{fill:#a0c2cc}}</style>' +
    '<rect x="1" y="1" width="453" height="218" rx="14" class="panel"/>' +
    '<text x="22" y="35" class="head">' + esc(title) + '</text>' +
    '<text x="22" y="57" class="label">' + esc(subtitle) + '</text>' +
    '<circle cx="344" cy="129" r="56" fill="none" class="track" stroke-width="23"/>' + arcs +
    '<text x="344" y="135" text-anchor="middle" class="number">' + total + '</text>' +
    (legend || '<text x="22" y="92" class="legend">No matching public data yet</text>') +
    '</svg>\n';
}

writeFileSync('assets/look-beyond/languages-by-commit.svg', chart('Top Languages by Commit', 'Authored commits · repository primary language', commits));
writeFileSync('assets/look-beyond/languages-by-repo.svg', chart('Top Languages by Repo', 'Owned public repositories · primary language', repos));
