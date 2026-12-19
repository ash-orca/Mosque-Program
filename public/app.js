'use strict';
const $ = s => document.querySelector(s);
const DAYS = ['', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'];
const CATS = { lecture: 'محاضرات', quran: 'حلقات قرآن', lesson: 'دروس وتعاليم', announce: 'إعلانات عامة' };
const TZ = 'Europe/Paris'; // the mosque's time zone, whatever the phone says
const CLOCK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const fmt = o => new Intl.DateTimeFormat('ar-u-nu-latn', { timeZone: TZ, ...o });
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let data = null, filter = 'all', loadedAt = 0;

const parisDay = () => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  .indexOf(new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: TZ }).format(new Date())) + 1;

// EU summer time: last Sunday of March → last Sunday of October (01:00 UTC)
function isSummerTime(ts = Date.now()) {
  const y = new Date(ts).getUTCFullYear();
  const lastSun = m => { const d = new Date(Date.UTC(y, m + 1, 0)); return Date.UTC(y, m, d.getUTCDate() - d.getUTCDay(), 1); };
  return ts >= lastSun(2) && ts < lastSun(9);
}
const timeText = e => { const t = e.time; return !t ? '' : (t.all ?? (isSummerTime() ? t.summer : t.winter) ?? ''); };
const recent = iso => iso && Date.now() - Date.parse(iso) < 7 * 864e5;
const isFresh = x => recent(x.firstSeen) || recent(x.changedAt);
const badges = x => [
  x.live && '<span class="badge live">● بث مباشر</span>',
  recent(x.firstSeen) && '<span class="badge new">جديد</span>',
  !recent(x.firstSeen) && recent(x.changedAt) && '<span class="badge chg">تم التعديل</span>',
].filter(Boolean).join('');

const eventCard = e => `<article class="card ${e.category}${isFresh(e) ? ' fresh' : ''}">
  <div class="meta"><span class="cat">${CATS[e.category] || ''}</span>${badges(e)}</div>
  <h3>${esc(e.title_ar)}</h3>
  ${timeText(e) ? `<p class="time">${CLOCK}${esc(timeText(e))}</p>` : ''}
  ${e.desc_ar ? `<p class="desc">${esc(e.desc_ar)}</p>` : ''}
</article>`;

const newsCard = n => `<a class="card news ${n.category}${isFresh(n) ? ' fresh' : ''}" href="${esc(n.url)}" target="_blank" rel="noopener">
  <div class="meta"><span class="cat">${esc(n.tag_ar)}</span><span class="date-s">${fmt({ day: 'numeric', month: 'long' }).format(new Date(n.date))}</span>${badges(n)}</div>
  <h3>${esc(n.title_ar)}</h3>
  <p class="desc">${esc(n.summary_ar)}</p>
  <span class="more">اقرأ المقال الأصلي (بالفرنسية)</span>
</a>`;

function nextUp(events, today) {
  for (let i = 1; i <= 7; i++) {
    const d = (today - 1 + i) % 7 + 1, f = events.filter(e => e.day === d);
    if (f.length) return `<p class="empty">لا توجد دروس مجدولة اليوم.<br>التالي: <b>${DAYS[d]}</b> — ${esc(f[0].title_ar)}</p>`;
  }
  return '<p class="empty">لا توجد أنشطة مجدولة حالياً.</p>';
}

function relTime(iso) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 6e4));
  const rtf = new Intl.RelativeTimeFormat('ar-u-nu-latn', { numeric: 'auto' });
  return m < 1 ? 'الآن' : m < 60 ? rtf.format(-m, 'minute') : m < 1440 ? rtf.format(-Math.round(m / 60), 'hour') : rtf.format(-Math.round(m / 1440), 'day');
}

function render() {
  if (!data) return;
  const today = parisDay(), events = data.events || [];
  $('#today-date').textContent = fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const mine = events.filter(e => e.day === today);
  $('#today').innerHTML = mine.length ? mine.map(eventCard).join('') : nextUp(events, today);

  const list = events.filter(e => filter === 'all' || e.category === filter);
  $('#week-sec').hidden = filter === 'announce';
  $('#week').innerHTML = [1, 2, 3, 4, 5, 6, 7].map(d => {
    const f = list.filter(e => e.day === d);
    return f.length ? `<section><h3 class="day">${DAYS[d]}${d === today ? '<em>اليوم</em>' : ''}</h3><div class="stack">${f.map(eventCard).join('')}</div></section>` : '';
  }).join('') || '<p class="empty">لا توجد أنشطة في هذا التصنيف.</p>';

  const news = (data.news || []).filter(n => filter === 'all' || n.category === filter);
  $('#news-sec').hidden = !news.length;
  $('#news').innerHTML = news.map(newsCard).join('');

  $('#updated').textContent = 'آخر تحديث: ' + relTime(data.checkedAt || data.updatedAt);
  $('#changed').textContent = 'آخر تغيير في البرنامج: ' + fmt({ day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(data.updatedAt));
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

async function load(manual = false) {
  const btn = $('#refresh'), before = data?.updatedAt;
  btn.classList.add('spin');
  try {
    const r = await fetch('data/events.json', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    data = await r.json(); loadedAt = Date.now();
    render();
    if (manual) toast(!navigator.onLine ? 'أنت غير متصل — يُعرض آخر برنامج محفوظ'
      : before && data.updatedAt !== before ? 'تم تحديث البرنامج ✓' : 'البرنامج محدَّث — لا توجد تغييرات جديدة');
  } catch {
    if (!data) $('#today').innerHTML = '<p class="empty">لم تُجلب البيانات بعد. شغّل «تحديث البرنامج» من تبويب Actions في GitHub، أو تحقّق من اتصالك.</p>';
    else if (manual) toast('تعذّر الاتصال — يُعرض آخر برنامج محفوظ');
  } finally { setTimeout(() => btn.classList.remove('spin'), 500); }
}

$('#filters').innerHTML = Object.entries({ all: 'الكل', ...CATS })
  .map(([k, v]) => `<button class="chip" data-k="${k}" aria-pressed="${k === filter}">${v}</button>`).join('');
$('#filters').addEventListener('click', ev => {
  const b = ev.target.closest('.chip'); if (!b) return;
  filter = b.dataset.k;
  document.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', c === b));
  render();
});
$('#refresh').addEventListener('click', () => load(true));
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - loadedAt > 30 * 6e4) load(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
load();
