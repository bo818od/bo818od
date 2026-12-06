import { writeFileSync } from 'node:fs';

const { GITHUB_TOKEN: token, USERNAME: login } = process.env;

const query = String.raw`
  query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        totalCommitContributions
        totalIssueContributions
        totalPullRequestContributions
        totalPullRequestReviewContributions
        contributionCalendar { weeks { contributionDays { date contributionCount } } }
      }
      repositories(first: 100, privacy: PUBLIC, isFork: false, ownerAffiliations: [OWNER],
        orderBy: { field: PUSHED_AT, direction: DESC }) {
        nodes { name stargazerCount forkCount languages(first: 20, orderBy: {field: SIZE, direction: DESC}) {
          edges { size node { name } }
        } }
      }
    }
  }
`;

const response = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query, variables: { login } }),
});
const { data, errors } = await response.json();
if (!response.ok || errors?.length || !data?.user) {
  throw new Error('GitHub metrics query failed: ' + JSON.stringify(errors ?? response.status));
}

const activity = data.user.contributionsCollection;
const { weeks } = activity.contributionCalendar;
const days = weeks.flatMap(week => week.contributionDays);
const contributions = days.reduce((sum, day) => sum + day.contributionCount, 0);
const peak = Math.max(1, ...days.map(day => day.contributionCount));
const allRepos = data.user.repositories.nodes;
const shownRepos = allRepos.filter(repo => repo.name.toLowerCase() !== login.toLowerCase());
const stars = allRepos.reduce((sum, repo) => sum + repo.stargazerCount, 0);
const forks = allRepos.reduce((sum, repo) => sum + repo.forkCount, 0);

const sizes = new Map();
for (const repo of shownRepos) {
  for (const { size, node } of repo.languages.edges) {
    sizes.set(node.name, (sizes.get(node.name) || 0) + size);
  }
}
const sorted = [...sizes].sort((a, b) => b[1] - a[1]);
const bytes = sorted.reduce((sum, [, size]) => sum + size, 0);
const languages = sorted.slice(0, 5);
if (sorted.length > 5) languages.push(['Other', sorted.slice(5).reduce((sum, [, n]) => sum + n, 0)]);

const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const text = (x, y, value, cls, extra = '') => '<text x="' + x + '" y="' + y + '" class="' + cls + '" ' + extra + '>' + escape(value) + '</text>';
const vertices = points => points.map(point => point.map(n => n.toFixed(2)).join(',')).join(' ');
const tile = (points, fill) => '<polygon points="' + vertices(points) + '" fill="' + fill + '"/>';
const format = n => n.toLocaleString('en-US');

const levels = [
  ['#F2F7F8', '#DDEBEF', '#E8F2F4'],
  ['#BBDDE2', '#81B3BF', '#9BC9D1'],
  ['#81C1CC', '#4A93A4', '#64AAB9'],
  ['#43A0AD', '#216B7A', '#327F8E'],
  ['#17818D', '#004855', '#006473'],
];
const skyline = weeks.flatMap((week, w) => week.contributionDays.map(day => {
  const weekday = new Date(day.date + 'T00:00:00Z').getUTCDay();
  return { day, w, weekday, depth: w * 7.7 + weekday * 9 };
})).sort((a, b) => a.depth - b.depth).map(({ day, w, weekday }) => {
  const x = 135 + w * 15.65 - weekday * 15.1;
  const y = 120 + w * 7.7 + weekday * 9;
  const n = day.contributionCount;
  const level = n ? Math.min(4, 1 + Math.floor(4 * (n - 1) / peak)) : 0;
  const h = n ? 5 + 65 * Math.log1p(n) / Math.log1p(peak) : 1;
  const a = [x, y - h], b = [x + 14.9, y - h + 7.3];
  const c = [x + .5, y - h + 15.8], d = [x - 14.4, y - h + 8.5];
  const bottom = ([px, py]) => [px, py + h];
  const [face, left, right] = levels[level];
  return tile([d, c, bottom(c), bottom(d)], left) +
    tile([b, c, bottom(c), bottom(b)], right) + tile([a, b, c, d], face);
}).join('');

const axes = [
  ['Commit', activity.totalCommitContributions],
  ['Issue', activity.totalIssueContributions],
  ['PullReq', activity.totalPullRequestContributions],
  ['Review', activity.totalPullRequestReviewContributions],
  ['Repo', shownRepos.length],
];
const outer = Math.max(10, 10 ** Math.ceil(Math.log10(Math.max(...axes.map(([, n]) => n)) + 1)));
const radius = 105;
const cx = 768, cy = 172;
function radarPoint(i, distance) {
  const angle = -Math.PI / 2 + i * 2 * Math.PI / axes.length;
  return [cx + distance * Math.cos(angle), cy + distance * Math.sin(angle)];
}
const radarRings = Array.from({ length: 4 }, (_, i) => (i + 1) / 4)
  .map(scale => '<polygon class="radar-grid" points="' +
    vertices(axes.map((_, i) => radarPoint(i, radius * scale))) + '"/>').join('');
const radarAxes = axes.map(([name, n], i) => {
  const [x, y] = radarPoint(i, radius);
  const [lx, ly] = radarPoint(i, radius + 29);
  return '<line class="radar-grid" x1="' + cx + '" y1="' + cy + '" x2="' + x + '" y2="' + y + '"/>' +
    text(lx, ly, name, 'label', 'text-anchor="middle"') +
    text(lx, ly + 15, format(n), 'small', 'text-anchor="middle"');
}).join('');
const radarData = '<polygon points="' +
  vertices(axes.map(([, n], i) => radarPoint(i, radius * Math.log1p(n) / Math.log1p(outer)))) +
  '" fill="#1892A3" fill-opacity=".22" stroke="#006B77" stroke-width="2"/>';

const colors = ['#006B77', '#328FA1', '#75BFCB', '#174D70', '#9ACED5', '#66818D'];
const circumference = 2 * Math.PI * 67;
let offset = 0;
const donut = languages.map(([, size], i) => {
  const arc = circumference * size / bytes;
  const markup = '<circle cx="121" cy="493" r="67" fill="none" stroke="' + colors[i] +
    '" stroke-width="24" stroke-dasharray="' + arc + ' ' + circumference +
    '" stroke-dashoffset="' + -offset + '" transform="rotate(-90 121 493)"/>';
  offset += arc;
  return markup;
}).join('');
const legend = languages.map(([name, size], i) => {
  const y = 456 + 21 * i;
  return '<rect x="218" y="' + (y - 10) + '" width="10" height="10" rx="2" fill="' + colors[i] + '"/>' +
    text(238, y, name + ' · ' + (100 * size / bytes).toFixed(1) + '%', 'label');
}).join('');

const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="664" viewBox="0 0 1000 664" role="img" aria-labelledby="title">',
  '<title id="title">' + escape(login) + ' · GitHub contribution skyline</title>',
  '<style>text{font-family:system-ui,Segoe UI,sans-serif;fill:#063C46}.heading{font:27px Georgia,serif;fill:#005B68}.small{font-size:11px;fill:#4C727D}.label{font-size:13px;font-weight:620}.total{font-size:18px;font-weight:650;fill:#006B77}.radar-grid{fill:none;stroke:#9CBCBF;stroke-width:1;stroke-dasharray:3 4}</style>',
  '<rect width="1000" height="664" fill="#fff"/>',
  text(26, 42, 'Contribution skyline', 'heading'),
  text(974, 40, (days[0]?.date ?? '') + ' / ' + (days.at(-1)?.date ?? ''), 'small', 'text-anchor="end"'),
  skyline, radarRings, radarAxes, radarData,
  text(42, 400, 'Language mix', 'label'),
  '<circle cx="121" cy="493" r="67" fill="none" stroke="#E1ECF0" stroke-width="24"/>',
  donut, legend, text(121, 499, sizes.size, 'total', 'text-anchor="middle"'),
  '<path d="M26 609H974" stroke="#D0E3E7"/>',
  text(26, 641, format(contributions) + ' contributions', 'total'),
  text(314, 641, '☆  ' + format(stars) + ' stars', 'label'),
  text(474, 641, '⑂  ' + format(forks) + ' forks', 'label'),
  text(974, 641, 'GITHUB ACTIVITY · OWNED PUBLIC REPOSITORIES', 'small', 'text-anchor="end"'),
  '</svg>',
].join('\n');

writeFileSync('assets/look-beyond/contribution-skyline.svg', svg + '\n');
