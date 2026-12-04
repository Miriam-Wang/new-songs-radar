/**
 * 每日新歌汇集（英美版）· 抓取层
 *
 * 数据源：Spotify 官方日榜镜像 kworb.net（美国 / 英国 / 全球），公开页面，无需 Key
 *   每行给出：名次、涨跌、艺人与曲名、在榜天数、峰值、当日流媒体、7 日流量、累计流量
 *
 * 判定「新歌」：在榜天数 Days <= 7 视为本周新进榜，Days === 1 为当日新上榜
 *
 * 产出：data/YYYY-MM-DD.json / latest.json / history.json
 * 运行：node scripts/fetch.mjs
 */

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CHARTS = [
  { id: 'us', label: '美国', enLabel: 'United States', name: 'Spotify 美国日榜', path: 'country/us_daily.html', accent: 'us' },
  { id: 'gb', label: '英国', enLabel: 'United Kingdom', name: 'Spotify 英国日榜', path: 'country/gb_daily.html', accent: 'gb' },
  { id: 'global', label: '全球', enLabel: 'Global', name: 'Spotify 全球日榜', path: 'country/global_daily.html', accent: 'gl' },
];

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

async function getText(url, retries = 2) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 25000);
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr;
}

/* ------------------------------------------------------------------ */
/* HTML 解析                                                           */
/* ------------------------------------------------------------------ */

const stripTags = (s) => String(s)
  .replace(/<[^>]*>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const toInt = (s) => {
  const n = Number(String(s).replace(/[^0-9-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** 归一化标题/艺人名，用于跨市场去重 */
function normalizeTitle(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/[（(]\s*(feat|ft|with)\.?[^）)]*[）)]/g, '')
    .replace(/[\s\-_·•、,，.。!！?？'"“”‘’()（）\[\]【】《》/&+~]/g, '');
}

function parseDelta(raw) {  const t = stripTags(raw);
  if (t === '=') return 0;
  if (/^new$/i.test(t)) return null;
  const n = toInt(t);
  return Number.isFinite(n) ? n : null;
}

/** 解析 kworb 的 spotifydaily 表格 */
function parseChart(html, chart) {
  const tableStart = html.indexOf('<table');
  const tableEnd = html.indexOf('</table>', tableStart);
  if (tableStart < 0 || tableEnd < 0) throw new Error('未找到榜单表格');
  const table = html.slice(tableStart, tableEnd);

  const dateMatch = html.match(/(\d{4})\/(\d{2})\/(\d{2})/);
  const chartDate = dateMatch ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}` : '';

  /* 按行结构直接匹配：Pos / P+ / Artist and Title / 8 个数值列
     不依赖 <tr> 切分（kworb 有少量行缺 </tr>，会把两行粘在一起） */
  const rowRe = /<td class="np">(\d+)<\/td>\s*<td class="np">([^<]*)<\/td>\s*<td class="text mp">([\s\S]*?)<\/td>((?:\s*<td[^>]*>[^<]*<\/td>){8})/g;

  const songs = [];
  for (const m of table.matchAll(rowRe)) {
    const rank = toInt(m[1]);
    if (!rank) continue;

    const delta = parseDelta(m[2]);
    const titleHtml = m[3];

    const artistMatch = titleHtml.match(/<a href="\.\.\/artist\/([A-Za-z0-9]+)\.html">([^<]+)<\/a>/);
    const trackMatch = titleHtml.match(/<a href="\.\.\/track\/([A-Za-z0-9]+)\.html">([^<]+)<\/a>/);
    if (!trackMatch) continue;

    const artist = artistMatch ? stripTags(artistMatch[2]) : stripTags(titleHtml.split(' - ')[0]);
    const artistId = artistMatch ? artistMatch[1] : '';
    const trackId = trackMatch[1];

    /* 曲名 = 整个单元格去掉艺人名与分隔符，保留 (w/ ...) / (feat. ...) 等合作信息 */
    let title = stripTags(titleHtml);
    if (artist && title.startsWith(artist)) title = title.slice(artist.length);
    title = title.replace(/^\s*-\s*/, '').trim();

    /* 数值列固定顺序：Days / Pk / (x?) / Streams / Streams+ / 7Day / 7Day+ / Total
       空单元格必须保留位置，不能过滤，否则列会错位 */
    const nums = [...m[4].matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((x) => x[1]);
    if (nums.length < 8) continue;

    songs.push({
      trackId,
      title,
      artist,
      artistId,
      rank,
      delta,
      days: toInt(nums[0]),
      peak: toInt(nums[1]),
      streams: toInt(nums[3]),
      streamsDelta: toInt(nums[4]),
      week: toInt(nums[5]),
      total: toInt(nums[7]),
      url: `https://open.spotify.com/track/${trackId}`,
      artistUrl: artistId ? `https://open.spotify.com/artist/${artistId}` : '',
    });
  }

  return {
    chartDate,
    songs,
    meta: {
      id: chart.id,
      label: chart.label,
      enLabel: chart.enLabel,
      name: chart.name,
      accent: chart.accent,
      url: `https://kworb.net/spotify/${chart.path}`,
      songCount: songs.length,
      totalStreams: songs.reduce((s, x) => s + (x.streams || 0), 0),
      totalDays: songs.reduce((s, x) => s + (x.days || 0), 0),
    },
  };
}

/* ------------------------------------------------------------------ */
/* iTunes 专辑榜（新专辑 + 封面）                                       */
/* ------------------------------------------------------------------ */

const ALBUM_MARKETS = [
  { id: 'us', label: '美国', enLabel: 'United States', param: 'us' },
  { id: 'gb', label: '英国', enLabel: 'United Kingdom', param: 'gb' },
];

async function getJSON(url, retries = 2) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 25000);
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr;
}

async function fetchAlbums(market) {
  const url = `https://itunes.apple.com/${market.param}/rss/topalbums/limit=100/json`;
  const json = await getJSON(url);
  const entries = json?.feed?.entry;
  if (!Array.isArray(entries) || !entries.length) throw new Error('专辑榜为空');

  return entries.map((e, i) => ({
    rank: i + 1,
    title: e['im:name']?.label || '',
    artist: e['im:artist']?.label || '',
    artistUrl: e['im:artist']?.attributes?.href || '',
    cover: (e['im:image']?.at(-1)?.label || '').replace(/\/\d+x\d+bb\./, '/600x600bb.'),
    url: e.link?.attributes?.href || e.id?.label || '',
    releaseDate: (e['im:releaseDate']?.label || '').slice(0, 10),
    category: e.category?.attributes?.label || '',
    market: market.id,
  })).filter((a) => a.title && a.artist);
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

async function main() {
  const warnings = [];
  const charts = [];
  const chartData = {};

  for (const chart of CHARTS) {
    try {
      const html = await getText(`https://kworb.net/spotify/${chart.path}`);
      const parsed = parseChart(html, chart);
      if (!parsed.songs.length) throw new Error('解析到 0 首歌曲');
      charts.push(parsed.meta);
      chartData[chart.id] = parsed;
      console.log(`✓ ${chart.name} ${parsed.songs.length} 首 · 榜单日期 ${parsed.chartDate}`);
    } catch (err) {
      warnings.push(`${chart.name}抓取失败：${err.message}`);
      console.error(`✗ ${chart.name}`, err.message);
    }
    await sleep(1200);
  }

  if (!charts.length) {
    console.error('所有榜单均抓取失败，保留上一次快照');
    process.exit(1);
  }

  /* --- iTunes 专辑榜 --- */
  const albumMarkets = [];
  const albumsRaw = [];
  for (const market of ALBUM_MARKETS) {
    try {
      const list = await fetchAlbums(market);
      albumsRaw.push(...list);
      albumMarkets.push({
        id: market.id,
        label: market.label,
        enLabel: market.enLabel,
        name: `iTunes ${market.label}专辑榜`,
        url: `https://music.apple.com/${market.param}/charts`,
        albumCount: list.length,
      });
      console.log(`✓ iTunes ${market.label}专辑榜 ${list.length} 张`);
    } catch (err) {
      warnings.push(`iTunes ${market.label}专辑榜抓取失败：${err.message}`);
      console.error(`✗ iTunes ${market.label}专辑榜`, err.message);
    }
    await sleep(900);
  }

  /* 专辑跨市场去重 */
  const albumMap = new Map();
  for (const a of albumsRaw) {
    const key = `${normalizeTitle(a.title)}|${normalizeTitle(a.artist)}`;
    if (!key.startsWith('|')) {
      const node = albumMap.get(key);
      if (node) {
        node.ranks[a.market] = a.rank;
        if (!node.markets.includes(a.market)) node.markets.push(a.market);
        if (!node.cover) node.cover = a.cover;
      } else {
        albumMap.set(key, { ...a, ranks: { [a.market]: a.rank }, markets: [a.market] });
      }
    }
  }

  const todayMs = Date.now();
  const albums = [...albumMap.values()]
    .map((a) => {
      const ts = a.releaseDate ? Date.parse(a.releaseDate) : NaN;
      const ageDays = Number.isFinite(ts) ? Math.floor((todayMs - ts) / 86400000) : null;
      return {
        ...a,
        ageDays,
        isFresh: ageDays != null && ageDays >= -1 && ageDays <= 14,
        bestRank: Math.min(...Object.values(a.ranks)),
      };
    })
    .sort((a, b) => {
      if (a.isFresh !== b.isFresh) return a.isFresh ? -1 : 1;
      if (a.isFresh && b.isFresh) return (a.ageDays ?? 99) - (b.ageDays ?? 99);
      return a.bestRank - b.bestRank;
    });

  const freshAlbums = albums.filter((a) => a.isFresh);

  /* 按 Spotify trackId 合并三个榜单 */
  const map = new Map();
  for (const chart of CHARTS) {
    const d = chartData[chart.id];
    if (!d) continue;
    for (const s of d.songs) {
      let node = map.get(s.trackId);
      if (!node) {
        node = {
          trackId: s.trackId,
          title: s.title,
          artist: s.artist,
          artistUrl: s.artistUrl,
          url: s.url,
          days: s.days,
          peak: s.peak,
          week: s.week,
          total: s.total,
          charts: {},
        };
        map.set(s.trackId, node);
      }
      node.charts[chart.id] = {
        rank: s.rank,
        delta: s.delta,
        streams: s.streams,
        streamsDelta: s.streamsDelta,
      };
      /* 在榜天数取三国最大值，峰值取最好名次 */
      if (s.days != null) node.days = Math.max(node.days ?? 0, s.days);
      if (s.peak != null) node.peak = Math.min(node.peak ?? 999, s.peak);
      if (s.total != null) node.total = Math.max(node.total ?? 0, s.total);
    }
  }

  const all = [...map.values()].map((s) => {
    const ranks = Object.values(s.charts).map((c) => c.rank);
    return {
      ...s,
      bestRank: Math.min(...ranks),
      marketCount: Object.keys(s.charts).length,
      inUs: !!s.charts.us,
      inGb: !!s.charts.gb,
      inGlobal: !!s.charts.global,
      isNew: (s.days ?? 99) <= 7,
      isNewToday: (s.days ?? 99) <= 1,
      rankGap: s.charts.us && s.charts.gb ? s.charts.us.rank - s.charts.gb.rank : null,
    };
  });

  all.sort((a, b) => a.bestRank - b.bestRank);

  const newSongs = all
    .filter((s) => s.isNew && (s.inUs || s.inGb))
    .sort((a, b) => (a.days ?? 9) - (b.days ?? 9) || a.bestRank - b.bestRank);

  const bothMarkets = all
    .filter((s) => s.inUs && s.inGb)
    .sort((a, b) => a.bestRank - b.bestRank);

  const ukOnly = all
    .filter((s) => s.inGb && !s.inUs)
    .sort((a, b) => a.charts.gb.rank - b.charts.gb.rank);

  const usOnly = all
    .filter((s) => s.inUs && !s.inGb)
    .sort((a, b) => a.charts.us.rank - b.charts.us.rank);

  const risers = all
    .filter((s) => {
      const d = Math.max(...Object.values(s.charts).map((c) => (c.delta == null ? -999 : c.delta)));
      return d > 0;
    })
    .map((s) => {
      const best = Object.entries(s.charts)
        .map(([k, v]) => ({ market: k, delta: v.delta ?? -999, rank: v.rank }))
        .sort((a, b) => b.delta - a.delta)[0];
      return { ...s, riseMarket: best.market, riseDelta: best.delta, riseRank: best.rank };
    })
    .sort((a, b) => b.riseDelta - a.riseDelta)
    .slice(0, 12);

  const artistCount = new Set(all.map((s) => s.artist)).size;

  /* 近一个月内进榜的歌：<=7 天为本周新进，8–30 天为仍在爬升 */
  const freshSongs = all
    .filter((s) => (s.inUs || s.inGb) && s.days != null && s.days <= 30)
    .sort((a, b) => a.days - b.days || a.bestRank - b.bestRank);

  const now = new Date();
  const cstDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now);
  const chartDate = chartData.us?.chartDate || chartData.gb?.chartDate || '';

  const snapshot = {
    date: cstDate,
    chartDate,
    fetchedAt: now.toISOString(),
    fetchedAtLocal: new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'medium',
    }).format(now),
    market: 'US / GB',
    sources: [
      { name: 'kworb.net · Spotify 日榜', desc: '美国 / 英国 / 全球三个市场的官方日榜镜像', url: 'https://kworb.net/spotify/' },
      { name: 'Spotify', desc: '榜单原始数据来源，页面播放链接直达 Spotify', url: 'https://open.spotify.com/' },
    ],
    stats: {
      chartCount: charts.length + albumMarkets.length,
      songCount: all.length,
      newCount: newSongs.length,
      newTodayCount: newSongs.filter((s) => s.isNewToday).length,
      freshCount: freshSongs.length,
      bothCount: bothMarkets.length,
      ukOnlyCount: ukOnly.length,
      usOnlyCount: usOnly.length,
      globalCount: all.filter((s) => s.inGlobal).length,
      artistCount,
      albumCount: albums.length,
      freshAlbumCount: freshAlbums.length,
      totalStreams: charts.reduce((s, c) => s + c.totalStreams, 0),
    },
    charts,
    albumCharts: albumMarkets,
    albums: albums.slice(0, 40),
    freshAlbums: freshAlbums.slice(0, 24),
    newSongs: newSongs.slice(0, 40),
    freshSongs: freshSongs.slice(0, 40),
    bothMarkets: bothMarkets.slice(0, 40),
    ukOnly: ukOnly.slice(0, 20),
    usOnly: usOnly.slice(0, 20),
    risers,
    warnings,
  };

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(path.join(DATA_DIR, `${cstDate}.json`), JSON.stringify(snapshot, null, 2), 'utf8');
  await writeFile(path.join(DATA_DIR, 'latest.json'), JSON.stringify(snapshot, null, 2), 'utf8');

  const historyFile = path.join(DATA_DIR, 'history.json');
  let history = [];
  if (existsSync(historyFile)) {
    try { history = JSON.parse(await readFile(historyFile, 'utf8')); } catch { history = []; }
  }
  history = history.filter((h) => h.date !== snapshot.date);
  history.push({
    date: snapshot.date,
    songCount: snapshot.stats.songCount,
    newCount: snapshot.stats.newCount,
    bothCount: snapshot.stats.bothCount,
    totalStreams: snapshot.stats.totalStreams,
  });
  history.sort((a, b) => a.date.localeCompare(b.date));
  await writeFile(historyFile, JSON.stringify(history.slice(-120), null, 2), 'utf8');

  console.log(`\n✓ 快照已写入 data/${cstDate}.json`);
  console.log(`  榜单 ${snapshot.stats.chartCount} 个 · 曲目 ${snapshot.stats.songCount} 首 · 新进榜 ${snapshot.stats.newCount} 首 · 双榜 ${snapshot.stats.bothCount} 首 · 新专辑 ${snapshot.stats.freshAlbumCount} 张`);
  if (warnings.length) console.log(`  ⚠ ${warnings.join('；')}`);
}

main().catch((err) => {
  console.error('抓取失败：', err);
  process.exit(1);
});
