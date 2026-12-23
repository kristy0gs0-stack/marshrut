// Правила программы: без экрана и хранилища, чтобы их можно было проверять отдельно.
export const TOTAL = 28; // 8 недель через день
export const LIGHT_WEEKS = [3, 7]; // недели 4 и 8 (счёт с нуля)
export const BLOCKS = ['warmup', 'strength', 'stretch'];
const ADJ_LIMIT = 3;

export const newState = () => ({
  v: 1, n: 0, cycle: 1, adj: {}, levels: {}, gentle: {}, blocked: {}, history: [], active: null, sound: true, lastExport: null,
});

export const weekOf = n => Math.min(7, Math.floor((n * 2) / 7));
export const variantOf = n => (n % 2 === 0 ? 'A' : 'B');
export const isLight = week => LIGHT_WEEKS.includes(week);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// Идём по заменам, пока не найдём упражнение, которое не отключено.
export function resolve(program, blocked, id, used = new Set()) {
  const seen = new Set();
  while (id && program.exercises[id] && !seen.has(id)) {
    if (!blocked[id] && !used.has(id)) return id;
    seen.add(id);
    id = program.exercises[id].substitute;
  }
  return null;
}

// Прибавки за «легко» ограничиваем так, чтобы тренировка не стала длиннее 45 минут.
export const MAX_MINUTES = 45;
export function buildWorkout(program, state, n = state.n) {
  for (let cap = ADJ_LIMIT; ; cap--) {
    const w = assemble(program, state, n, cap);
    if (cap === 0 || minutes(program, w.items) <= MAX_MINUTES) return w;
  }
}
function assemble(program, state, n, cap) {
  const week = weekOf(n), variant = variantOf(n), light = isLight(week);
  const plan = BLOCKS.flatMap(block => program.workouts[variant][block].map(it => ({ it, block })));
  const used = new Set(plan.map(p => p.it.ex).filter(id => !state.blocked[id]));
  const items = [];
  for (const { it, block } of plan) {
    const swapped = !!state.blocked[it.ex];
    // Замену, которая уже стоит в этой тренировке, второй раз не ставим.
    const id = swapped ? resolve(program, state.blocked, it.ex, used) : it.ex;
    if (!id) continue;
    used.add(id);
    const ex = program.exercises[id], dose = it.weeks[week];
    const base = swapped ? Math.round(ex.dose * (light ? 0.8 : 1)) : dose.target;
    const adj = Math.min(light ? 0 : cap, state.adj[id] || 0);
    const target = adj === 0 ? base
      : clamp(base + adj * ex.step, Math.min(ex.min, base), Math.max(ex.max, base));
    items.push({
      ex: id, insteadOf: swapped ? it.ex : null, block, type: ex.type, perSide: ex.perSide,
      sets: dose.sets, base, target, rest: it.rest, level: state.gentle?.[id] ? 'easier' : swapped ? 'base' : dose.level,
    });
  }
  return { n, week, variant, light, items };
}

const SLOW = 1.4; // сложный вариант делается медленнее
const PREP = 5; // секунд на подготовку и смену стороны
export const itemSeconds = (it, ex) => {
  const sides = it.perSide ? 2 : 1;
  return it.sets * ((it.type === 'reps' ? it.target * ex.secPerRep * (it.level === 'harder' ? SLOW : 1) : it.target + PREP) * sides + it.rest);
};
export const minutes = (program, items) =>
  Math.round(items.reduce((s, it) => s + itemSeconds(it, program.exercises[it.ex]), 0) / 60);

// Последовательность шагов одного упражнения.
export function buildSteps(it) {
  const steps = [];
  for (let set = 1; set <= it.sets; set++) {
    for (const side of it.perSide ? [1, 2] : [0]) {
      if (it.type === 'time') steps.push({ kind: side === 2 ? 'switch' : 'prep', sec: PREP, set, side });
      steps.push({ kind: 'work', set, side, ...(it.type === 'time' ? { sec: it.target } : { reps: it.target }) });
    }
    if (set < it.sets && it.rest > 0) steps.push({ kind: 'rest', sec: it.rest, set, side: 0 });
  }
  return steps;
}

// Считаем от того, что реально было выдано: пределы могли срезать накопленную прибавку.
export function applyRating(state, program, it, rating, light) {
  const ex = program.exercises[it.ex], cur = state.adj[it.ex] || 0;
  const given = Math.min(cur, Math.ceil((it.target - it.base) / ex.step));
  let next = cur;
  if (rating === 'hard') next = given - 1;
  else if (!light) next = rating === 'easy' && it.target < ex.max ? given + 1 : given;
  return { ...state, adj: { ...state.adj, [it.ex]: clamp(next, -ADJ_LIMIT, ADJ_LIMIT) } };
}

export const block = (state, id, date) => ({ ...state, blocked: { ...state.blocked, [id]: date } });
export function unblock(state, id) {
  const blocked = { ...state.blocked };
  delete blocked[id];
  // После боли возвращаемся осторожно: вариант проще и на шаг меньше прежнего.
  return { ...state, blocked, gentle: { ...state.gentle, [id]: true }, adj: { ...state.adj, [id]: clamp(Math.min(state.adj[id] || 0, 0) - 1, -ADJ_LIMIT, ADJ_LIMIT) } };
}

// Прибавка, набранная на простом варианте, не переносится на более сложный.
const RANK = { easier: 0, base: 1, harder: 2 };
export function settle(program, state) {
  if (state.n >= TOTAL) return state;
  const adj = { ...state.adj }, levels = { ...state.levels };
  for (const { ex, level } of buildWorkout(program, state).items) {
    if (levels[ex] && RANK[level] > RANK[levels[ex]] && adj[ex] > 0) adj[ex] = 0;
    levels[ex] = level;
  }
  return { ...state, adj, levels };
}

// Полная тренировка двигает программу вперёд, неполная повторяется в следующий раз.
export function finish(state, workout, results, date, full) {
  const entry = { date, cycle: state.cycle, n: workout.n, week: workout.week, variant: workout.variant, full, items: results };
  const gentle = { ...state.gentle };
  for (const r of results) if (!r.pain && !r.skipped) delete gentle[r.ex];
  return { ...state, gentle, active: null, history: [...state.history, entry], n: full ? state.n + 1 : state.n };
}

export const newCycle = state => ({ ...state, n: 0, cycle: state.cycle + 1, active: null });

// Проверяем файл копии и берём из него только знакомые поля.
export function parseBackup(text, program) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error('Это не файл копии: его не удалось прочитать.'); }
  const obj = x => x && typeof x === 'object' && !Array.isArray(x);
  if (!obj(d) || d.v !== 1 || !Array.isArray(d.history) || !Number.isInteger(d.n) || d.n < 0 || d.n > TOTAL)
    throw new Error('Это не файл копии тренировок.');
  const s = newState();
  const okDate = x => typeof x === 'string' && !Number.isNaN(Date.parse(x));
  const known = id => Object.hasOwn(program.exercises, id);
  s.n = d.n;
  s.cycle = Number.isInteger(d.cycle) && d.cycle > 0 ? d.cycle : 1;
  s.sound = d.sound !== false;
  for (const [id, x] of Object.entries(obj(d.adj) ? d.adj : {}))
    if (known(id) && Number.isInteger(x)) s.adj[id] = clamp(x, -ADJ_LIMIT, ADJ_LIMIT);
  for (const [id, x] of Object.entries(obj(d.levels) ? d.levels : {}))
    if (known(id) && Object.hasOwn(RANK, x)) s.levels[id] = x;
  for (const [id, x] of Object.entries(obj(d.gentle) ? d.gentle : {}))
    if (known(id) && x === true) s.gentle[id] = true;
  for (const [id, x] of Object.entries(obj(d.blocked) ? d.blocked : {}))
    if (known(id) && okDate(x)) s.blocked[id] = x;
  s.history = d.history.filter(e => obj(e) && okDate(e.date) && ['A', 'B'].includes(e.variant) &&
    Number.isInteger(e.week) && e.week >= 0 && e.week < 8 && Array.isArray(e.items))
    .map(e => ({
      date: e.date, cycle: Number(e.cycle) || 1, n: Number(e.n) || 0, week: e.week, variant: e.variant, full: e.full === true,
      items: e.items.filter(i => obj(i) && known(i.ex)).map(i => ({
        ex: i.ex, sets: Number(i.sets) || 0, target: Number(i.target) || 0,
        rating: ['easy', 'ok', 'hard'].includes(i.rating) ? i.rating : null, pain: i.pain === true, skipped: i.skipped === true,
      })),
    }));
  return s;
}

const pad = x => String(x).padStart(2, '0');
export function calendarTimes(date, time, mins = 45) {
  const [y, m, d] = date.split('-').map(Number), [hh, mm] = time.split(':').map(Number);
  const f = t => `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}T${pad(t.getHours())}${pad(t.getMinutes())}00`;
  return [f(new Date(y, m - 1, d, hh, mm)), f(new Date(y, m - 1, d, hh, mm + mins))];
}
export const RRULE = 'FREQ=DAILY;INTERVAL=2';
export function makeIcs(date, time, now = new Date()) {
  const [a, b] = calendarTimes(date, time);
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Trenirovki//RU', 'BEGIN:VEVENT',
    `UID:trenirovki-${stamp}@local`, `DTSTAMP:${stamp}`, `DTSTART:${a}`, `DTEND:${b}`, `RRULE:${RRULE}`,
    'SUMMARY:Тренировка', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Тренировка', 'TRIGGER:-PT10M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
export function googleUrl(date, time, tz) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: 'Тренировка', dates: calendarTimes(date, time).join('/'), recur: `RRULE:${RRULE}`, ctz: tz });
  return `https://calendar.google.com/calendar/render?${q}`;
}
