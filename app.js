import * as L from './logic.js';
import { scheme } from './poses.js';

const KEY = 'marshrut';
const $ = s => document.querySelector(s);
const main = $('#main'), nav = $('#nav'), dialog = $('#dialog');
const BLOCK = { warmup: 'Разминка', strength: 'Сила', stretch: 'Растяжка' };
const RATING = { easy: 'легко', ok: 'нормально', hard: 'тяжело' };
let program, state, tab = 'today', storageOk = true;
let lastSec = null;
let timer = null; // { endsAt } идёт, { left } на паузе

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}
let shownAt = 0; // защита от случайного второго нажатия сразу после смены экрана
const btn = (text, onclick, cls = '', keys = null) => h('button', { type: 'button', class: cls, 'data-keys': keys,
  onclick: e => { if (!e.isTrusted || cls === 'pain' || performance.now() - shownAt > 350) onclick(e); } }, text);
const plural = (n, one, few, many) => {
  const a = n % 100, b = n % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
};
const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const niceTime = s => new Date(s).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const niceDate = s => new Date(s).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const exOf = id => program.exercises[id];
const amount = (type, n) => type === 'time' ? `${n} сек` : `${n} ${plural(n, 'раз', 'раза', 'раз')}`;
const dose = it => `${it.sets > 1 ? it.sets + ' × ' : ''}${amount(it.type, it.target)}${it.perSide ? ' на сторону' : ''}`;

/* ---------- Хранилище ---------- */
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); storageOk = true; }
  catch { storageOk = false; }
}
function load() {
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch { storageOk = false; }
  if (!raw) return L.newState();
  try {
    const s = L.parseBackup(raw, program), old = JSON.parse(raw), a = old.active;
    s.lastExport = typeof old.lastExport === 'string' ? old.lastExport : null;
    if (a && Array.isArray(a.workout?.items) && a.workout.items.every(i => exOf(i.ex)) && a.i < a.workout.items.length && Array.isArray(a.results)) s.active = a;
    return s;
  } catch {
    try { localStorage.setItem(KEY + '-broken', raw); } catch {}
    return L.newState();
  }
}

/* ---------- Звук, вибрация, экран ---------- */
let audio, lock;
function wakeAudio() {
  try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
}
function beep(freq, len = .14) {
  if (!state.sound || !audio) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.frequency.value = freq;
  g.gain.setValueAtTime(.0001, t);
  g.gain.exponentialRampToValueAtTime(.5, t + .01);
  g.gain.exponentialRampToValueAtTime(.0001, t + len);
  o.connect(g).connect(audio.destination);
  o.start(t); o.stop(t + len);
}
function signal(kind) {
  if (kind === 'work') { beep(880, .5); navigator.vibrate?.(300); }
  else { beep(520, .5); navigator.vibrate?.([120, 80, 120]); }
}
async function keepAwake() {
  try { if (state.active && !document.hidden) lock = await navigator.wakeLock?.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', keepAwake);

/* ---------- Окно с вопросом ---------- */
let answered = true;
function ask(title, body, actions) {
  answered = false;
  dialog.replaceChildren(h('h2', { style: 'margin-top:0' }, title), ...body.map(t => h('p', {}, t)),
    h('div', { class: 'stack' }, actions.map(([t, fn, cls]) => btn(t, () => { answered = true; dialog.close(); dialog.replaceChildren(); fn?.(); }, cls))));
  if (!dialog.open) dialog.showModal();
  dialog.focus(); // чтобы пробел по привычке не нажал первую кнопку
}

/* ---------- Ход тренировки ---------- */
const act = () => state.active;
const item = () => act().workout.items[act().i];
const steps = () => L.buildSteps(item());
const step = () => steps()[act().s]; // нет шага: пора оценить

function start() {
  wakeAudio();
  const workout = L.buildWorkout(program, state);
  if (!workout.items.length) return;
  state.active = { workout, i: 0, s: -1, results: [] };
  timer = null; save(); keepAwake(); render(true);
}
function enter(s) {
  act().s = s; timer = null; lastSec = null;
  const st = step();
  if (st?.sec) timer = { endsAt: Date.now() + st.sec * 1000, total: st.sec };
  signal(st?.kind);
  if (st) { $('#live').textContent = phaseText(st); }
  else if (item().block === 'warmup') return rate(null);
  save(); render();
}
const remaining = () => timer.endsAt ? Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000)) : Math.ceil(timer.left / 1000);
function pause() {
  timer = timer.endsAt ? { left: Math.max(0, timer.endsAt - Date.now()) } : { endsAt: Date.now() + timer.left };
  wakeAudio(); render();
}
setInterval(() => {
  if (!timer?.endsAt || !act()) return;
  const r = remaining();
  if (r === lastSec) return;
  lastSec = r;
  if (r <= 0) return enter(act().s + 1);
  if (r <= 3) beep(660, .08);
  const c = $('.clock'); if (c) c.textContent = r;
}, 100);

function record(extra) {
  const it = item();
  act().results.push({ ex: it.ex, sets: it.sets, target: it.target, rating: null, pain: false, skipped: false, ...extra });
}
function next() {
  timer = null;
  if (act().i + 1 >= act().workout.items.length) return complete(true);
  act().i++; act().s = -1; save(); render(true);
}
function rate(rating) {
  if (rating) state = L.applyRating(state, program, item(), rating, act().workout.light);
  record({ rating });
  next();
}
function complete(full) {
  const { workout, results } = act();
  timer = null; lock?.release?.().catch(() => {});
  state = L.settle(program, L.finish(state, workout, results, new Date().toISOString(), full));
  save(); tab = 'today'; render(true);
  if (full) ask('Тренировка пройдена', [state.n >= L.TOTAL ? 'Вы прошли все 8 недель.' : 'Завтра отдых, следующая тренировка послезавтра.'], [['Готово', null, 'primary']]);
}
function pain() {
  if (timer?.endsAt) pause();
  const id = item().ex, old = state;
  state = L.block(state, id, new Date().toISOString()); save();
  const planned = item().insteadOf || id;
  const sub = L.buildWorkout(program, state, act().workout.n).items.find(i => i.insteadOf === planned)?.ex;
  ask('Остановитесь и отдохните', [
    sub ? `В следующий раз вместо «${exOf(id).name}» будет «${exOf(sub).name}». Вернуть упражнение можно в разделе «Программа».` : 'В следующий раз этого упражнения не будет.',
    'Если боль резкая и необычно сильная, есть онемение, слабость, нарушение речи или зрения, звоните 112. Если боль повторяется, обсудите её с врачом.',
  ], [
    ['Закончить на сегодня', () => { record({ pain: true }); complete(false); }, 'primary'],
    ['Продолжить без этого упражнения', () => { record({ pain: true }); next(); }],
    ['Нажала случайно', () => { state = { ...state, blocked: old.blocked }; save(); render(); }, 'link'],
  ]);
}
dialog.addEventListener('cancel', e => e.preventDefault());
// «Назад» на Android может закрыть окно без ответа: показываем его снова.
dialog.addEventListener('close', () => { if (!answered && !dialog.open) dialog.showModal(); });

function quit() {
  if (timer?.endsAt) pause();
  ask('Прервать тренировку?', ['Сделанное сохранится в истории. В следующий раз будет эта же тренировка.'], [
    ['Продолжить тренировку', null, 'primary'],
    ['Пропустить только это упражнение', () => { record({ skipped: true }); next(); }],
    ['Прервать', () => complete(false)],
  ]);
}

/* ---------- Экран упражнения ---------- */
function phaseText(st) {
  const side = st.side ? (st.side === 1 ? ', первая сторона' : ', вторая сторона') : '';
  return { prep: 'Приготовьтесь', switch: 'Поменяйте сторону', rest: 'Отдых', work: `Подход ${st.set} из ${item().sets}${side}` }[st.kind];
}
const LEVEL = {
  easier: ex => h('p', { class: 'note' }, 'Сегодня вариант проще: ', ex.easier),
  harder: ex => h('p', { class: 'note' }, 'Сегодня вариант сложнее: ', ex.harder),
};
function info(ex, open) {
  return [
    h('details', { open }, h('summary', {}, 'Как делать'), h('ol', {}, ex.technique.map(t => h('li', {}, t)))),
    h('details', {}, h('summary', {}, 'Частые ошибки'), h('ul', {}, ex.mistakes.map(t => h('li', {}, t)))),
    h('details', {}, h('summary', {}, 'Проще или сложнее'), h('p', {}, h('b', {}, 'Проще: '), ex.easier), h('p', {}, h('b', {}, 'Сложнее: '), ex.harder)),
    ex.band && h('details', {}, h('summary', {}, 'С лентой и без неё'), h('p', {}, h('b', {}, 'С лентой: '), ex.band.with), h('p', {}, h('b', {}, 'Без ленты: '), ex.band.without)),
  ];
}
function workoutScreen() {
  const a = act(), it = item(), ex = exOf(it.ex), ready = a.s === -1, st = ready ? null : step();
  const cable = h('div', { class: 'cable', role: 'img', 'aria-label': `Упражнение ${a.i + 1} из ${a.workout.items.length}` },
    a.workout.items.map((_, i) => h('i', { class: i < a.i ? 'done' : i === a.i ? 'now' : '' })));
  const head = [cable,
    h('div', { class: 'top' }, h('span', {}, `${BLOCK[it.block]}, ${a.i + 1} из ${a.workout.items.length}`), btn('Прервать', quit, 'link')),
    h('h1', {}, ex.name)];
  let body, controls;
  if (ready) {
    body = [h('p', { class: 'muted' }, `${dose(it)}. ${ex.focus}`), LEVEL[it.level]?.(ex),
      it.insteadOf && h('p', { class: 'muted' }, `Замена упражнения «${exOf(it.insteadOf).name}».`)];
    controls = [btn('Начать упражнение', () => { wakeAudio(); enter(0); }, 'go', 'space'),
      btn('Пропустить', () => { record({ skipped: true }); next(); }, 'link')];
  } else if (!st) {
    body = [h('div', { class: 'panel' }, h('p', { class: 'phase' }, 'Как было?'))];
    controls = [h('div', { class: 'row' }, btn('Легко', () => rate('easy'), '', '1'), btn('Нормально', () => rate('ok'), '', '2'), btn('Тяжело', () => rate('hard'), '', '3'))];
  } else {
    const word = !st.sec;
    body = [h('div', { class: `panel ${st.kind}` }, h('p', { class: 'phase' }, phaseText(st)),
      h('div', { class: `clock${word ? ' word' : ''}`, role: word ? null : 'timer' }, word ? amount('reps', st.reps) : String(remaining())))];
    controls = [word ? btn(it.perSide && st.side === 1 ? 'Первая сторона готова' : 'Подход готов', () => enter(a.s + 1), 'go', 'space right')
      : h('div', { class: 'row' }, btn(timer.endsAt ? 'Пауза' : 'Продолжить', pause, '', 'space'),
          btn(st.kind === 'rest' ? 'Хватит отдыхать' : 'Дальше', () => { wakeAudio(); enter(a.s + 1); }, '', 'right'))];
  }
  const hint = ready ? 'Пробел: начать' : !st ? 'Клавиши 1, 2, 3: легко, нормально, тяжело'
    : st.sec ? 'Пробел: пауза. Стрелка вправо: дальше' : 'Пробел: подход готов';
  const bar = h('div', { class: 'bar' }, h('div', {}, controls, btn('Болит голова или шея', pain, 'pain'), h('p', { class: 'keys' }, hint)));
  return [head, h('div', { class: `stage${ready ? ' ready' : ''}` }, body), h('div', { class: 'guide' }, scheme(it.ex, h), info(ex, ready || wide.matches)), bar];
}

// После щелчка мышью по «Как делать» пробел снова управляет таймером.
document.addEventListener('click', e => { if (e.detail > 0) e.target.closest('summary')?.blur(); });
// Клавиатура: нажимаем ту же кнопку, что и мышью.
document.addEventListener('keydown', e => {
  if (!act() || dialog.open || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = { ' ': 'space', ArrowRight: 'right', 1: '1', 2: '2', 3: '3' }[e.key];
  if (!key || (key === 'space' && e.target.closest?.('button, summary, a, input'))) return;
  e.preventDefault();
  if (e.repeat || performance.now() - shownAt <= 350) return;
  document.querySelector(`[data-keys~="${key}"]`)?.click();
});

/* ---------- Сегодня ---------- */
function todayScreen() {
  if (state.n >= L.TOTAL) return [h('h1', {}, 'Все 8 недель пройдены'),
    h('p', {}, 'Можно пройти программу ещё раз. История и ваши поправки нагрузки сохранятся.'),
    btn('Начать новый круг', () => { state = L.settle(program, L.newCycle(state)); save(); render(true); }, 'go')];
  const w = L.buildWorkout(program, state);
  const last = state.history.filter(e => e.full).at(-1);
  const days = last ? Math.round((new Date(today()) - new Date(today(new Date(last.date)))) / 864e5) : null;
  return [
    h('h1', {}, `Тренировка ${w.variant === 'A' ? 'А' : 'Б'}`),
    h('p', {}, program.workouts[w.variant].title),
    h('p', { class: 'muted' }, `Неделя ${w.week + 1} из 8, тренировка ${state.n + 1} из ${L.TOTAL}. Около ${L.minutes(program, w.items)} минут.`),
    !storageOk && h('p', { class: 'note' }, 'Браузер не даёт сохранять данные. Откройте приложение в обычном окне, не в режиме инкогнито.'),
    w.light && h('p', { class: 'note' }, 'Лёгкая неделя: тело восстанавливается, поэтому нагрузка меньше.'),
    (days === 0 || days === 1) && h('p', { class: 'note' }, `Сегодня день отдыха. Следующая тренировка ${days === 0 ? 'послезавтра' : 'завтра'}.`),
    h('div', { class: 'stack' }, btn('Начать тренировку', start, 'go')),
    h('div', { class: 'blocks' }, L.BLOCKS.map(b => h('section', {}, h('h2', {}, BLOCK[b]), h('ol', { class: 'route' }, w.items.filter(i => i.block === b).map(i =>
      h('li', {}, h('span', {}, exOf(i.ex).name, i.insteadOf && h('small', {}, `вместо «${exOf(i.insteadOf).name}»`)), h('span', { class: 'dose' }, dose(i)))))))),
  ];
}

/* ---------- Программа ---------- */
function programScreen() {
  const off = Object.keys(state.blocked);
  return [h('h1', {}, 'Программа'),
    h('p', { class: 'muted' }, 'Тренировки А и Б идут по очереди. Недели 4 и 8 легче.'),
    off.length > 0 && [h('h2', {}, 'Отключены из-за боли'), off.map(id => h('div', { class: 'top' }, h('span', {}, exOf(id).name),
      btn('Вернуть', () => ask(`Вернуть «${exOf(id).name}»?`, ['В первый раз будет вариант проще и с меньшей нагрузкой.'], [
        ['Вернуть', () => { state = L.unblock(state, id); save(); render(); }, 'primary'], ['Оставить замену', null]]))))],
    h('div', { class: 'blocks' }, L.BLOCKS.map(b => h('section', {}, h('h2', {}, BLOCK[b]), Object.entries(program.exercises).filter(([, e]) => e.block === b).map(([id, ex]) => {
      const d = h('details', {}, h('summary', {}, ex.name));
      d.addEventListener('toggle', () => {
        if (d.open && d.children.length === 1) d.append(h('p', { class: 'muted' }, ex.focus), scheme(id, h), ...info(ex, true).filter(Boolean),
          h('p', { class: 'muted' }, 'Источники: ', ex.sources.map((s, i) => [i ? ', ' : '', h('a', { href: program.sources[s].url, target: '_blank', rel: 'noopener noreferrer' }, program.sources[s].title)])));
      });
      return d;
    }))))];
}

/* ---------- Прогресс ---------- */
function progressScreen() {
  const done = state.history.filter(e => e.full && e.cycle === state.cycle);
  const plan = Array(8).fill(0), made = Array(8).fill(0);
  for (let n = 0; n < L.TOTAL; n++) plan[L.weekOf(n)]++;
  done.forEach(e => made[e.week]++);
  const runs = {};
  for (const e of state.history) for (const i of e.items)
    if (exOf(i.ex).block !== 'warmup' && !i.pain && !i.skipped) (runs[i.ex] ||= []).push(i);
  const grown = Object.entries(runs).filter(([, r]) => r.length > 1);
  return [h('h1', {}, 'Прогресс'),
    h('p', {}, `Пройдено ${done.length} из ${L.TOTAL} тренировок.`),
    h('div', { class: 'weeks', role: 'img', 'aria-label': made.map((m, i) => `неделя ${i + 1}: ${m} из ${plan[i]}`).join('; ') },
      plan.map((p, i) => h('i', { style: `height:${p * 25}%` }, h('b', { style: `height:${Math.min(100, made[i] / p * 100)}%` })))),
    h('div', { class: 'weeknames', 'aria-hidden': 'true' }, plan.map((_, i) => h('span', {}, String(i + 1)))),
    h('p', { class: 'muted' }, 'Недели программы'),
    h('h2', {}, 'Нагрузка'),
    grown.length ? h('table', {}, h('tr', {}, h('th', {}, 'Упражнение'), h('th', {}, 'Впервые'), h('th', {}, 'Сейчас')),
      grown.map(([id, r]) => h('tr', {}, h('td', {}, exOf(id).name), h('td', {}, `${r[0].sets} × ${r[0].target}`), h('td', {}, `${r.at(-1).sets} × ${r.at(-1).target}`))))
      : h('p', { class: 'muted' }, 'Сравнение появится, когда упражнение повторится во второй раз.'),
    h('h2', {}, 'История'),
    state.history.length ? state.history.toReversed().map(e => h('details', {},
      h('summary', {}, `${niceDate(e.date)}, тренировка ${e.variant === 'A' ? 'А' : 'Б'}${e.full ? '' : ', не до конца'}`),
      h('ul', {}, e.items.map(i => h('li', {}, `${exOf(i.ex).name}: ${i.pain ? 'остановлено из-за боли' : i.skipped ? 'пропущено' : `${i.sets} × ${amount(exOf(i.ex).type, i.target)}${i.rating ? ', ' + RATING[i.rating] : ''}`}`)))))
      : h('p', { class: 'muted' }, 'Здесь появится первая тренировка.'),
  ];
}

/* ---------- Настройки ---------- */
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function exportData() {
  state.lastExport = new Date().toISOString(); save();
  download(`trenirovki-${today()}.json`, JSON.stringify({ ...state, active: null }, null, 1), 'application/json');
  render();
}
async function importData(e) {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const s = L.parseBackup(await f.text(), program);
    const last = x => x.history.at(-1)?.date, when = x => last(x) ? niceTime(last(x)) : 'ещё нет';
    const older = last(state) && (!last(s) || Date.parse(last(s)) < Date.parse(last(state)));
    ask('Восстановить копию?', [`В копии ${s.history.length} ${plural(s.history.length, 'запись', 'записи', 'записей')}. Последняя тренировка в копии: ${when(s)}. На этом устройстве: ${when(state)}.`,
      older ? 'Внимание: копия старее. Если восстановить её, более новые тренировки на этом устройстве пропадут.' : 'История на этом устройстве заменится копией.'], [
      ['Восстановить', () => { state = { ...s, lastExport: state.lastExport }; save(); render(); }, 'primary'], ['Отмена', null]]);
  } catch (err) { ask('Копия не подошла', [err.message, 'Нынешняя история не изменилась.'], [['Понятно', null, 'primary']]); }
}
function transfer() {
  ask('Перенести на другое устройство', [
    'Начинайте с того устройства, где тренировались последним.',
    '1. Сохраните файл здесь. 2. Отправьте его себе, например письмом. 3. На другом устройстве откройте «Настройки» и нажмите «Восстановить из копии».',
    'История на другом устройстве заменится.',
  ], [['Сохранить файл', exportData, 'primary'], ['Отмена', null]]);
}
function settingsScreen() {
  const t = new Date(); t.setDate(t.getDate() + 1);
  const date = h('input', { type: 'date', value: today(t) }), time = h('input', { type: 'time', value: '08:00' });
  const ok = fn => () => { if (date.value && time.value) fn(date.value, time.value); };
  const file = h('input', { type: 'file', accept: '.json,application/json', class: 'sr', tabindex: '-1', 'aria-hidden': 'true', onchange: importData });
  return [h('h1', {}, 'Настройки'),
    h('h2', {}, 'Напоминания'),
    h('p', {}, 'Событие в календаре, которое повторяется через день.'),
    h('div', { class: 'row' }, h('label', {}, 'Первая тренировка', date), h('label', {}, 'Время', time)),
    h('div', { class: 'stack' },
      btn('Открыть в Google Календаре', ok((d, m) => window.open(L.googleUrl(d, m, Intl.DateTimeFormat().resolvedOptions().timeZone), '_blank', 'noopener')), 'primary'),
      btn('Скачать файл календаря', ok((d, m) => download('trenirovka.ics', L.makeIcs(d, m), 'text/calendar')))),
    h('p', {}, 'Перед сохранением проверьте, что в событии стоит повтор каждые 2 дня.'),
    h('details', {}, h('summary', {}, 'Если повтора нет, добавьте его сами'), h('ol', {},
      ['Откройте Календарь, нажмите «+» и выберите «Мероприятие».', 'Напишите «Тренировка», поставьте дату и время.', 'Нажмите «Не повторять», затем «Другое».', 'Выберите повтор каждые 2 дня и нажмите «Готово».', 'Добавьте уведомление за 10 минут и сохраните.'].map(x => h('li', {}, x)))),
    h('div', { id: 'install', hidden: !installer }, h('h2', {}, 'Значок приложения'), h('p', {}, 'Приложение будет открываться в своём окне.'),
      btn('Установить приложение', () => { installer?.prompt(); setInstaller(null); })),
    h('h2', {}, 'Звук'),
    btn(state.sound ? 'Выключить звук таймера' : 'Включить звук таймера', () => { state.sound = !state.sound; save(); wakeAudio(); signal('work'); render(); }),
    h('h2', {}, 'Копия и перенос'),
    h('p', {}, 'История хранится только на этом устройстве, телефон и компьютер не видят записи друг друга. Если очистить данные браузера, она пропадёт. Сохраняйте копию раз в пару недель.'),
    h('p', { class: 'muted' }, state.lastExport ? `Последняя копия: ${niceDate(state.lastExport)}.` : 'Копии ещё нет.'),
    h('div', { class: 'stack' }, btn('Сохранить копию', exportData, 'primary'), btn('Перенести на другое устройство', transfer), btn('Восстановить из копии', () => file.click()), file),
    h('p', { class: 'muted' }, 'Приложение не заменяет врача или тренера. Упражнения не должны вызывать боль.'),
  ];
}

let installer = null;
function setInstaller(e) { installer = e; const box = $('#install'); if (box) box.hidden = !e; }
addEventListener('beforeinstallprompt', setInstaller);
addEventListener('appinstalled', () => setInstaller(null));

/* ---------- Показ ---------- */
const wide = matchMedia('(min-width: 900px) and (min-height: 540px)'); // то же условие в style.css
wide.addEventListener('change', () => { if (state && act()) render(); });
const TABS = { today: ['Сегодня', todayScreen], program: ['Программа', programScreen], progress: ['Прогресс', progressScreen], settings: ['Настройки', settingsScreen] };
function render(top) {
  shownAt = performance.now();
  const busy = !!act();
  // Раскрытые подсказки остаются раскрытыми, пока идёт то же упражнение.
  const kept = !top && busy && !$('.stage.ready') ? [...document.querySelectorAll('.guide details')].map(d => d.open) : [];
  document.body.classList.toggle('workout', busy);
  main.dataset.view = busy ? 'workout' : tab;
  main.replaceChildren(...(busy ? workoutScreen() : TABS[tab][1]()).flat(9).filter(Boolean));
  if (kept.length) document.querySelectorAll('.guide details').forEach((d, i) => { d.open = kept[i]; });
  nav.replaceChildren(...Object.entries(TABS).map(([id, [t]]) => h('button', { type: 'button', 'aria-current': id === tab ? 'page' : null, onclick: () => { tab = id; render(true); } }, t)));
  if (top) { scrollTo(0, 0); main.focus({ preventScroll: true }); }
}

try {
  const r = await fetch('program.json');
  if (!r.ok) throw new Error();
  program = await r.json();
  state = load();
  if (act()) { // после перезапуска таймер ждёт на паузе
    const st = act().s >= 0 && step();
    if (st?.sec) timer = { left: st.sec * 1000 };
    keepAwake();
  }
  render();
  navigator.storage?.persist?.().catch(() => {});
} catch (e) {
  console.error(e);
  main.replaceChildren(h('h1', {}, 'Не удалось открыть тренировку'), h('p', {}, 'Проверьте интернет и откройте приложение ещё раз.'));
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
