import { writeFileSync } from 'node:fs';

const { GITHUB_TOKEN: token, USERNAME: login } = process.env;

const query = String.raw`
  query($login: String!, $prs: String!, $merged: String!, $issues: String!, $closed: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar { weeks { contributionDays { date contributionCount } } }
      }
      repositories(first: 100, privacy: PUBLIC, isFork: false, ownerAffiliations: [OWNER],
        orderBy: { field: PUSHED_AT, direction: DESC }) {
        nodes { name languages(first: 20, orderBy: {field: SIZE, direction: DESC}) {
          edges { size node { name } }
        } }
      }
    }
    prs: search(query: $prs, type: ISSUE) { issueCount }
    merged: search(query: $merged, type: ISSUE) { issueCount }
    issues: search(query: $issues, type: ISSUE) { issueCount }
    closed: search(query: $closed, type: ISSUE) { issueCount }
  }
`;

const scope = 'author:' + login + ' is:public';
const response = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query, variables: {
    login, prs: scope + ' is:pr', merged: scope + ' is:pr is:merged',
    issues: scope + ' is:issue', closed: scope + ' is:issue is:closed',
  } }),
});
const { data, errors } = await response.json();
if (!response.ok || errors?.length || !data?.user) {
  throw new Error('GitHub metrics query failed: ' + JSON.stringify(errors ?? response.status));
}

const { weeks } = data.user.contributionsCollection.contributionCalendar;
const days = weeks.flatMap(week => week.contributionDays);
const total = days.reduce((sum, day) => sum + day.contributionCount, 0);
const peak = Math.max(0, ...days.map(day => day.contributionCount));
let streak = 0;
let longest = 0;
for (const { contributionCount } of days) {
  streak = contributionCount > 0 ? streak + 1 : 0;
  longest = Math.max(streak, longest);
}

const sizes = new Map();
for (const repo of data.user.repositories.nodes) {
  if (repo.name.toLowerCase() === login.toLowerCase()) continue;
  for (const { size, node } of repo.languages.edges) {
    sizes.set(node.name, (sizes.get(node.name) || 0) + size);
  }
}
const sorted = [...sizes].sort((a, b) => b[1] - a[1]);
const bytes = sorted.reduce((sum, [, size]) => sum + size, 0);
const displayed = sorted.slice(0, 4);
if (sorted.length > 4) displayed.push(['Other', sorted.slice(4).reduce((sum, [, n]) => sum + n, 0)]);
const colors = ['#006B77', '#358EAB', '#5AB5C2', '#174C70', '#6E8590'];
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const text = (x, y, value, cls, extra = '') => '<text x="' + x + '" y="' + y + '" class="' + cls + '" ' + extra + '>' + escape(value) + '</text>';
const rect = (x, y, w, h, r, fill, stroke = 'none') => '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + r + '" fill="' + fill + '" stroke="' + stroke + '"/>';
const polygon = (points, fill) => '<polygon points="' + points.map(point => point.join(',')).join(' ') + '" fill="' + fill + '"/>';
const metrics = [
  ['PULL REQUESTS', data.prs.issueCount, 'Authored across public repositories'],
  ['MERGED', data.merged.issueCount, 'Pull requests merged'],
  ['ISSUES', data.issues.issueCount, data.closed.issueCount + ' closed · ' + (data.issues.issueCount - data.closed.issueCount) + ' open'],
];
const top = metrics.map(([label, value, caption], i) => {
  const x = 28 + i * 322;
  return rect(x, 142, 300, 108, 16, '#FFFFFF', '#D1E2E8') +
    text(x + 21, 170, label, 'eyebrow') + text(x + 21, 211, value.toLocaleString('en-US'), i === 1 ? 'metric accent' : 'metric') +
    text(x + 21, 232, caption, 'small');
}).join('');

const levels = [
  ['#EDF3F6', '#DCE5EB', '#E5EDF2'],
  ['#BCDFE4', '#8ABBC5', '#9CCBD3'],
  ['#76BBC8', '#3A879A', '#539FB1'],
  ['#2F8A9F', '#185E72', '#23758B'],
  ['#006B77', '#003D49', '#005464'],
];
const skyline = weeks.flatMap((week, w) => week.contributionDays.map(day => {
  const weekday = new Date(day.date + 'T00:00:00Z').getUTCDay();
  const x = 96 + w * 8.0 - weekday * 5;
  const y = 364 + w * 2.8 + weekday * 5;
  const n = day.contributionCount;
  const level = n ? Math.min(4, 1 + Math.floor(4 * (n - 1) / Math.max(1, peak))) : 0;
  const h = n ? 4 + 61 * Math.log1p(n) / Math.log1p(peak) : 1;
  const [a, b, c] = [[x, y - h], [x + 7, y - h + 2.5], [x + 2, y - h + 7.2]];
  const d = [x - 5, y - h + 4.7];
  const lower = ([px, py]) => [px, py + h];
  const [topColor, left, right] = levels[level];
  return polygon([d, c, lower(c), lower(d)], left) +
    polygon([b, c, lower(c), lower(b)], right) +
    polygon([a, b, c, d], topColor);
})).join('');

let offset = 0;
const circumference = 2 * Math.PI * 68;
const donut = displayed.map(([, size], i) => {
  const span = circumference * size / bytes;
  const arc = '<circle cx="798" cy="414" r="68" fill="none" stroke="' + colors[i] +
    '" stroke-width="19" stroke-dasharray="' + span.toFixed(3) + ' ' + circumference.toFixed(3) +
    '" stroke-dashoffset="' + (-offset).toFixed(3) + '" transform="rotate(-90 798 414)"/>';
  offset += span;
  return arc;
}).join('');

const languageRows = displayed.map(([name, size], i) => {
  const y = 530 + i * 36;
  const ratio = size / bytes;
  return '<circle cx="661" cy="' + (y - 4) + '" r="4" fill="' + colors[i] + '"/>' +
    text(675, y, name, 'row') + text(940, y, (100 * ratio).toFixed(1) + '%', 'small', 'text-anchor="end"') +
    rect(657, y + 8, 283, 4, 2, '#d7e3f2') + rect(657, y + 8, 283 * ratio, 4, 2, colors[i]);
}).join('');

const footer = [
  [52, longest + ' days', 'Longest streak'],
  [220, (total / Math.max(1, days.length)).toFixed(2), 'Daily average'],
  [391, peak, 'Busiest day'],
].map(([x, value, label]) => text(x, 653, value, 'stat') + text(x, 675, label, 'small')).join('');

const snapshot = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', dateStyle: 'short' }).format(new Date());
const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="776" viewBox="0 0 1000 776" role="img" aria-labelledby="title">',
  '<title id="title">' + escape(login) + ' GitHub insights</title>',
  '<defs><linearGradient id="header"><stop offset=".45" stop-color="#FFFFFF"/><stop offset="1" stop-color="#CEE8EC"/></linearGradient></defs>',
  '<style>text{font-family:system-ui,Segoe UI,sans-serif;fill:#18263b}.eyebrow{font-size:11px;font-weight:700;letter-spacing:2px;fill:#496383}.small{font-size:12px;fill:#526b89}.name{font:48px Georgia,serif;letter-spacing:-1.5px;fill:#005B68}.metric{font-size:36px;font-weight:740;fill:#006B77}.accent{fill:#187F93}.title{font-size:22px;font-weight:680}.stat{font-size:26px;font-weight:720;fill:#006B77}.row{font-size:13px;font-weight:620}</style>',
  rect(1, 1, 998, 774, 25, '#fff'), rect(2, 2, 996, 126, 24, 'url(#header)'),
  '<path d="M2 102h996v26H2z" fill="url(#header)"/>',
  '<rect x="1" y="1" width="998" height="774" rx="25" fill="none" stroke="#d1dfef"/>',
  text(34, 44, 'GITHUB INSIGHTS', 'eyebrow'), text(32, 97, login + '.', 'name'),
  text(280, 92, 'Code, contributions & language activity', 'small'),
  top, rect(28, 267, 585, 440, 18, '#FFFFFF', '#D1E2E8'), rect(628, 267, 344, 440, 18, '#FFFFFF', '#D1E2E8'),
  text(52, 306, 'Contribution skyline', 'title'), text(52, 328, 'Past 12 months · one column per day', 'small'),
  skyline, text(52, 591, 'Less', 'small'),
  levels.map(([color], i) => rect(87 + i * 16, 581, 11, 11, 2, color)).join(''), text(177, 591, 'More', 'small'),
  '<path d="M52 614h537" stroke="#d7e3f2"/>', footer,
  text(654, 306, 'Language mix', 'title'), text(654, 328, 'By code size in owned public repositories', 'small'),
  '<circle cx="798" cy="414" r="68" fill="none" stroke="#dce7f4" stroke-width="19"/>', donut,
  text(798, 419, sizes.size, 'metric', 'text-anchor="middle"'), text(798, 440, sizes.size === 1 ? 'language' : 'languages', 'small', 'text-anchor="middle"'),
  languageRows, text(34, 747, 'PUBLIC GITHUB DATA', 'eyebrow'),
  text(964, 747, 'SNAPSHOT ' + snapshot + ' KST', 'small', 'text-anchor="end"'), '</svg>',
].join('\n');

writeFileSync('assets/look-beyond/contribution-skyline.svg', svg + '\n');
