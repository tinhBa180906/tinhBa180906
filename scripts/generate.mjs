import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'assets');
const README_PATH = path.join(ROOT, 'README.md');

const USERNAME = 'tinhBa180906';
const EMAIL = 'khuatbatinh18092006@gmail.com';
const MONO_FONT =
  '"JetBrains Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

const COLORS = {
  bg: '#0d1117',
  fg: '#f0f6fc',
  text: '#c9d1d9',
  muted: '#8b949e',
  subtle: '#6e7681',
  dim: '#484f58',
  border: '#30363d',
  rowBorder: '#21262d',
  track: '#21262d',
};

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapText(text, maxChars = 54, maxLines = 2) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (lines.length === maxLines) {
        const last = lines[maxLines - 1];
        lines[maxLines - 1] =
          last.length > maxChars - 1 ? `${last.slice(0, maxChars - 1).trimEnd()}…` : `${last}…`;
        return lines;
      }
      current = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
    }
  }
  if (current) {
    if (lines.length < maxLines) {
      lines.push(current);
    } else {
      const last = lines[maxLines - 1];
      lines[maxLines - 1] =
        last.length > maxChars - 1 ? `${last.slice(0, maxChars - 1).trimEnd()}…` : `${last}…`;
    }
  }
  return lines;
}

// Deterministic PRNG (Mulberry32) so procedural art is stable across builds
function createRng(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function buildHeaders(token) {
  const headers = {
    'User-Agent': `${USERNAME}-profile-generator`,
    Accept: 'application/vnd.github+json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchGraphQL(token) {
  const query = `
    query($login: String!, $cursor: String) {
      user(login: $login) {
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
        }
        starredRepositories {
          totalCount
        }
        pinnedItems(first: 6, types: REPOSITORY) {
          nodes {
            ... on Repository {
              name
              url
              description
              stargazerCount
              updatedAt
              isFork
              primaryLanguage { name }
            }
          }
        }
        repositories(
          first: 100
          after: $cursor
          ownerAffiliations: OWNER
          isFork: false
          privacy: PUBLIC
          orderBy: { field: UPDATED_AT, direction: DESC }
        ) {
          totalCount
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            name
            url
            description
            stargazerCount
            updatedAt
            isEmpty
            primaryLanguage { name }
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node { name }
              }
            }
          }
        }
      }
    }
  `;

  let cursor = null;
  let hasNextPage = true;
  let userMeta = null;
  const ownerRepos = [];

  while (hasNextPage) {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        ...buildHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables: { login: USERNAME, cursor } }),
    });

    if (!res.ok) {
      throw new Error(`GraphQL HTTP ${res.status}`);
    }
    const json = await res.json();
    if (json.errors || !json.data?.user) {
      throw new Error(`GraphQL error: ${JSON.stringify(json.errors || 'missing user')}`);
    }

    const user = json.data.user;
    if (!userMeta) userMeta = user;
    ownerRepos.push(...(user.repositories?.nodes || []));
    hasNextPage = Boolean(user.repositories?.pageInfo?.hasNextPage);
    cursor = user.repositories?.pageInfo?.endCursor || null;
  }

  const totalCommits =
    (userMeta.contributionsCollection?.totalCommitContributions || 0) +
    (userMeta.contributionsCollection?.restrictedContributionsCount || 0);
  const starredCount = userMeta.starredRepositories?.totalCount || 0;
  const publicRepos = userMeta.repositories?.totalCount ?? ownerRepos.length;
  const totalStars = ownerRepos.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);

  // Aggregate exact language bytes across all non-fork repos (skip profile repo)
  const langBytes = new Map();
  for (const repo of ownerRepos) {
    if (repo.name.toLowerCase() === USERNAME.toLowerCase() || repo.isEmpty) continue;
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node?.name;
      if (!name || !edge.size) continue;
      langBytes.set(name, (langBytes.get(name) || 0) + edge.size);
    }
  }

  const pinned = (userMeta.pinnedItems?.nodes || []).filter(
    (r) => r && !r.isFork && r.name.toLowerCase() !== USERNAME.toLowerCase()
  );
  const seen = new Set(pinned.map((r) => r.name));
  const extras = ownerRepos
    .filter((r) => r.name.toLowerCase() !== USERNAME.toLowerCase() && !seen.has(r.name))
    .sort((a, b) => (b.stargazerCount - a.stargazerCount) || b.updatedAt.localeCompare(a.updatedAt));

  const repositories = [...pinned, ...extras].slice(0, 6).map((r) => ({
    name: r.name,
    url: r.url,
    description: r.description || '',
    language: r.primaryLanguage?.name || '—',
    stars: r.stargazerCount || 0,
    updatedAt: r.updatedAt,
  }));

  return { totalCommits, publicRepos, totalStars, starredCount, langBytes, repositories };
}

async function fetchRestFallback(token) {
  const headers = buildHeaders(token);

  const [userRes, commitsRes, starredRes] = await Promise.all([
    fetch(`https://api.github.com/users/${USERNAME}`, { headers }),
    fetch(`https://api.github.com/search/commits?q=author:${USERNAME}`, { headers }),
    fetch(`https://api.github.com/users/${USERNAME}/starred?per_page=1`, { headers }),
  ]);

  if (!userRes.ok) throw new Error(`REST user HTTP ${userRes.status}`);
  const user = await userRes.json();

  // Paginate all owner repos
  const allRepos = [];
  let page = 1;
  while (true) {
    const reposRes = await fetch(
      `https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner&sort=updated&page=${page}`,
      { headers }
    );
    if (!reposRes.ok) throw new Error(`REST repos HTTP ${reposRes.status}`);
    const batch = await reposRes.json();
    allRepos.push(...batch);
    if (batch.length < 100) break;
    page += 1;
  }

  const ownerRepos = allRepos.filter((r) => !r.fork);
  let totalCommits = 0;
  if (commitsRes.ok) {
    const commitsJson = await commitsRes.json();
    totalCommits = commitsJson.total_count || 0;
  }

  let starredCount = 0;
  if (starredRes.ok) {
    const linkHeader = starredRes.headers.get('link') || '';
    const lastMatch = linkHeader.match(/[?&]page=(\d+)>;\s*rel="last"/i);
    if (lastMatch) {
      starredCount = Number(lastMatch[1]);
    } else {
      const starredArr = await starredRes.json();
      starredCount = Array.isArray(starredArr) ? starredArr.length : 0;
    }
  }

  const publicRepos = user.public_repos ?? ownerRepos.length;
  const totalStars = ownerRepos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0);

  const langBytes = new Map();
  const codeRepos = ownerRepos.filter(
    (r) => r.name.toLowerCase() !== USERNAME.toLowerCase() && r.size > 0
  );

  const langResponses = await Promise.all(
    codeRepos.map(async (r) => {
      try {
        const res = await fetch(r.languages_url, { headers });
        return res.ok ? await res.json() : {};
      } catch {
        return {};
      }
    })
  );

  for (const langObj of langResponses) {
    for (const [name, bytes] of Object.entries(langObj)) {
      if (bytes > 0) {
        langBytes.set(name, (langBytes.get(name) || 0) + bytes);
      }
    }
  }

  const repositories = [...codeRepos]
    .sort((a, b) => (b.stargazers_count - a.stargazers_count) || b.updated_at.localeCompare(a.updated_at))
    .slice(0, 6)
    .map((r) => ({
      name: r.name,
      url: r.html_url,
      description: r.description || '',
      language: r.language || '—',
      stars: r.stargazers_count || 0,
      updatedAt: r.updated_at,
    }));

  return { totalCommits, publicRepos, totalStars, starredCount, langBytes, repositories };
}

function stripHtml(html = '') {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchPublicHtmlFallback() {
  const headers = { 'User-Agent': 'Mozilla/5.0' };
  const [profileHtml, contribHtml, reposHtml, starsHtml] = await Promise.all([
    fetch(`https://github.com/${USERNAME}`, { headers }).then((r) => r.text()),
    fetch(`https://github.com/users/${USERNAME}/contributions`, { headers }).then((r) => r.text()),
    fetch(`https://github.com/${USERNAME}?tab=repositories`, { headers }).then((r) => r.text()),
    fetch(`https://github.com/${USERNAME}?tab=stars`, { headers }).then((r) => r.text()),
  ]);

  const contribMatch = contribHtml.match(/([\d,]+)\s+contributions?\s+in the last year/i);
  const totalCommits = contribMatch ? Number(contribMatch[1].replace(/,/g, '')) : 0;
  const starredCount = [...starsHtml.matchAll(/<h3[^>]*>[\s\S]*?<a[^>]*href="\/[^"]+"/gi)].length;

  const repoCountMatch = reposHtml.match(/Repositories[\s\S]{0,120}?class="Counter"[^>]*>([\d,]+)</i);
  const blocks = reposHtml.split(/<li[^>]*itemprop="owns"[^>]*>/i).slice(1);

  const parsedRepos = [];
  for (const block of blocks) {
    const nameMatch = block.match(/itemprop="name codeRepository"[^>]*>\s*([^<\s]+)/i);
    if (!nameMatch) continue;
    const name = nameMatch[1].trim();
    const isFork = /Forked from/i.test(block);
    const descMatch = block.match(/itemprop="description"[^>]*>([\s\S]*?)<\/p>/i);
    const langMatch = block.match(/itemprop="programmingLanguage"[^>]*>([^<]+)</i);
    const starMatch = block.match(/href="\/[^"]+\/stargazers"[^>]*>[\s\S]*?<\/svg>\s*([\d,]+)/i);
    const timeMatch = block.match(/datetime="([^"]+)"/i);

    parsedRepos.push({
      name,
      url: `https://github.com/${USERNAME}/${name}`,
      description: descMatch ? stripHtml(descMatch[1]) : '',
      language: langMatch ? langMatch[1].trim() : '—',
      stars: starMatch ? Number(starMatch[1].replace(/,/g, '')) : 0,
      updatedAt: timeMatch ? timeMatch[1] : '',
      isFork,
    });
  }

  const nonForkRepos = parsedRepos.filter((r) => !r.isFork);
  const publicRepos = repoCountMatch
    ? Number(repoCountMatch[1].replace(/,/g, ''))
    : nonForkRepos.length;
  const totalStars = nonForkRepos.reduce((sum, r) => sum + r.stars, 0);

  const pinnedNames = [...profileHtml.matchAll(/class="repo"[^>]*>\s*([^<\s]+)/g)].map((m) =>
    m[1].trim()
  );
  const pinnedSet = new Set(pinnedNames);
  const codeRepos = nonForkRepos.filter((r) => r.name.toLowerCase() !== USERNAME.toLowerCase());

  // Without API token, fall back to primary language count as approximate weights
  const langBytes = new Map();
  for (const r of codeRepos) {
    if (r.language && r.language !== '—') {
      langBytes.set(r.language, (langBytes.get(r.language) || 0) + 1);
    }
  }

  const pinned = codeRepos.filter((r) => pinnedSet.has(r.name));
  const rest = codeRepos
    .filter((r) => !pinnedSet.has(r.name))
    .sort((a, b) => (b.stars - a.stars) || b.updatedAt.localeCompare(a.updatedAt));
  const repositories = [...pinned, ...rest].slice(0, 6);

  return { totalCommits, publicRepos, totalStars, starredCount, langBytes, repositories };
}

function computeLanguagePercentages(langBytes, maxCount = 6) {
  const sorted = [...langBytes.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxCount);

  const total = sorted.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (total === 0) return [];

  // Largest-remainder rounding to 1 decimal place so total is strictly 100.0%
  const raw = sorted.map(([name, bytes]) => {
    const exact = (bytes / total) * 100;
    const tenths = Math.floor(exact * 10);
    return { name, bytes, tenths, remainder: exact * 10 - tenths };
  });

  let remaining = 1000 - raw.reduce((sum, item) => sum + item.tenths, 0);
  const byRemainder = [...raw].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < remaining; i++) {
    byRemainder[i % byRemainder.length].tenths += 1;
  }

  return raw.map((item) => ({
    name: item.name,
    bytes: item.bytes,
    percent: Number((item.tenths / 10).toFixed(1)),
  }));
}

function generateDotMatrixMountains() {
  const rng = createRng(180906);
  const xStart = 468;
  const xEnd = 876;
  const yTop = 34;
  const yBottom = 328;
  const stepX = 5;
  const stepY = 5;

  const layers = [
    {
      color: COLORS.border,
      baseOpacity: 0.45,
      radius: 0.85,
      ridge: (t) =>
        142 -
        48 * Math.sin(t * Math.PI * 1.15 + 0.3) -
        22 * Math.sin(t * Math.PI * 3.4 + 1.1) -
        8 * Math.cos(t * Math.PI * 7.2),
    },
    {
      color: COLORS.dim,
      baseOpacity: 0.62,
      radius: 0.95,
      ridge: (t) =>
        184 -
        42 * Math.sin(t * Math.PI * 1.55 + 1.4) -
        18 * Math.cos(t * Math.PI * 4.1 + 0.4) -
        7 * Math.sin(t * Math.PI * 8.5),
    },
    {
      color: COLORS.muted,
      baseOpacity: 0.78,
      radius: 1.05,
      ridge: (t) =>
        226 -
        36 * Math.sin(t * Math.PI * 1.85 + 2.3) -
        14 * Math.sin(t * Math.PI * 5.2 + 0.8) -
        5 * Math.cos(t * Math.PI * 9.8),
    },
    {
      color: COLORS.fg,
      baseOpacity: 0.92,
      radius: 1.15,
      ridge: (t) =>
        268 -
        28 * Math.sin(t * Math.PI * 2.15 + 0.7) -
        11 * Math.cos(t * Math.PI * 6.0 + 1.9) -
        4 * Math.sin(t * Math.PI * 11.4),
    },
  ];

  const dots = [];

  for (let x = xStart; x <= xEnd; x += 15) {
    for (let y = yTop; y < 120; y += 15) {
      if (rng() < 0.06) {
        dots.push(
          `<circle cx="${x}" cy="${y}" r="0.7" fill="${COLORS.border}" fill-opacity="0.45" />`
        );
      }
    }
  }

  for (let x = xStart; x <= xEnd; x += stepX) {
    const t = (x - xStart) / (xEnd - xStart);
    const edgeFade = Math.min(1, Math.min(t * 7, (1 - t) * 7));
    const ridgeYs = layers.map((l) => l.ridge(t));

    for (let y = yTop; y <= yBottom; y += stepY) {
      let ownerIdx = -1;
      for (let i = layers.length - 1; i >= 0; i--) {
        if (y >= ridgeYs[i]) {
          ownerIdx = i;
          break;
        }
      }
      if (ownerIdx === -1) continue;

      const layer = layers[ownerIdx];
      const depth = y - ridgeYs[ownerIdx];
      const maxMistDepth = 58 - ownerIdx * 6;
      if (depth > maxMistDepth) continue;

      const normDepth = depth / maxMistDepth;
      const density = (1 - normDepth) * (1 - normDepth * 0.45) * edgeFade;
      if (rng() > density * 0.92) continue;

      const op = (layer.baseOpacity * (1 - normDepth * 0.78) * edgeFade).toFixed(2);
      if (Number(op) < 0.08) continue;

      dots.push(
        `<circle cx="${x}" cy="${y}" r="${layer.radius}" fill="${layer.color}" fill-opacity="${op}" />`
      );
    }
  }

  return dots.join('\n    ');
}

function renderHeroSvg() {
  const mountainDots = generateDotMatrixMountains();

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 360" width="100%" fill="none">
  <defs>
    <style>
      .mono { font-family: ${MONO_FONT}; }
      .cursor { animation: blink 1.1s steps(2, start) infinite; }
      @keyframes blink {
        0%, 49% { opacity: 1; }
        50%, 100% { opacity: 0; }
      }
    </style>
  </defs>

  <rect width="900" height="360" fill="${COLORS.bg}" />

  <!-- Left: Unix Editorial Layout -->
  <text x="40" y="66" class="mono" font-size="11.5" letter-spacing="2" fill="${COLORS.muted}">HANOI // @${USERNAME}</text>
  <text x="40" y="118" class="mono" font-size="38" font-weight="700" letter-spacing="-0.5" fill="${COLORS.fg}">Khuất Bá Tình</text>
  <text x="40" y="150" class="mono" font-size="13" font-weight="500" letter-spacing="2.6" fill="${COLORS.muted}">SOFTWARE ENGINEERING</text>

  <text x="40" y="184" class="mono" font-size="12" fill="${COLORS.border}">----------------------------------</text>

  <text x="40" y="218" class="mono" font-size="13" fill="${COLORS.muted}">SYSTEMS</text>
  <text x="142" y="218" class="mono" font-size="13" fill="${COLORS.fg}">Rust, Win32</text>

  <text x="40" y="246" class="mono" font-size="13" fill="${COLORS.muted}">WEB</text>
  <text x="142" y="246" class="mono" font-size="13" fill="${COLORS.fg}">TypeScript, React, Java</text>

  <text x="40" y="274" class="mono" font-size="13" fill="${COLORS.muted}">EMBEDDED</text>
  <text x="142" y="274" class="mono" font-size="13" fill="${COLORS.fg}">ESP32, IoT</text>
  <rect x="232" y="261" width="8.5" height="14.5" fill="${COLORS.fg}" class="cursor" />

  <text x="40" y="322" class="mono" font-size="11" fill="${COLORS.dim}">[FPTU_HN // JS_CLUB // LEETCODE:Tinhba186]</text>

  <!-- Right: Procedural Fine-Grain Dot-Matrix Mountain Range -->
  <g id="ascii-mountains">
    ${mountainDots}
  </g>
</svg>
`;
}

function renderTelemetrySvg({ totalCommits, publicRepos, totalStars, starredCount, languages }) {
  const metrics = [
    ['COMMITS', totalCommits.toLocaleString('en-US')],
    ['REPOSITORIES', String(publicRepos)],
    [totalStars > 0 ? 'STARS' : 'STARS (RECV)', totalStars.toLocaleString('en-US')],
    ['STARRED', starredCount.toLocaleString('en-US')],
    ['LOCATION', 'Hanoi, VN'],
  ];

  const rowHeight = 28;
  const maxRows = Math.max(metrics.length, languages.length || 1);
  const height = Math.max(256, 96 + maxRows * rowHeight + 22);

  const metricsXml = metrics
    .map(([label, val], idx) => {
      const y = 104 + idx * 30;
      return `
  <text x="40" y="${y}" class="mono" font-size="12" fill="${COLORS.muted}">${escapeXml(label)}</text>
  <text x="312" y="${y}" text-anchor="end" class="mono" font-size="13.5" font-weight="600" fill="${COLORS.fg}">${escapeXml(val)}</text>`;
    })
    .join('');

  const totalBlocks = 16;
  const blockW = 9;
  const blockH = 12;
  const blockGap = 3;
  const barStartX = 540;

  const langsXml =
    languages.length === 0
      ? `<text x="376" y="104" class="mono" font-size="12" fill="${COLORS.muted}">No language telemetry available.</text>`
      : languages
          .map((lang, idx) => {
            const y = 104 + idx * rowHeight;
            const filledCount = Math.max(1, Math.round((lang.percent / 100) * totalBlocks));
            let blocks = '';
            for (let b = 0; b < totalBlocks; b++) {
              const bx = barStartX + b * (blockW + blockGap);
              const fill = b < filledCount ? COLORS.fg : COLORS.track;
              blocks += `<rect x="${bx}" y="${y - 10}" width="${blockW}" height="${blockH}" fill="${fill}" />`;
            }
            const pctStr = `${lang.percent.toFixed(1)}%`;
            return `
  <text x="376" y="${y}" class="mono" font-size="12.5" fill="${COLORS.fg}">${escapeXml(lang.name)}</text>
  ${blocks}
  <text x="860" y="${y}" text-anchor="end" class="mono" font-size="12.5" fill="${COLORS.muted}">${escapeXml(pctStr)}</text>`;
          })
          .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 ${height}" width="100%" fill="none">
  <defs>
    <style>
      .mono { font-family: ${MONO_FONT}; }
    </style>
  </defs>

  <rect width="900" height="${height}" fill="${COLORS.bg}" />

  <line x1="40" y1="16" x2="860" y2="16" stroke="${COLORS.border}" stroke-width="1" stroke-dasharray="3 4" />
  <line x1="40" y1="${height - 16}" x2="860" y2="${height - 16}" stroke="${COLORS.border}" stroke-width="1" stroke-dasharray="3 4" />
  <line x1="344" y1="32" x2="344" y2="${height - 32}" stroke="${COLORS.border}" stroke-width="1" stroke-dasharray="3 4" />

  <text x="40" y="52" class="mono" font-size="11.5" font-weight="600" letter-spacing="2" fill="${COLORS.muted}">01 // METRICS</text>
  <line x1="40" y1="66" x2="312" y2="66" stroke="${COLORS.border}" stroke-width="1" />
  ${metricsXml}

  <text x="376" y="52" class="mono" font-size="11.5" font-weight="600" letter-spacing="2" fill="${COLORS.muted}">02 // LANGUAGES</text>
  <line x1="376" y1="66" x2="860" y2="66" stroke="${COLORS.border}" stroke-width="1" />
  ${langsXml}
</svg>
`;
}

function renderReposHeaderSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 72" width="100%" fill="none">
  <defs>
    <style>
      .mono { font-family: ${MONO_FONT}; }
    </style>
  </defs>

  <rect width="900" height="72" fill="${COLORS.bg}" />

  <text x="40" y="28" class="mono" font-size="11.5" font-weight="600" letter-spacing="2" fill="${COLORS.muted}">03 // REPOSITORIES</text>
  <line x1="40" y1="40" x2="860" y2="40" stroke="${COLORS.border}" stroke-width="1" />

  <text x="40" y="58" class="mono" font-size="10.5" letter-spacing="1.4" fill="${COLORS.subtle}">REPOSITORY</text>
  <text x="260" y="58" class="mono" font-size="10.5" letter-spacing="1.4" fill="${COLORS.subtle}">DESCRIPTION</text>
  <text x="700" y="58" class="mono" font-size="10.5" letter-spacing="1.4" fill="${COLORS.subtle}">LANG</text>
  <text x="860" y="58" text-anchor="end" class="mono" font-size="10.5" letter-spacing="1.4" fill="${COLORS.subtle}">STARS</text>

  <line x1="40" y1="69" x2="860" y2="69" stroke="${COLORS.border}" stroke-width="1" stroke-dasharray="3 4" />
</svg>
`;
}

function renderRepoRowSvg(repo) {
  const lines = wrapText(repo.description, 52, 2);
  const isTwoLines = lines.length > 1;
  const height = isTwoLines ? 64 : 50;
  const baseY = isTwoLines ? 26 : 29;

  const repoName = repo.name.length > 24 ? `${repo.name.slice(0, 23)}…` : repo.name;
  const descXml =
    lines.length === 0
      ? `<text x="260" y="${baseY}" class="mono" font-size="12" fill="${COLORS.dim}">no description</text>`
      : lines
          .map(
            (line, i) =>
              `<text x="260" y="${baseY + i * 18}" class="mono" font-size="12" fill="${COLORS.muted}">${escapeXml(line)}</text>`
          )
          .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 ${height}" width="100%" fill="none">
  <defs>
    <style>
      .mono { font-family: ${MONO_FONT}; }
    </style>
  </defs>

  <rect width="900" height="${height}" fill="${COLORS.bg}" />

  <text x="40" y="${baseY}" class="mono" font-size="13" font-weight="600" fill="${COLORS.fg}">${escapeXml(repoName)}</text>
  ${descXml}
  <text x="700" y="${baseY}" class="mono" font-size="12" fill="${COLORS.text}">${escapeXml(repo.language || '—')}</text>
  <text x="860" y="${baseY}" text-anchor="end" class="mono" font-size="12.5" fill="${COLORS.fg}">${escapeXml(String(repo.stars))}</text>

  <line x1="40" y1="${height - 1}" x2="860" y2="${height - 1}" stroke="${COLORS.rowBorder}" stroke-width="1" stroke-dasharray="3 4" />
</svg>
`;
}

function renderFooterButtonSvg(label, width) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 32" width="${width}" height="32" fill="none">
  <defs>
    <style>
      .mono { font-family: ${MONO_FONT}; }
    </style>
  </defs>

  <rect width="${width}" height="32" fill="${COLORS.bg}" />
  <rect x="0.5" y="0.5" width="${width - 1}" height="31" stroke="${COLORS.border}" stroke-width="1" stroke-dasharray="3 3" />
  <text x="${width / 2}" y="20" text-anchor="middle" class="mono" font-size="11.5" letter-spacing="1" fill="${COLORS.text}">${escapeXml(label)}</text>
</svg>
`;
}

function renderReposHtmlBlock(repositories) {
  const rows = repositories
    .map(
      (repo, idx) =>
        `  <a href="${repo.url}"><img src="assets/repo-${idx}.svg" width="100%" alt="${escapeXml(repo.name)}" /></a><br/>`
    )
    .join('\n');

  return `<div align="center">
  <img src="assets/repos-header.svg" width="100%" alt="03 // REPOSITORIES" /><br/>
${rows}
</div>`;
}

function renderReadme(repositories) {
  const reposBlock = renderReposHtmlBlock(repositories);

  return `<div align="center">
  <img src="assets/hero.svg" width="100%" alt="Khuất Bá Tình — Software Engineering" /><br/>
  <img src="assets/telemetry.svg" width="100%" alt="GitHub Telemetry" />
</div>

<!-- REPOS:START -->
${reposBlock}
<!-- REPOS:END -->

<br/>

<div align="center">
  <a href="https://github.com/${USERNAME}"><img src="assets/footer-github.svg" alt="GitHub" /></a>
  &nbsp;&nbsp;
  <a href="mailto:${EMAIL}"><img src="assets/footer-email.svg" alt="Email" /></a>
</div>
`;
}

async function main() {
  const token = process.env.PROFILE_TOKEN || process.env.GITHUB_TOKEN || '';
  let data;

  if (token) {
    try {
      console.log('Fetching GitHub telemetry via GraphQL API...');
      data = await fetchGraphQL(token);
    } catch (err) {
      console.warn(`GraphQL failed (${err.message}), falling back to REST API...`);
      try {
        data = await fetchRestFallback(token);
      } catch {
        console.warn('REST failed, falling back to public GitHub HTML...');
        data = await fetchPublicHtmlFallback();
      }
    }
  } else {
    console.log('No token found; fetching public telemetry via REST API...');
    try {
      data = await fetchRestFallback('');
    } catch (err) {
      console.warn(`REST unavailable (${err.message}), falling back to public GitHub HTML...`);
      data = await fetchPublicHtmlFallback();
    }
  }

  const languages = computeLanguagePercentages(data.langBytes, 6);

  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  // Clean up stale assets/repo-*.svg files before regenerating
  for (const file of fs.readdirSync(ASSETS_DIR)) {
    if (/^repo-\d+\.svg$/i.test(file)) {
      fs.unlinkSync(path.join(ASSETS_DIR, file));
    }
  }

  fs.writeFileSync(path.join(ASSETS_DIR, 'hero.svg'), renderHeroSvg(), 'utf8');
  fs.writeFileSync(
    path.join(ASSETS_DIR, 'telemetry.svg'),
    renderTelemetrySvg({
      totalCommits: data.totalCommits,
      publicRepos: data.publicRepos,
      totalStars: data.totalStars,
      starredCount: data.starredCount,
      languages,
    }),
    'utf8'
  );

  fs.writeFileSync(path.join(ASSETS_DIR, 'repos-header.svg'), renderReposHeaderSvg(), 'utf8');
  data.repositories.forEach((repo, idx) => {
    fs.writeFileSync(path.join(ASSETS_DIR, `repo-${idx}.svg`), renderRepoRowSvg(repo), 'utf8');
  });

  fs.writeFileSync(
    path.join(ASSETS_DIR, 'footer-github.svg'),
    renderFooterButtonSvg('[ GITHUB ]', 118),
    'utf8'
  );
  fs.writeFileSync(
    path.join(ASSETS_DIR, 'footer-email.svg'),
    renderFooterButtonSvg(`[ EMAIL: ${EMAIL} ]`, 308),
    'utf8'
  );

  fs.writeFileSync(README_PATH, renderReadme(data.repositories), 'utf8');

  console.log(
    `Telemetry summary: commits=${data.totalCommits}, publicRepos=${data.publicRepos}, starsReceived=${data.totalStars}, starredCount=${data.starredCount}`
  );
  console.log(
    'Languages:',
    languages.map((l) => `${l.name}=${l.percent}% (${l.bytes})`).join(', ')
  );
  console.log(
    'Featured repos:',
    data.repositories.map((r) => `${r.name}(${r.language},${r.stars}*)`).join(', ')
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
