import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'

const W = 840
const C = { bg: '#0a0a0a', surface: '#141414', border: '#262626', text: '#fafafa', muted: '#a1a1aa', accent: '#3b82f6' }
const SANS = "'Space Grotesk', system-ui, -apple-system, 'Segoe UI', sans-serif"
const MONO = "'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"

const SHOW = ['lazier', 'sdiff-rs', 'zedtex', 'AdventOfCode2026']

const PROFILE = `{
  viewer {
    login
    name
    contributionsCollection { contributionCalendar { totalContributions weeks { contributionDays { contributionCount } } } }
    pinnedItems(first: 6, types: REPOSITORY) {
      nodes { ... on Repository { name description stargazerCount forkCount isPrivate primaryLanguage { name } } }
    }
  }
}`

const COUNTS = `query($pr: String!, $rv: String!, $is: String!) {
  pr: search(type: ISSUE, query: $pr) { issueCount }
  rv: search(type: ISSUE, query: $rv) { issueCount }
  is: search(type: ISSUE, query: $is) { issueCount }
}`

async function api(url, body) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'profile-widgets' },
    body: body && JSON.stringify(body),
  })
  const json = await res.json()
  if (!res.ok || json.errors) throw new Error(json.errors?.[0]?.message ?? json.message ?? `HTTP ${res.status}`)
  return json
}

const gql = async (query, variables) => (await api('https://api.github.com/graphql', { query, variables })).data

async function countCommits(q, tries = 6) {
  const found = await api(`https://api.github.com/search/commits?q=${encodeURIComponent(q)}&per_page=1`)
  if (!found.incomplete_results) return found.total_count
  if (tries <= 1) throw new Error('commit search was incomplete')
  await setTimeout(10_000)
  return countCommits(q, tries - 1)
}

async function load() {
  const { viewer } = await gql(PROFILE)
  const pins = SHOW.map((name) => viewer.pinnedItems.nodes.find((r) => r.name === name)).filter((r) => r && !r.isPrivate)
  if (!pins.length) throw new Error('no public pinned repositories')
  const { login } = viewer
  const date = new Date()
  date.setFullYear(date.getFullYear() - 1)
  const since = date.toISOString().slice(0, 10)
  const commits = await countCommits(`author:${login} author-date:>=${since}`)
  const c = await gql(COUNTS, {
    pr: `author:${login} is:pr created:>=${since}`,
    rv: `reviewed-by:${login} -author:${login} is:pr created:>=${since}`,
    is: `author:${login} is:issue created:>=${since}`,
  })
  const calendar = viewer.contributionsCollection.contributionCalendar
  const stats = {
    contributions: calendar.totalContributions,
    days: calendar.weeks.flatMap((w) => w.contributionDays).filter((d) => d.contributionCount > 0).length,
    commits,
    prs: c.pr.issueCount,
    reviews: c.rv.issueCount,
    issues: c.is.issueCount,
  }
  return { name: viewer.name || login, stats, pins }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const num = (n) => n.toLocaleString('en-US')
const mono = `font-family="${MONO}"`
const text = (x, y, size, fill, s, extra = '') => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${extra}>${esc(s)}</text>`
const card = (h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" font-family="${SANS}">` +
  `<rect x="0.5" y="0.5" width="${W - 1}" height="${h - 1}" rx="16" fill="${C.bg}" stroke="${C.border}"/>${body}</svg>\n`

function header({ name, stats: s }) {
  const items = [
    ['contributions', s.contributions],
    ['commits', s.commits],
    ['pull requests', s.prs],
    ['reviews', s.reviews],
  ]
  const cols = items.map(([label, n], i) => {
    const x = 40 + i * 190
    return text(x, 143, 20, i ? C.text : C.accent, num(n), 'font-weight="600"') + text(x, 163, 12, C.muted, label, mono)
  })
  return card(
    193,
    text(40, 45, 20, C.text, name, 'font-weight="600"') +
      text(40, 69, 14, C.muted, 'Computer Science & Data Science @ CU Boulder') +
      text(40, 89, 14, C.muted, 'Founding Software Engineer @ WISE Connect') +
      `<line x1="40" y1="109.5" x2="${W - 40}" y2="109.5" stroke="${C.border}"/>` +
      cols.join(''),
  )
}

function pinned({ pins }) {
  const pitch = 50
  const rows = pins.map((r, i) => {
    const y = 40 + i * pitch
    const meta = [r.primaryLanguage?.name, r.stargazerCount > 0 && `★ ${num(r.stargazerCount)}`, r.forkCount > 0 && `⑂ ${num(r.forkCount)}`].filter(Boolean).join(' · ')
    const d = r.description ?? ''
    return (
      text(40, y, 14, C.text, r.name, 'font-weight="500"') +
      text(W - 40, y, 12, C.muted, meta, `${mono} text-anchor="end"`) +
      text(40, y + 19, 12, C.muted, d.length > 96 ? `${d.slice(0, 95).trimEnd()}…` : d)
    )
  })
  return card(92 + (pins.length - 1) * pitch, rows.join(''))
}

function radar({ stats: s }) {
  const axes = [
    ['Commits', s.commits],
    ['Pull requests', s.prs],
    ['Reviews', s.reviews],
    ['Issues', s.issues],
    ['Active days', s.days],
  ]
  const [cx, cy, R] = [W / 2, 164, 96]
  const max = Math.max(...axes.map(([, v]) => v))
  const dir = (i) => [Math.cos(-Math.PI / 2 + (i * 2 * Math.PI) / axes.length), Math.sin(-Math.PI / 2 + (i * 2 * Math.PI) / axes.length)]
  const at = (i, k) => `${(cx + dir(i)[0] * R * k).toFixed(1)},${(cy + dir(i)[1] * R * k).toFixed(1)}`
  const ring = (k) => `<polygon points="${axes.map((_, i) => at(i, k)).join(' ')}" fill="none" stroke="${C.border}"/>`
  const share = (v) => Math.log10(v + 1) / (Math.log10(max + 1) || 1)
  const poly = axes.map(([, v], i) => at(i, share(v)))
  const labels = axes.map(([name, v], i) => {
    const [dx, dy] = dir(i)
    const x = cx + dx * (R + 14)
    const y = cy + dy * (R + 14)
    const anchor = Math.abs(dx) < 0.1 ? 'middle' : dx > 0 ? 'start' : 'end'
    const nameY = dy < -0.9 ? y - 14 : dy > 0.5 ? y + 8 : y + 2
    return (
      text(x.toFixed(1), nameY.toFixed(1), 13, C.text, name, `font-weight="500" text-anchor="${anchor}"`) +
      text(x.toFixed(1), (nameY + 17).toFixed(1), 12, C.muted, num(v), `${mono} text-anchor="${anchor}"`)
    )
  })
  return card(
    cy + 144,
    [0.5, 1].map(ring).join('') +
      axes.map((_, i) => `<line x1="${cx}" y1="${cy}" x2="${at(i, 1).replace(',', '" y2="')}" stroke="${C.border}" stroke-width="0.5"/>`).join('') +
      `<polygon points="${poly.join(' ')}" fill="${C.accent}" fill-opacity="0.15" stroke="${C.accent}" stroke-width="1.5" stroke-linejoin="round"/>` +
      poly.map((p) => `<circle cx="${p.replace(',', '" cy="')}" r="3" fill="${C.accent}"/>`).join('') +
      labels.join('') +
      text(W - 40, cy + 116, 12, C.muted, 'log scale', `${mono} text-anchor="end"`),
  )
}

const data = await load()
const files = { 'header.svg': header(data), 'pinned.svg': pinned(data), 'radar.svg': radar(data) }
const dir = new URL('../../profile/', import.meta.url)
mkdirSync(dir, { recursive: true })
for (const [file, svg] of Object.entries(files)) writeFileSync(new URL(file, dir), svg)
