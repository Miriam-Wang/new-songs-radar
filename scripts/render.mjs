/**
 * 每日新歌汇集（英美版）· 渲染层
 *
 * 读取 data/latest.json，产出 dist/index.html
 * 单文件、零外部依赖；图表全部在构建期生成为内联 SVG
 *
 * 运行：node scripts/render.mjs
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const DIST = path.join(ROOT, 'dist');

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const fmtInt = (n) => (Number(n) || 0).toLocaleString('en-US');

const fmtStreams = (n) => {
  const v = Number(n) || 0;
  if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿';
  if (v >= 1e4) return (v / 1e4).toFixed(1) + '万';
  return String(v);
};

const MARKET = {
  us: { label: 'US', full: '美国', cls: 'm-us' },
  gb: { label: 'UK', full: '英国', cls: 'm-gb' },
  global: { label: 'GL', full: '全球', cls: 'm-gl' },
};

const ageLabel = (d) => {
  if (d == null) return '';
  if (d <= 0) return '今日发行';
  if (d === 1) return '昨天发行';
  return `${d} 天前发行`;
};

const deltaBadge = (d) => {
  if (d == null) return '<span class="dl new">NEW</span>';
  if (d > 0) return `<span class="dl up">▲${d}</span>`;
  if (d < 0) return `<span class="dl down">▼${-d}</span>`;
  return '<span class="dl flat">—</span>';
};

/* ------------------------------------------------------------------ */
/* 图表：三个榜单总流量对比                                             */
/* ------------------------------------------------------------------ */

function chartCompareSVG(charts) {
  if (!charts.length) return '<p class="empty">暂无榜单数据</p>';
  const W = 720;
  const rowH = 46;
  const H = charts.length * rowH + 4;
  const max = Math.max(...charts.map((c) => c.totalStreams)) || 1;
  const labelW = 0;
  const barX = 150;
  const barW = 470;

  const rows = charts.map((c, i) => {
    const y = i * rowH;
    const w = Math.max(3, (c.totalStreams / max) * barW);
    const color = c.id === 'us' ? '#4d9fff' : c.id === 'gb' ? '#ff6b8a' : '#1fdf64';
    return `<g>
      <text x="0" y="${y + 16}" font-size="12.5" fill="#c8c8d4">${esc(c.label)}</text>
      <text x="${labelW}" y="${y + 30}" font-size="10" fill="#6b6b7b">${esc(c.enLabel)}</text>
      <rect x="${barX}" y="${y + 6}" width="${barW}" height="14" rx="3" fill="rgba(255,255,255,.045)"/>
      <rect x="${barX}" y="${y + 6}" width="${w.toFixed(1)}" height="14" rx="3" fill="${color}">
        <title>${esc(c.name)}：当日 ${fmtInt(c.totalStreams)} 次播放</title>
      </rect>
      <text x="${barX + barW + 10}" y="${y + 17}" font-size="11.5" fill="#8b8b9a" font-family="ui-monospace, monospace">${fmtStreams(c.totalStreams)}</text>
      <text x="${labelW}" y="${y + 43}" font-size="10" fill="#5a5a6a">共 ${c.songCount} 首</text>
    </g>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="三个市场当日流媒体总量对比">
    ${rows}
  </svg>`;
}

/* ------------------------------------------------------------------ */
/* 图表：美英排名对照（哑铃图）                                         */
/* ------------------------------------------------------------------ */

function dumbbellSVG(songs) {
  const rows = songs.slice(0, 10);
  if (!rows.length) return '<p class="empty">暂无同时进入两国榜单的歌曲</p>';

  const W = 720;
  const rowH = 34;
  const top = 26;
  const H = top + rows.length * rowH + 10;
  const axisX0 = 250;
  const axisX1 = 660;
  const maxRank = 200;
  const xOf = (r) => axisX0 + ((Math.min(r, maxRank) - 1) / (maxRank - 1)) * (axisX1 - axisX0);

  const grid = [1, 50, 100, 150, 200].map((tick) => {
    const x = xOf(tick);
    return `<g>
      <line x1="${x.toFixed(1)}" y1="${top - 12}" x2="${x.toFixed(1)}" y2="${H - 14}" stroke="rgba(255,255,255,.055)" stroke-width="1"/>
      <text x="${x.toFixed(1)}" y="${top - 18}" font-size="9.5" fill="#5a5a6a" text-anchor="middle">${tick}</text>
    </g>`;
  }).join('');

  const body = rows.map((s, i) => {
    const y = top + i * rowH + 12;
    const us = s.charts.us?.rank;
    const gb = s.charts.gb?.rank;
    const x1 = us ? xOf(us) : null;
    const x2 = gb ? xOf(gb) : null;
    const title = esc(s.title.length > 26 ? s.title.slice(0, 25) + '…' : s.title);
    const artist = esc(s.artist.length > 20 ? s.artist.slice(0, 19) + '…' : s.artist);

    return `<g>
      <text x="0" y="${y - 1}" font-size="11.5" fill="#dcdce6">${title}</text>
      <text x="0" y="${y + 12}" font-size="9.5" fill="#6b6b7b">${artist}</text>
      ${x1 != null && x2 != null ? `<line x1="${x1.toFixed(1)}" y1="${y + 2}" x2="${x2.toFixed(1)}" y2="${y + 2}" stroke="rgba(255,255,255,.18)" stroke-width="1.5"/>` : ''}
      ${x1 != null ? `<circle cx="${x1.toFixed(1)}" cy="${y + 2}" r="4" fill="#4d9fff"><title>美国 #${us}</title></circle>` : ''}
      ${x2 != null ? `<circle cx="${x2.toFixed(1)}" cy="${y + 2}" r="4" fill="#ff6b8a"><title>英国 #${gb}</title></circle>` : ''}
      <text x="${axisX1 + 14}" y="${y + 6}" font-size="10" fill="#6b6b7b" font-family="ui-monospace, monospace">${s.rankGap > 0 ? 'UK 高 ' + s.rankGap : s.rankGap < 0 ? 'US 高 ' + (-s.rankGap) : '持平'}</text>
    </g>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="美英双榜歌曲排名对照">
    ${grid}
    ${body}
  </svg>`;
}

/* ------------------------------------------------------------------ */
/* 组件                                                                */
/* ------------------------------------------------------------------ */

function albumCard(a) {
  const markets = a.markets.map((m) => `<i class="mk ${MARKET[m].cls}">${MARKET[m].label}</i>`).join('');
  const cover = a.cover
    ? `<img loading="lazy" src="${esc(a.cover)}" alt="" onerror="this.parentNode.classList.add('noimg');this.remove()">`
    : '';
  return `<a class="album" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">
    <span class="album-cover">${cover}<b>${esc((a.title || '?').slice(0, 1))}</b>
      <span class="album-age">${esc(ageLabel(a.ageDays))}</span>
    </span>
    <span class="album-title">${esc(a.title)}</span>
    <span class="album-artist">${esc(a.artist)}</span>
    <span class="album-meta">${markets}<em>${a.bestRank ? '#' + a.bestRank : ''}</em></span>
  </a>`;
}

function songRow(s, index) {
  const markets = ['us', 'gb', 'global']
    .filter((k) => s.charts[k])
    .map((k) => `<span class="badge ${MARKET[k].cls}">${MARKET[k].label}</span>`)
    .join('');

  const ranks = ['us', 'gb', 'global']
    .filter((k) => s.charts[k])
    .map((k) => `<span class="rk"><i class="${MARKET[k].cls}">${MARKET[k].label}</i>${s.charts[k].rank}</span>`)
    .join('');

  const best = Object.entries(s.charts).sort((a, b) => a[1].rank - b[1].rank)[0];
  const delta = best ? deltaBadge(best[1].delta) : '';
  const search = esc((s.title + ' ' + s.artist).toLowerCase());

  return `<li class="song" data-mk="${esc(Object.keys(s.charts).join(' '))}" data-k="${search}">
    <span class="idx">${String(index + 1).padStart(2, '0')}</span>
    <span class="meta">
      <a class="ttl" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>
      <span class="art">${esc(s.artist)}</span>
    </span>
    <span class="ranks">${ranks}</span>
    <span class="days">${s.days != null ? s.days + ' 天' : '—'}</span>
    <span class="peak">${s.peak != null ? '#' + s.peak : '—'}</span>
    <span class="delta">${delta}</span>
    <span class="rules">${markets}</span>
    <a class="play" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" aria-label="在 Spotify 播放 ${esc(s.title)}">播放</a>
  </li>`;
}

function riserRow(s, index) {
  return `<li class="riser">
    <span class="idx">${String(index + 1).padStart(2, '0')}</span>
    <span class="meta">
      <a class="ttl" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>
      <span class="art">${esc(s.artist)}</span>
    </span>
    <span class="badge ${MARKET[s.riseMarket].cls}">${MARKET[s.riseMarket].label} #${s.riseRank}</span>
    <span class="big-up">+${s.riseDelta}</span>
  </li>`;
}

function marketList(list, market) {
  return `<ul class="mlist">${list.slice(0, 8).map((s, i) => `
    <li>
      <span class="idx">${String(i + 1).padStart(2, '0')}</span>
      <span class="meta">
        <a class="ttl" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>
        <span class="art">${esc(s.artist)}</span>
      </span>
      <span class="rank-no">#${s.charts[market].rank}</span>
    </li>`).join('')}</ul>`;
}

/* ------------------------------------------------------------------ */
/* 样式                                                                */
/* ------------------------------------------------------------------ */

const CSS = `
*,*::before,*::after{box-sizing:border-box}
:root{
  --bg:#07070b; --panel:#0e0e14; --panel2:#14141c; --line:rgba(255,255,255,.075);
  --line2:rgba(255,255,255,.14); --text:#ededf2; --dim:#9a9aab; --dim2:#6b6b7b;
  --accent:#1fdf64; --us:#4d9fff; --gb:#ff6b8a; --gl:#1fdf64;
}
html{-webkit-text-size-adjust:100%}
body{
  margin:0; background:var(--bg); color:var(--text);
  font-family:"Inter","Helvetica Neue",-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  font-size:14px; line-height:1.55; -webkit-font-smoothing:antialiased; font-variant-numeric:tabular-nums;
  background-image:radial-gradient(880px 420px at 8% -6%,rgba(77,159,255,.11),transparent 62%),
                   radial-gradient(760px 380px at 96% 0%,rgba(255,107,138,.09),transparent 58%);
  background-repeat:no-repeat;
}
a{color:inherit;text-decoration:none}
.wrap{max-width:1180px;margin:0 auto;padding:0 26px}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}

.topbar{display:flex;align-items:center;justify-content:space-between;padding:20px 0;border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:11px}
.logo{width:26px;height:26px;border-radius:7px;background:linear-gradient(135deg,#1fdf64,#0b8f45);display:grid;place-items:center;font-size:13px;color:#04140a;font-weight:700}
.brand h1{font-size:15px;margin:0;letter-spacing:.02em;font-weight:600}
.brand small{display:block;font-size:10px;letter-spacing:.22em;color:var(--dim2);font-weight:500;margin-top:1px}
.topmeta{display:flex;gap:18px;font-size:11.5px;color:var(--dim2);align-items:center}
.topmeta b{color:var(--dim);font-weight:500}
.mk-chip{font-size:10px;letter-spacing:.08em;padding:3px 8px;border-radius:5px;border:1px solid var(--line2);color:var(--dim)}

.hero{padding:42px 0 6px}
.hero .kicker{font-size:11px;letter-spacing:.24em;color:var(--accent);margin-bottom:14px}
.hero h2{font-size:40px;line-height:1.14;margin:0 0 14px;letter-spacing:-.025em;font-weight:600}
.hero h2 span{color:var(--dim2);font-weight:400}
.hero p{margin:0;color:var(--dim);max-width:660px;font-size:13.5px}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;background:var(--line);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-top:32px}
.kpi{background:var(--panel);padding:20px 20px 18px}
.kpi .n{font-size:30px;font-weight:600;letter-spacing:-.02em;line-height:1.1}
.kpi .n em{font-size:13px;color:var(--dim2);font-style:normal;margin-left:3px;font-weight:400}
.kpi .l{font-size:11.5px;color:var(--dim2);margin-top:6px;letter-spacing:.04em}
.kpi.hl .n{color:var(--accent)}

section{margin:56px 0}
.sec-head{display:flex;align-items:baseline;gap:14px;padding-bottom:13px;border-bottom:1px solid var(--line);margin-bottom:20px}
.sec-num{font-size:10.5px;letter-spacing:.18em;color:var(--accent);font-family:ui-monospace,monospace}
.sec-head h3{font-size:18px;margin:0;font-weight:600;letter-spacing:-.01em}
.sec-head .sub{margin-left:auto;font-size:11.5px;color:var(--dim2)}

.panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:20px}
.panel-h{font-size:11.5px;color:var(--dim2);letter-spacing:.1em;margin-bottom:16px;display:flex;justify-content:space-between}
.grid-2{display:grid;grid-template-columns:1.1fr 1fr;gap:20px;align-items:start}

.gcards{display:grid;gap:10px}
.gcard{background:var(--panel2);border:1px solid var(--line);border-radius:9px;padding:13px 14px}
.gcard-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
.gcard-name{font-size:13px;font-weight:500;display:flex;align-items:center;gap:7px}
.gcard-count{font-size:17px;font-weight:600;color:var(--accent);white-space:nowrap}
.gcard-count i{font-size:10.5px;color:var(--dim2);font-style:normal;margin-left:2px;font-weight:400}
.gcard-foot{font-size:10.5px;color:var(--dim2);margin-top:5px}
.dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--dim2)}
/* 专辑网格 */
.albums{display:grid;grid-template-columns:repeat(6,1fr);gap:16px 14px}
.album{display:grid;gap:6px;min-width:0}
.album-cover{position:relative;display:block;aspect-ratio:1;border-radius:9px;overflow:hidden;background:linear-gradient(135deg,#1a2433,#2a1c2e);border:1px solid var(--line);transition:transform .18s ease,border-color .18s}
.album-cover img{width:100%;height:100%;object-fit:cover;display:block}
.album-cover b{position:absolute;inset:0;display:grid;place-items:center;font-size:22px;color:rgba(255,255,255,.4);font-weight:500}
.album-cover:not(.noimg) b{display:none}
.album:hover .album-cover{transform:translateY(-3px);border-color:var(--line2)}
.album-age{position:absolute;left:6px;top:6px;font-size:9px;letter-spacing:.02em;padding:2px 5px;border-radius:4px;background:rgba(6,6,10,.82);color:#d8d8e4;border:1px solid rgba(255,255,255,.12)}
.album-title{font-size:12px;line-height:1.35;font-weight:500;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.album-artist{font-size:10.5px;color:var(--dim2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.album-meta{display:flex;align-items:center;gap:3px;margin-top:1px}
.album-meta i{font-style:normal;font-size:8.5px;padding:1px 4px;border-radius:3px;letter-spacing:.04em}
.album-meta em{font-style:normal;font-size:9.5px;color:var(--dim2);margin-left:auto;font-family:ui-monospace,monospace}
.mk.m-us,.m-us.badge{color:#8ec5ff;background:rgba(77,159,255,.14);border:1px solid rgba(77,159,255,.24)}
.mk.m-gb,.m-gb.badge{color:#ffa3b6;background:rgba(255,107,138,.14);border:1px solid rgba(255,107,138,.24)}
.mk.m-gl,.m-gl.badge{color:#7ff0a8;background:rgba(31,223,100,.13);border:1px solid rgba(31,223,100,.22)}

/* 歌曲列表 */
.toolbar{display:flex;gap:10px;align-items:center;margin-bottom:12px;flex-wrap:wrap}
.tabs{display:flex;gap:2px;background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:3px}
.tabs button{background:none;border:0;color:var(--dim);font:inherit;font-size:12px;padding:6px 13px;border-radius:7px;cursor:pointer;transition:.15s}
.tabs button:hover{color:var(--text)}
.tabs button.on{background:rgba(31,223,100,.13);color:var(--accent)}
.search{margin-left:auto;position:relative}
.search input{background:var(--panel);border:1px solid var(--line);border-radius:9px;color:var(--text);font:inherit;font-size:12.5px;padding:8px 12px 8px 30px;width:210px;outline:none;transition:.15s}
.search input:focus{border-color:rgba(31,223,100,.45)}
.search::before{content:"⌕";position:absolute;left:10px;top:7px;color:var(--dim2);font-size:13px}

.songlist{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}
.song{display:grid;grid-template-columns:28px minmax(0,1fr) 148px 48px 40px 44px 80px 46px;gap:12px;align-items:center;padding:10px 8px;border-bottom:1px solid var(--line);transition:background .12s}
.song:hover{background:rgba(255,255,255,.028)}
.idx{font-size:10.5px;color:var(--dim2);font-family:ui-monospace,monospace}
.meta{display:grid;min-width:0;gap:1px}
.ttl{font-size:13.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ttl:hover{color:var(--accent)}
.art{font-size:11.5px;color:var(--dim2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ranks{display:flex;gap:8px;font-size:11px;color:var(--dim)}
.rk{display:flex;align-items:center;gap:3px;font-family:ui-monospace,monospace}
.rk i{font-style:normal;font-size:8.5px;color:var(--dim2);letter-spacing:.04em}
.days,.peak{font-size:10.5px;color:var(--dim2);font-family:ui-monospace,monospace}
.delta{text-align:left}
.dl{font-size:10px;font-family:ui-monospace,monospace}
.dl.up{color:#37d67a}
.dl.down{color:#ff7a90}
.dl.flat{color:var(--dim2)}
.dl.new{color:#ffd166;font-size:9px;letter-spacing:.06em}
.rules{display:flex;gap:3px}
.badge{font-size:9px;padding:2px 5px;border-radius:3px;letter-spacing:.04em;white-space:nowrap}
.play{font-size:10.5px;color:var(--dim);border:1px solid var(--line2);border-radius:6px;padding:4px 0;text-align:center;transition:.15s}
.play:hover{border-color:rgba(31,223,100,.5);color:var(--accent);background:rgba(31,223,100,.07)}
.hidden{display:none!important}
.empty{padding:36px;text-align:center;color:var(--dim2);font-size:12.5px;border:1px dashed var(--line);border-radius:10px}

/* 上升榜 & 市场列表 */
.riser-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 28px}
.risers,.mlist{list-style:none;margin:0;padding:0}
.riser,.mlist li{display:grid;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--line)}
.riser{grid-template-columns:24px minmax(0,1fr) 62px 46px}
.mlist li{grid-template-columns:24px minmax(0,1fr) 40px}
.rank-no{font-size:11px;color:var(--dim2);font-family:ui-monospace,monospace;text-align:right}
.big-up{font-size:12px;color:#37d67a;font-family:ui-monospace,monospace;text-align:right}
.mlist-head{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dim);margin-bottom:8px}
.mlist-head .dot{width:6px;height:6px;border-radius:50%}

footer{margin-top:56px;border-top:1px solid var(--line);padding:26px 0 44px;color:var(--dim2);font-size:11.5px}
.fgrid{display:grid;grid-template-columns:1.5fr 1fr;gap:34px}
footer h4{font-size:11px;letter-spacing:.14em;color:var(--dim);margin:0 0 10px;font-weight:500}
footer p{margin:0 0 6px;line-height:1.75}
footer .src{display:flex;gap:16px;flex-wrap:wrap;margin-top:8px}
footer .src a{color:var(--dim);border-bottom:1px solid var(--line2)}
footer .src a:hover{color:var(--accent)}
.fnote{margin-top:20px;padding-top:16px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;font-size:10.5px}
.warns{color:#e0a35a}

@media(max-width:1000px){
  .albums{grid-template-columns:repeat(4,1fr)}
  .grid-2{grid-template-columns:1fr}
}
@media(max-width:720px){
  .kpis{grid-template-columns:repeat(2,1fr)}
  .hero h2{font-size:28px}
  .albums{grid-template-columns:repeat(3,1fr)}
  .song{grid-template-columns:22px minmax(0,1fr) 76px 40px}
  .days,.peak,.delta,.rules,.play{display:none}
  .riser-grid{grid-template-columns:1fr}
  .fgrid{grid-template-columns:1fr}
  .topmeta{display:none}
}
`;

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

function page(data) {
  const s = data.stats;
  const [y, m, d] = data.date.split('-');
  const week = ['日', '一', '二', '三', '四', '五', '六'][new Date(`${data.date}T00:00:00+08:00`).getDay()];

  const gapSongs = [...data.bothMarkets]
    .filter((x) => x.rankGap != null && Math.abs(x.rankGap) >= 6)
    .sort((a, b) => Math.abs(b.rankGap) - Math.abs(a.rankGap));

  const freshAlbums = data.freshAlbums.length ? data.freshAlbums : data.albums.slice(0, 18);
  const newWeek = data.freshSongs.filter((x) => (x.days ?? 99) <= 7);
  const climbing = data.freshSongs.filter((x) => (x.days ?? 99) > 7);
  const usOnlyNew = data.freshSongs.filter((x) => x.charts.us && !x.charts.gb);
  const gbOnlyNew = data.freshSongs.filter((x) => x.charts.gb && !x.charts.us);
  const bothNew = data.freshSongs.filter((x) => x.charts.us && x.charts.gb);

  const rowsAll = [...newWeek, ...climbing];

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>英美新歌雷达 · ${esc(data.date)} | 新专辑与榜单新进</title>
<meta name="description" content="每周汇总美国与英国市场的新专辑与 Spotify 榜单新进歌曲，${esc(data.date)} 新专辑 ${s.freshAlbumCount} 张、新进榜 ${s.newCount} 首。">
<style>${CSS}</style>
</head>
<body>

<div class="wrap">
  <div class="topbar">
    <div class="brand">
      <span class="logo">♪</span>
      <div>
        <h1>新歌雷达</h1>
        <small>NEW SONG RADAR · US / UK</small>
      </div>
    </div>
    <div class="topmeta">
      <span class="mk-chip">US</span><span class="mk-chip">UK</span>
      <span>榜单日期 <b class="mono">${esc(data.chartDate)}</b></span>
      <span>抓取于 <b class="mono">${esc(data.fetchedAtLocal)}</b></span>
    </div>
  </div>

  <div class="hero">
    <div class="kicker">英美新歌汇集 · ${esc(data.date.replace(/-/g, '.'))}</div>
    <h2>${esc(y)} 年 ${esc(Number(m))} 月 ${esc(Number(d))} 日<span>　星期${week}</span><br>本周新专辑 ${s.freshAlbumCount} 张<span>，新进榜 ${s.newCount} 首</span></h2>
    <p>只看美国与英国市场。专辑来自 iTunes 美英专辑榜（按发行日期筛出近两周），歌曲来自 Spotify 日榜镜像的美国、英国、全球三个榜单，按在榜天数识别新进歌曲。</p>

    <div class="kpis">
      <div class="kpi hl"><div class="n">${s.freshAlbumCount}<em>张</em></div><div class="l">近两周新专辑</div></div>
      <div class="kpi"><div class="n">${s.newCount}<em>首</em></div><div class="l">本周新进榜</div></div>
      <div class="kpi"><div class="n">${s.bothCount}<em>首</em></div><div class="l">美英同时上榜</div></div>
      <div class="kpi"><div class="n">${s.ukOnlyCount}<em>首</em></div><div class="l">只在英国上榜</div></div>
    </div>
  </div>

  <section>
    <div class="sec-head">
      <span class="sec-num">01</span>
      <h3>新专辑速递</h3>
      <span class="sub">按发行日期排序 · 点击跳转 Apple Music</span>
    </div>
    <div class="albums">
      ${freshAlbums.map(albumCard).join('')}
    </div>
  </section>

  <section>
    <div class="sec-head">
      <span class="sec-num">02</span>
      <h3>榜单全景</h3>
      <span class="sub">当日流媒体总量 · 三个市场同口径</span>
    </div>
    <div class="grid-2">
      <div class="panel">
        <div class="panel-h"><span>各市场当日播放量</span><span>Spotify 日榜</span></div>
        ${chartCompareSVG(data.charts)}
      </div>
      <div class="panel">
        <div class="panel-h"><span>专辑榜规模</span><span>iTunes</span></div>
        <div class="gcards">
          ${data.albumCharts.map((c) => `
            <div class="gcard">
              <div class="gcard-top">
                <span class="gcard-name"><i class="dot ${MARKET[c.id] ? MARKET[c.id].cls : ''}"></i>${esc(c.name)}</span>
                <span class="gcard-count">${c.albumCount}<i>张</i></span>
              </div>
              <div class="gcard-foot">榜单入口 · music.apple.com/${esc(c.id)}</div>
            </div>`).join('')}
          <div class="gcard">
            <div class="gcard-top">
              <span class="gcard-name">跨市场专辑</span>
              <span class="gcard-count">${data.albums.filter((a) => a.markets.length > 1).length}<i>张</i></span>
            </div>
            <div class="gcard-foot">美英两国专辑榜同时在榜</div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section>
    <div class="sec-head">
      <span class="sec-num">03</span>
      <h3>榜单新进</h3>
      <span class="sub">在榜 ≤ 7 天为新进 · 8–30 天为仍在爬升 · 共 ${data.freshSongs.length} 首</span>
    </div>

    <div class="toolbar">
      <div class="tabs" id="tabs">
        <button class="on" data-f="all">全部 ${rowsAll.length}</button>
        <button data-f="us">美国 ${usOnlyNew.length + bothNew.length}</button>
        <button data-f="gb">英国 ${gbOnlyNew.length + bothNew.length}</button>
        <button data-f="both">美英都在 ${bothNew.length}</button>
      </div>
      <label class="search"><input id="q" type="search" placeholder="搜索歌名 / 歌手"></label>
    </div>

    <ul class="songlist" id="list">${rowsAll.map(songRow).join('')}</ul>
    <p class="empty hidden" id="nores">没有匹配的歌曲</p>
  </section>

  <section>
    <div class="sec-head">
      <span class="sec-num">04</span>
      <h3>美英排名差</h3>
      <span class="sub">同一首歌在两国榜单的位置差距 · 蓝点美国 / 粉点英国</span>
    </div>
    <div class="panel">
      ${dumbbellSVG(gapSongs)}
    </div>
  </section>

  <section>
    <div class="sec-head">
      <span class="sec-num">05</span>
      <h3>上升与地域差异</h3>
      <span class="sub">左侧：当日名次涨幅最大 · 右侧：只在单一市场上榜</span>
    </div>
    <div class="riser-grid">
      <div class="panel">
        <div class="panel-h"><span>上升最快</span><span>较昨日</span></div>
        <ul class="risers">${data.risers.slice(0, 8).map(riserRow).join('')}</ul>
      </div>
      <div>
        <div class="panel" style="margin-bottom:14px">
          <div class="panel-h"><span>只在英国上榜</span><span>${data.stats.ukOnlyCount} 首</span></div>
          <div class="mlist-head"><span class="dot" style="background:#ff6b8a"></span>英国独有 · 美国榜上没有</div>
          ${marketList(data.ukOnly, 'gb')}
        </div>
        <div class="panel">
          <div class="panel-h"><span>只在美国上榜</span><span>${data.stats.usOnlyCount} 首</span></div>
          <div class="mlist-head"><span class="dot" style="background:#4d9fff"></span>美国独有 · 英国榜上没有</div>
          ${marketList(data.usOnly, 'us')}
        </div>
      </div>
    </div>
  </section>

  <footer>
    <div class="fgrid">
      <div>
        <h4>数据说明</h4>
        <p>歌曲数据来自 kworb.net 对 Spotify 官方日榜的镜像（美国 / 英国 / 全球各 200 位），字段含名次、涨跌、在榜天数、峰值与当日播放量；专辑数据来自 iTunes 美英专辑榜，含发行日期与封面。</p>
        <p>「新进榜」指在榜天数 ≤ 7 天的歌曲，含重新进榜的旧作（如再版、纪念版），可用榜单排名与发行信息自行判断。「美英排名差」只统计同时进入两国榜单的歌曲。</p>
        <div class="src">
          ${data.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.name)}</a>`).join('')}
        </div>
      </div>
      <div>
        <h4>抓取信息</h4>
        <p>榜单日期：<span class="mono">${esc(data.chartDate)}</span>（Spotify 日榜）</p>
        <p>页面生成：<span class="mono">${esc(data.fetchedAtLocal)}</span></p>
        <p>抓取时间：<span class="mono">${esc(data.fetchedAt)}</span>（UTC）</p>
        <p>更新节奏：每周五 <span class="mono">00:00</span>（北京时间）</p>
        <p>统计范围：${s.chartCount} 个榜单 / ${s.songCount} 首在榜曲目 / ${s.albumCount} 张专辑</p>
      </div>
    </div>
    <div class="fnote">
      <span>数据抓取于 ${esc(data.fetchedAtLocal)} · 内容仅用于个人学习与作品展示，音乐版权归各平台与版权方所有</span>
      ${data.warnings && data.warnings.length ? `<span class="warns">⚠ ${esc(data.warnings.join('；'))}</span>` : '<span>本次抓取全部成功</span>'}
    </div>
  </footer>
</div>

<script>
(function(){
  var list = document.getElementById('list');
  var rows = Array.prototype.slice.call(list.children);
  var tabs = document.getElementById('tabs');
  var q = document.getElementById('q');
  var nores = document.getElementById('nores');
  var filter = 'all';

  function apply(){
    var kw = (q.value || '').trim().toLowerCase();
    var shown = 0;
    rows.forEach(function(r){
      var mk = r.dataset.mk || '';
      var okTab = filter === 'all' ? true
        : filter === 'both' ? mk.indexOf('us') > -1 && mk.indexOf('gb') > -1
        : mk.indexOf(filter) > -1;
      var okKw = !kw || (r.dataset.k || '').indexOf(kw) > -1;
      var vis = okTab && okKw;
      r.classList.toggle('hidden', !vis);
      if (vis) shown++;
    });
    nores.classList.toggle('hidden', shown > 0);
  }

  tabs.addEventListener('click', function(e){
    var b = e.target.closest('button');
    if (!b) return;
    [].forEach.call(tabs.children, function(x){ x.classList.toggle('on', x === b); });
    filter = b.dataset.f;
    apply();
  });

  q.addEventListener('input', apply);
})();
</script>
</body>
</html>`;
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  const file = path.join(DATA, 'latest.json');
  if (!existsSync(file)) {
    console.error('未找到 data/latest.json，请先运行 node scripts/fetch.mjs');
    process.exit(1);
  }
  const data = JSON.parse(await readFile(file, 'utf8'));
  if (!data.albums) {
    console.error('快照缺少 albums 字段，请重新运行 scripts/fetch.mjs');
    process.exit(1);
  }
  await mkdir(DIST, { recursive: true });
  const out = path.join(DIST, 'index.html');
  await writeFile(out, page(data), 'utf8');
  console.log(`✓ 已生成 ${out}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
