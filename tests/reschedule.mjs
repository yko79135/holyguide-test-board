/* Schedule-change requests (Mr. Ko, 2026-12-31), against a real Postgres.
 * Proves: a student sees and requests only his own items; the request moves
 * nothing; one open request per item; withdraw rules; only Ezra's secret
 * may change a status or the lesson list; a withdrawn request cannot be applied.
 * Needs PGLITE=<path to @electric-sql/pglite/dist/index.js>; skipped without it. */
import assert from 'node:assert/strict';
import { createHandler, readLessons } from '../src/api/_reschedule-core.mjs';

assert.equal(readLessons([{ id: 'a', student_id: 's', date: '2027-01-05', from: 10, to: 9, subject: 'Math' }]), null);
assert.equal(readLessons('x'), null);
if (!process.env.PGLITE) { console.log('reschedule: list rules pass; database part SKIPPED (set PGLITE)'); process.exit(0); }
const { PGlite } = await import(process.env.PGLITE);
const db = new PGlite();
const sql = (s, ...v) => { let t = s[0]; v.forEach((_, i) => { t += '$' + (i + 1) + s[i + 1]; }); return db.query(t, v).then((r) => r.rows); };
await db.exec(`create table students(id text primary key,name text);
 create table proposals(id text,student_id text,subject text,chapter text,test_date date,test_time time,status text);
 insert into students values('a','Ann'),('b','Bob');
 insert into proposals values('t1','a','Science','Ch.4','2027-01-05','09:00','approved'),
 ('t2','b','Math','Ch.5','2027-01-06','09:00','approved'),('t3','a','Math','Ch.1','2027-01-01','09:00','approved'),
 ('t4','a','Math','Ch.9','2027-01-09','09:00','declined'),('t5','a','Math','Ch.2','2027-01-02','09:00','approved');`);
let who = null;
const h = createHandler({
  sql, authenticate: async () => { if (!who) throw Object.assign(new Error('no'), { status: 401 }); return who; },
  send: (r, c, o) => { r.c = c; r.o = o; }, fail: (r, e) => { r.c = e.status || 500; r.o = { error: e.message }; },
  body: (r) => r.b, now: () => '2027-01-02T10:00:00', secretOk: (r) => r.headers['x-ezra-booking-secret'] === 'good',
});
const call = async (as, b, secret) => {
  who = as; const r = {};
  await h({ method: b ? 'POST' : 'GET', b, headers: secret ? { 'x-ezra-booking-secret': secret } : {} }, r); return r;
};
const A = { role: 'student', studentId: 'a', studentName: 'Ann' }, B = { role: 'student', studentId: 'b', studentName: 'Bob' }, T = { role: 'teacher' };
assert.equal((await call(null)).c, 401);
assert.equal((await call(null, null, 'bad')).c, 401);
const lessons = [{ id: 'L1', student_id: 'a', date: '2027-01-07', from: 11, to: 12, subject: 'Math' }, { id: 'L2', student_id: 'b', date: '2027-01-08', from: 9, to: 10, subject: 'Science' }];
assert.equal((await call(A, { action: 'lessons', lessons })).c, 400);
assert.equal((await call(T, { action: 'lessons', lessons })).c, 403);
assert.deepEqual((await call(null, { action: 'lessons', lessons }, 'good')).o, { lessons: 2 });
let r = await call(A);
assert.deepEqual(r.o.items.map((x) => x.id), ['t1', 'L1']);           // own, future, approved only
assert.equal(r.o.items[1].time, '11:00–12:00');
const ask = { action: 'apply', kind: 'test', itemId: 't1', reason: 'hospital', wish: '1/7' };
assert.equal((await call(A, { ...ask, itemId: 't2' })).c, 400);       // Bob's test
assert.equal((await call(A, { ...ask, reason: ' ' })).c, 400);
r = await call(A, ask); assert.equal(r.c, 200); const id = r.o.id;
assert.equal((await call(A, ask)).c, 409);
assert.equal((await sql`select to_char(test_date,'YYYY-MM-DD') d from proposals where id='t1'`)[0].d, '2027-01-05');
assert.equal((await call(B)).o.requests.length, 0);
assert.equal((await call(B, { action: 'withdraw', id })).c, 409);
assert.equal((await call(T)).o.requests[0].student_name, 'Ann');
const st = (status, result) => call(null, { action: 'status', id, status, result }, 'good');
assert.equal((await call(A, { action: 'status', id, status: 'done' })).c, 400);
assert.equal((await st('applying')).c, 409);                          // must be waiting for Mr. Ko first
assert.equal((await st('waiting')).c, 200);
assert.equal((await st('applying')).c, 200);
assert.equal((await call(A, { action: 'withdraw', id })).c, 409);
assert.equal((await st('done', '1/7 09:00')).c, 200);
assert.equal((await st('waiting')).c, 409);
r = await call(A, ask); assert.equal(r.c, 200);                       // may ask again once finished
assert.equal((await call(A, { action: 'withdraw', id: r.o.id })).c, 200);
assert.equal((await call(null, { action: 'status', id: r.o.id, status: 'waiting' }, 'good')).c, 409);
assert.deepEqual((await call(null, { action: 'lessons', lessons: [{ ...lessons[0], from: 9, to: 10 }] }, 'good')).o, { lessons: 1 });
assert.equal((await call(A)).o.items[1].time, '09:00–10:00');
assert.equal((await call(B)).o.items.length, 1);
console.log('reschedule: all checks pass');
