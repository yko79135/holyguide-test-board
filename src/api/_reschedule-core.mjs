/* /api/reschedule — a student asks to move a tutoring lesson or a test.
 *
 * Mr. Ko (2026-12-31): "make a little website where if students need to
 * reschedule a tutoring or test time, they can apply and you'll come up with
 * a solution, email me about it, and when i confirm via email reply you
 * finalize". This route only holds the request. It never moves anything:
 * Ezra works out a time, Mr. Ko confirms by email, and only then does Ezra
 * move the test (/api/decide) or the lesson.
 *
 * Collaborators are injected, as in _propose-core.mjs, so it is testable. */
import { bookingSecretOk } from './_propose-core.mjs';

export const OPEN = ['new', 'waiting', 'applying'];
const MAX_OPEN = 5;
/* What Ezra may do next from each status. A finished request never reopens. */
export const NEXT = {
  new: ['waiting', 'kept', 'done'],
  waiting: ['waiting', 'applying', 'kept', 'done'],
  applying: ['applying', 'waiting', 'done', 'kept'],
};
const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (h) => String(h).padStart(2, '0') + ':00';

let ready = null;
export function ensureTables(sql) {
  if (!ready) {
    ready = (async () => {
      await sql`create table if not exists reschedule_requests (
        id text primary key, student_id text not null, kind text not null,
        item_id text not null, item_label text not null,
        old_date date not null, old_time text not null,
        reason text not null, wish text not null default '',
        status text not null default 'new', result text not null default '',
        created_at timestamptz not null default now(), updated_at timestamptz not null default now())`;
      await sql`create unique index if not exists reschedule_one_open
        on reschedule_requests (student_id, item_id) where status in ('new','waiting','applying')`;
      await sql`create table if not exists tutoring_lessons (
        id text primary key, student_id text not null, lesson_date date not null,
        from_hour int not null, to_hour int not null, subject text not null)`;
      // Supabase serves public tables over its own web API unless this is on.
      await sql`alter table reschedule_requests enable row level security`;
      await sql`alter table tutoring_lessons enable row level security`;
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

export function readLessons(list) {
  if (!Array.isArray(list) || list.length > 400) return null;
  const seen = new Set();
  for (const l of list) {
    if (!l || typeof l.id !== 'string' || !l.id || l.id.length > 80 || seen.has(l.id)) return null;
    if (typeof l.student_id !== 'string' || !DAY.test(l.date) || !['Math', 'Science'].includes(l.subject)) return null;
    if (![l.from, l.to].every(Number.isInteger) || l.from < 7 || l.to > 22 || l.from >= l.to) return null;
    seen.add(l.id);
  }
  return list;
}

export function createHandler({
  authenticate, sql, send, fail, body,
  now = () => new Date(Date.now() + 9 * 3600e3).toISOString(),
  secretOk = bookingSecretOk, prepare = ensureTables,
  newId = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
}) {
  const today = () => now().slice(0, 10);

  async function itemsFor(sid) {
    const t = today(), clock = now().slice(11, 16);
    const tests = await sql`
      select id, subject, chapter, to_char(test_date,'YYYY-MM-DD') as date,
             to_char(test_time,'HH24:MI') as time
        from proposals where student_id = ${sid} and status = 'approved' and test_date >= ${t}::date
       order by test_date, test_time`;
    const lessons = await sql`
      select id, subject, to_char(lesson_date,'YYYY-MM-DD') as date, from_hour, to_hour
        from tutoring_lessons where student_id = ${sid} and lesson_date >= ${t}::date
       order by lesson_date, from_hour`;
    return [
      ...tests.map((x) => ({ kind: 'test', id: x.id, date: x.date, time: x.time || '',
        label: x.subject + ' ' + x.chapter + (/test/i.test(x.chapter) ? '' : ' test') })),
      ...lessons.map((x) => ({ kind: 'lesson', id: x.id, date: x.date,
        time: pad(x.from_hour) + '–' + pad(x.to_hour), label: x.subject + ' tutoring' })),
    ].filter((x) => x.date > t || (x.time || '23:59').slice(0, 5) > clock)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }

  const requestsFor = (sid) => sql`
    select id, kind, item_id, item_label, to_char(old_date,'YYYY-MM-DD') as old_date, old_time,
           reason, wish, status, result, created_at
      from reschedule_requests where student_id = ${sid}
     order by created_at desc limit 30`;
  const allRequests = () => sql`
    select r.id, r.student_id, s.name as student_name, r.kind, r.item_id, r.item_label,
           to_char(r.old_date,'YYYY-MM-DD') as old_date, r.old_time,
           r.reason, r.wish, r.status, r.result, r.created_at
      from reschedule_requests r left join students s on s.id = r.student_id
     where r.status in ('new','waiting','applying') or r.updated_at > now() - interval '30 days'
     order by r.created_at desc limit 200`;

  async function apply(res, sid, b) {
    const reason = clean(b.reason, 300), wish = clean(b.wish, 300);
    const item = (await itemsFor(sid)).find((x) => x.id === String(b.itemId || '') && x.kind === b.kind);
    if (!item) return send(res, 400, { error: '그 일정을 찾을 수 없어. 새로고침하고 다시 골라 줘.' });
    if (reason.length < 2) return send(res, 400, { error: '왜 바꿔야 하는지 적어 줘.' });
    const open = await sql`
      select item_id from reschedule_requests
       where student_id = ${sid} and status in ('new','waiting','applying')`;
    if (open.some((x) => x.item_id === item.id)) {
      return send(res, 409, { error: '그 일정은 이미 신청했어. 답을 기다려 줘.' });
    }
    if (open.length >= MAX_OPEN) return send(res, 409, { error: '답을 기다리는 신청이 너무 많아. 하나를 취소하고 다시 해 줘.' });
    const id = newId();
    const made = await sql`
      insert into reschedule_requests (id, student_id, kind, item_id, item_label, old_date, old_time, reason, wish)
      values (${id}, ${sid}, ${item.kind}, ${item.id}, ${item.label}, ${item.date}::date, ${item.time}, ${reason}, ${wish})
      on conflict do nothing returning id`;
    if (!made.length) return send(res, 409, { error: '그 일정은 이미 신청했어. 답을 기다려 줘.' });
    return send(res, 200, { id, items: await itemsFor(sid), requests: await requestsFor(sid) });
  }

  return async function handler(req, res) {
    try {
      if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'Use GET or POST.' });
      const ezra = req.headers?.['x-ezra-booking-secret'] !== undefined;
      if (ezra && !secretOk(req)) return send(res, 401, { error: 'Booking secret refused.' });
      const me = ezra ? { role: 'ezra' } : await authenticate(req);
      await prepare(sql);
      const b = req.method === 'POST' ? body(req) : {};
      const act = String(b.action || '');

      if (me.role === 'student') {
        const sid = me.studentId;
        if (req.method === 'GET') {
          return send(res, 200, { me, today: today(), items: await itemsFor(sid), requests: await requestsFor(sid) });
        }
        if (act === 'apply') return await apply(res, sid, b);
        if (act === 'withdraw') {
          const r = await sql`
            update reschedule_requests set status = 'withdrawn', updated_at = now()
             where id = ${String(b.id || '')} and student_id = ${sid} and status in ('new','waiting')
             returning id`;
          if (!r.length) return send(res, 409, { error: '이건 이제 취소할 수 없어. 선생님께 직접 말해 줘.' });
          return send(res, 200, { items: await itemsFor(sid), requests: await requestsFor(sid) });
        }
        return send(res, 400, { error: 'Unknown action.' });
      }

      if (req.method === 'GET') return send(res, 200, { me, today: today(), requests: await allRequests() });
      if (me.role !== 'ezra') return send(res, 403, { error: 'Answer the email to confirm a change.' });

      if (act === 'apply') {
        // A student who asked in chat instead; the row is still his own.
        const s = await sql`select id from students where id = ${String(b.studentId || '')} limit 1`;
        if (!s.length) return send(res, 404, { error: 'No such student.' });
        return await apply(res, s[0].id, b);
      }
      if (act === 'lessons') {
        const list = readLessons(b.lessons);
        if (!list) return send(res, 400, { error: 'Bad lesson list.' });
        // One statement, so a student never sees a half-replaced list.
        await sql`
          with want as (
            select * from jsonb_to_recordset(${JSON.stringify(list)}::jsonb)
              as x(id text, student_id text, date date, "from" int, "to" int, subject text)
          ), gone as (
            delete from tutoring_lessons where id not in (select id from want)
          )
          insert into tutoring_lessons (id, student_id, lesson_date, from_hour, to_hour, subject)
          select id, student_id, date, "from", "to", subject from want
          on conflict (id) do update set student_id = excluded.student_id, lesson_date = excluded.lesson_date,
            from_hour = excluded.from_hour, to_hour = excluded.to_hour, subject = excluded.subject`;
        const n = await sql`select count(*)::int as n from tutoring_lessons`;
        return send(res, 200, { lessons: n[0].n });
      }
      if (act === 'status') {
        const from = Object.keys(NEXT).filter((k) => NEXT[k].includes(b.status));
        if (!from.length) return send(res, 400, { error: 'Unknown status.' });
        const r = await sql`
          update reschedule_requests set status = ${b.status}, result = ${clean(b.result, 200)}, updated_at = now()
           where id = ${String(b.id || '')} and status = any(${from}) returning id, status, result`;
        if (!r.length) return send(res, 409, { error: 'That request is withdrawn, finished or missing.' });
        return send(res, 200, r[0]);
      }
      return send(res, 400, { error: 'Unknown action.' });
    } catch (err) {
      fail(res, err);
    }
  };
}
