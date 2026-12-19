// يجلب برنامج المسجد + الأخبار، يترجمها إلى العربية، يقارنها بالنسخة السابقة، ويرسل تنبيه تيليغرام.
// Scrapes the Mosquée du Mirail weekly programme + news, translates to Arabic,
// diffs against the previous run and sends a Telegram alert.
import * as cheerio from 'cheerio';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';

const SITE = 'https://www.mosquee-mirail-toulouse.fr';
const PROGRAM_URL = `${SITE}/programme-de-la-semaine/`;
const FEED_URL = `${SITE}/feed/`; // WordPress RSS → announcements
const OUT = 'public/data/events.json';
const CACHE_FILE = 'data/translations.json';
const env = process.env;
const [owner, repo] = (env.GITHUB_REPOSITORY || '').split('/');
const APP_URL = env.APP_URL || (repo ? `https://${owner}.github.io/${repo}/` : '');

const DAYS = { lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6, dimanche: 7 };
const DAY_AR = ['', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'];
const PRAYER = { fajr: 'الفجر', dohr: 'الظهر', dhor: 'الظهر', dhuhr: 'الظهر', zuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', icha: 'العشاء', isha: 'العشاء' };

/* ───────── helpers ───────── */
const readJson = async (f, d) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return d; } };
const writeJson = async (f, v) => { await fs.mkdir(f.replace(/\/[^/]+$/, ''), { recursive: true }); await fs.writeFile(f, JSON.stringify(v, null, 2) + '\n'); };
const norm = s => s.replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
const slug = s => s.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const sha = o => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 10);
const plain = h => cheerio.load(`<p>${h}</p>`)('p').text();
const trunc = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);

async function fetchText(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; MosqueProgramBot/1.0)', 'accept-language': 'fr' }, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.text();
}

/* ───────── الترجمة / translation ─────────
   1) cache (data/translations.json, pre-seeded with the known programme)
   2) Claude API if ANTHROPIC_API_KEY is set (best Arabic, costs fractions of a cent)
   3) MyMemory free API (no key)
   4) original French text (never blocks the run) */
const cache = await readJson(CACHE_FILE, {});

async function viaClaude(text) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-haiku-5-5', max_tokens: 600,
      system: 'Translate this French text from a mosque website into clear Modern Standard Arabic, using standard Islamic terminology (e.g. tajwid → التجويد, dogme → العقيدة, tafsir → التفسير). Output only the translation.',
      messages: [{ role: 'user', content: text }],
    }),
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}`);
  return (await r.json()).content?.[0]?.text?.trim() || null;
}

async function viaMyMemory(text) {
  const u = new URL('https://api.mymemory.translated.net/get');
  u.search = new URLSearchParams({ q: text.slice(0, 480), langpair: 'fr|ar', ...(env.MYMEMORY_EMAIL && { de: env.MYMEMORY_EMAIL }) });
  const j = await (await fetch(u, { signal: AbortSignal.timeout(15000) })).json();
  const t = j?.responseData?.translatedText;
  return Number(j?.responseStatus) === 200 && t && !/MYMEMORY WARNING/i.test(t) ? t : null;
}

async function ar(fr) {
  if (!fr) return '';
  const k = norm(fr);
  if (cache[k]) return cache[k];
  let t = null;
  try { t = env.ANTHROPIC_API_KEY ? await viaClaude(k) : await viaMyMemory(k); } catch (e) { console.warn('translate:', e.message); }
  if (t) return (cache[k] = t);
  return k;
}

// Times are relative to prayers ("entre maghrib et Icha"), so a small rule-based translator is exact.
const prayer = w => PRAYER[w.toLowerCase()] || w;
const clause = s => norm(s)
  .replace(/entre\s+(?:le\s+)?(\w+)\s+et\s+(?:le\s+)?(\w+)/gi, (_, a, b) => `بين ${prayer(a)} و${prayer(b)}`)
  .replace(/apr[eè]s\s+(?:la\s+)?(?:pri[eè]re\s+(?:de\s+)?)?(\w+)/gi, (_, a) => `بعد ${prayer(a)}`)
  .replace(/avant\s+(?:la\s+)?(?:pri[eè]re\s+(?:de\s+)?)?(\w+)/gi, (_, a) => `قبل ${prayer(a)}`);

async function timeAr(fr) {
  if (!fr) return null;
  if (/r[eé]seaux sociaux/i.test(fr)) return { all: 'المواعيد والمواضيع تُعلن عبر صفحات المسجد على مواقع التواصل' };
  const fix = async s => { const t = clause(s); return /[A-Za-z]/.test(t) ? ar(s) : t; };
  const m = norm(fr).match(/heure d'hiver\s*:\s*(.+?)\s*\|\s*heure d'[eé]t[eé]\s*:\s*(.+)/i);
  return m ? { winter: await fix(m[1]), summer: await fix(m[2]) } : { all: await fix(fr) };
}

/* ───────── البرنامج الأسبوعي / weekly programme ─────────
   Does not depend on CSS class names: walks the page in document order.
   Pattern: [weekday label] → <h2> title → <p> description → <p> time. */
function parseProgram(html) {
  const $ = cheerio.load(html);
  $('script, style, noscript, header, footer, nav, #main-header, #main-footer, #top-header').remove();
  const clean = s => s.replace(/\s+/g, ' ').trim();
  const items = [];
  let day = null, cur = null;
  $('*').each((_, el) => {
    const $el = $(el), tag = el.tagName, text = clean($el.text());
    if (!$el.children().length && DAYS[text.toLowerCase()]) { day = DAYS[text.toLowerCase()]; cur = null; return; }
    if (/^h[1-4]$/.test(tag)) {
      cur = day && tag === 'h2' && !/newsletter|inscrivez|foire|question/i.test(text) ? { day, title: text, lines: [] } : null;
      if (cur) items.push(cur);
      day = null;
      return;
    }
    if (cur && tag === 'p' && cur.lines.length < 3 && text
      && !/^[—–\-:\s]*$/.test(text) && !/prochaine pri[eè]re/i.test(text)
      && !/^(fajr|shuruk|chorouq|dohr|dhor|asr|maghrib|icha|isha)\s*[\d:—–\-\s]*$/i.test(text)) cur.lines.push(text);
  });
  if (items.length < 3) throw new Error('بنية صفحة البرنامج تغيّرت (أقل من 3 أنشطة) — راجع parseProgram()');
  return items.map(({ day, title, lines }) => {
    const timeFr = lines.find(l => /heure d.(hiver|[eé]t[eé])|entre .+ et |apr[eè]s |avant |r[eé]seaux sociaux|horaire/i.test(l)) || '';
    const descFr = lines.filter(l => l !== timeFr).join(' ');
    return {
      day,
      titleFr: norm(title.replace(/\(\s*(live|en direct)\s*\)/i, '')),
      descFr: norm(descFr), timeFr: norm(timeFr),
      live: /\(\s*live\s*\)|\blive\b|en direct/i.test(`${title} ${descFr}`),
      catText: `${title} ${descFr}`,
    };
  });
}

function categorize(t) {
  if (/coran|qur|tajw|tafsir|hifz|m[eé]moris|psalmod|r[eé]citation/i.test(t)) return 'quran';
  if (/conf[eé]rence|expos[eé]|[eé]mission|\blive\b|s[eé]minaire|causerie|webinaire/i.test(t)) return 'lecture';
  return 'lesson';
}

async function buildEvents(html) {
  const out = [];
  for (const r of parseProgram(html)) {
    const e = {
      id: `${r.day}-${slug(r.titleFr)}`, day: r.day, category: categorize(r.catText), live: r.live,
      title_fr: r.titleFr, desc_fr: r.descFr, time_fr: r.timeFr,
      title_ar: await ar(r.titleFr), desc_ar: await ar(r.descFr), time: await timeAr(r.timeFr),
    };
    e.hash = sha([e.desc_fr, e.time_fr, e.live]);
    out.push(e);
  }
  return out;
}

/* ───────── الإعلانات / announcements (WordPress RSS) ───────── */
async function scrapeNews() {
  const $ = cheerio.load(await fetchText(FEED_URL), { xmlMode: true });
  const out = [];
  for (const it of $('item').slice(0, 8).toArray()) {
    const g = s => $(it).find(s).first().text().trim();
    const body = cheerio.load(`<div>${g('description')}</div>`);
    const summaryFr = trunc(norm((body('p').first().text() || body('div').text()).replace(/\s*\[(…|\.\.\.)\]\s*/g, ' ')), 220);
    const titleFr = norm(plain(g('title')));
    const k = slug(g('category'));
    const url = g('link') || g('guid');
    out.push({
      id: url, url, date: new Date(g('pubDate')).toISOString(),
      category: k.startsWith('conf') ? 'lecture' : 'announce',
      tag_ar: k.startsWith('conf') ? 'محاضرة' : k.startsWith('ev') ? 'فعالية' : 'خبر',
      title_fr: titleFr, summary_fr: summaryFr,
      title_ar: await ar(titleFr), summary_ar: await ar(summaryFr),
    });
  }
  return out;
}

/* ───────── تيليغرام / Telegram ───────── */
async function telegram(text) {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = env;
  if (!token || !chat) return console.log('[Telegram غير مُعدّ] الرسالة كانت:\n' + text);
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  if (!r.ok) console.warn('Telegram error:', await r.text());
}

const timeLine = e => {
  const t = e.time;
  if (!t) return '';
  return ` (${esc(t.all ?? (t.winter === t.summer ? t.winter : `شتاءً: ${t.winter} — صيفاً: ${t.summer}`))})`;
};
const item = e => `• <b>${DAY_AR[e.day]}</b>: ${esc(e.title_ar)}${timeLine(e)}`;
const appLink = () => (APP_URL ? `📲 <a href="${esc(APP_URL)}">افتح التطبيق</a>` : '');

function message({ added, changed, removed, fresh }) {
  const p = ['🕌 <b>تحديث في برنامج مسجد الميراي – تولوز</b>'];
  if (added.length) p.push('➕ <b>نشاط جديد</b>\n' + added.map(item).join('\n'));
  if (changed.length) p.push('✏️ <b>نشاط تغيّرت تفاصيله</b>\n' + changed.map(item).join('\n'));
  if (removed.length) p.push('🗑 <b>نشاط أُزيل من البرنامج</b>\n' + removed.map(item).join('\n'));
  if (fresh.length) p.push('📢 <b>إعلان جديد</b>\n' + fresh.map(n => `• <a href="${esc(n.url)}">${esc(n.title_ar)}</a>`).join('\n'));
  p.push(appLink());
  return p.filter(Boolean).join('\n\n');
}

/* ───────── main ───────── */
const prev = await readJson(OUT, null);
const first = !prev;
const now = new Date().toISOString();

const html = env.PROGRAM_HTML_FILE ? await fs.readFile(env.PROGRAM_HTML_FILE, 'utf8') : await fetchText(PROGRAM_URL);
const events = await buildEvents(html);
const news = await scrapeNews().catch(e => (console.warn('الإعلانات تخطّيناها:', e.message), prev?.news ?? []));

// carry timestamps over so the app can highlight what is new / changed
const old = new Map((prev?.events ?? []).map(e => [e.id, e]));
const oldNews = new Map((prev?.news ?? []).map(n => [n.id, n]));
for (const e of events) {
  const p = old.get(e.id);
  e.firstSeen = p ? p.firstSeen ?? null : first ? null : now; // first run: don't flag everything as "new"
  e.changedAt = p ? (p.hash !== e.hash ? now : p.changedAt ?? null) : null;
}
for (const n of news) n.firstSeen = oldNews.has(n.id) ? oldNews.get(n.id).firstSeen ?? null : first ? null : now;

const added = events.filter(e => !old.has(e.id));
const changed = events.filter(e => old.has(e.id) && old.get(e.id).hash !== e.hash);
const removed = [...old.values()].filter(p => !events.some(e => e.id === p.id));
const fresh = news.filter(n => !oldNews.has(n.id));

if (first) await telegram('✅ <b>تم تفعيل التنبيهات</b>\nسأُعلمك هنا كلما تغيّر برنامج مسجد الميراي أو نُشر إعلان جديد.\n\n' + appLink());
else if (added.length || changed.length || removed.length || fresh.length) await telegram(message({ added, changed, removed, fresh }));

const same = prev && JSON.stringify([prev.events, prev.news]) === JSON.stringify([events, news]);
await writeJson(OUT, { source: PROGRAM_URL, checkedAt: now, updatedAt: same ? prev.updatedAt : now, events, news });
await writeJson(CACHE_FILE, cache);
if (!same && env.GITHUB_OUTPUT) await fs.appendFile(env.GITHUB_OUTPUT, 'changed=true\n');
console.log(`✔ ${events.length} أنشطة، ${news.length} إعلانات | جديد ${added.length}، معدّل ${changed.length}، محذوف ${removed.length}، إعلانات جديدة ${fresh.length}`);
