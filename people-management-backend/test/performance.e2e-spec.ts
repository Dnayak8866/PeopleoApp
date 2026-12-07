/**
 * Performance-related behaviour, against a real PostgreSQL database (`peopleo_e2e`):
 *  1. `company-stats` is computed in SQL as one grouped query (its numbers are verified in calculations.e2e-spec.ts),
 *  2. the indexes that make attendance queries fast exist (and are used for the hot queries),
 *  3. responses are compressed when the client accepts it,
 *  4. list endpoints honour their limits.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { E2E_DB_NAME } from './setup-env';
import { ensureE2eDatabase } from './test-db';

const PASSWORD = 'Passw0rd!';

describe('Performance behaviour (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let server: any;
  let adminToken: string;
  let employeeToken: string;
  const ids: Record<string, number> = {};

  const q = (sql: string, params: any[] = []) => ds.query(sql, params);
  const att = (emp: number, date: string, punchIn: string | null, punchOut: string | null, hours: string | null, session = 1) =>
    q(
      `INSERT INTO attendance (employee_id, attendance_date, session_number, punch_in, punch_out, working_hours, status,
                               is_punch_in_from_office, is_punch_out_from_office)
       VALUES ($1, $2, $3, $4, $5, $6, 'Present', true, true)`,
      [emp, date, session, punchIn, punchOut, hours],
    );
  const get = (url: string, token = adminToken) => request(server).get(url).set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    await ensureE2eDatabase();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app); // the same middleware main.ts installs
    await app.init();
    server = app.getHttpServer();
    ds = app.get(DataSource);
    expect(ds.options.database).toBe(E2E_DB_NAME);
    await ds.synchronize(true);

    const hash = await bcrypt.hash(PASSWORD, 4);
    await q(`INSERT INTO roles (role_name) VALUES ('Admin'), ('Employee')`);
    await q(`INSERT INTO companies (name) VALUES ('A'), ('B')`);
    const mk = async (key: string, company: number, role: number, phone: string, extra: { active?: boolean; deleted?: boolean } = {}) => {
      const r = await q(
        `INSERT INTO employees (company_id, role_id, full_name, email, phone_number, password, employee_code, is_active, is_deleted, dob, gender)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'1990-01-01','Male') RETURNING employee_id`,
        [company, role, key, `${key}@e2e.test`, phone, hash, key, extra.active ?? true, extra.deleted ?? false],
      );
      ids[key] = r[0].employee_id;
    };
    await mk('admin', 1, 1, '9100000001');
    await mk('e1', 1, 2, '9100000002');
    await mk('e2', 1, 2, '9100000003');
    await mk('e3', 1, 2, '9100000004');
    await mk('e4', 1, 2, '9100000005');
    await mk('inactive', 1, 2, '9100000006', { active: false });
    await mk('deleted', 1, 2, '9100000007', { deleted: true });
    await mk('otherCompany', 2, 2, '9200000001');

    // --- edge cases (March 2026) ---
    await att(ids.e1, '2026-03-02', '2026-03-02 09:30:00', '2026-03-02 17:30:00', '08:00:00'); // exactly 09:30 -> not late
    await att(ids.e2, '2026-03-02', '2026-03-02 09:31:00', '2026-03-02 17:30:00', '08:15:59'); // late; seconds ignored -> 495 min
    await att(ids.e3, '2026-03-02', '2026-03-02 09:30:59', null, null); // 09:30:59 -> minute 30 -> not late; no working hours
    await att(ids.e4, '2026-03-02', null, null, null); // an absent-style row: counts as a day with data, not present
    await att(ids.e1, '2026-03-02', '2026-03-02 14:00:00', '2026-03-02 16:30:45', '02:30:45', 2); // second session the same day
    await att(ids.e2, '2026-03-03', '2026-03-03 00:05:00', '2026-03-03 08:00:00', '00:00:00'); // 0 minutes -> not averaged; hour 0 -> not late
    await att(ids.e3, '2026-03-03', '2026-03-03 23:59:00', '2026-03-04 07:00:00', '25:00:00'); // >24h interval; 23:59 -> late
    await att(ids.e1, '2026-03-01', '2026-03-01 09:00:00', '2026-03-01 18:00:00', '09:00:00'); // first day of the month
    await att(ids.e1, '2026-03-31', '2026-03-31 10:00:00', '2026-03-31 18:00:00', '08:00:00'); // last day of the month
    await att(ids.e1, '2026-02-28', '2026-02-28 09:00:00', '2026-02-28 17:00:00', '08:00:00'); // before the month
    await att(ids.e1, '2026-04-01', '2026-04-01 09:00:00', '2026-04-01 17:00:00', '08:00:00'); // after the month
    await att(ids.inactive, '2026-03-02', '2026-03-02 09:00:00', '2026-03-02 17:00:00', '08:00:00'); // excluded: inactive
    await att(ids.deleted, '2026-03-02', '2026-03-02 09:00:00', '2026-03-02 17:00:00', '08:00:00'); // excluded: deleted
    await att(ids.otherCompany, '2026-03-02', '2026-03-02 09:00:00', '2026-03-02 17:00:00', '08:00:00'); // excluded: other company
    // February 2026 (28 days) and a leap-year February
    await att(ids.e2, '2026-02-10', '2026-02-10 09:45:00', '2026-02-10 17:45:00', '08:00:00');
    await att(ids.e1, '2024-02-29', '2024-02-29 09:10:00', '2024-02-29 17:10:00', '08:00:00');

    adminToken = (await request(server).post('/auth/login').send({ phone: '9100000001', password: PASSWORD }).expect(201)).body.accessToken;
    employeeToken = (await request(server).post('/auth/login').send({ phone: '9100000002', password: PASSWORD }).expect(201)).body.accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('company-stats computed in SQL', () => {
    it('is a single grouped query, not one row per attendance record', async () => {
      const rows = await ds.query(`SELECT count(*)::int AS n FROM attendance`);
      expect(rows[0].n).toBeGreaterThan(10);
      const statements: string[] = [];
      const original = ds.logger;
      ds.logger = { ...original, logQuery: (sql: string) => void statements.push(sql) } as any;
      try {
        await get('/attendance/company-stats?month=3&year=2026').expect(200);
      } finally {
        ds.logger = original;
      }
      const heavy = statements.filter((s) => /FROM attendance/i.test(s));
      expect({ count: heavy.length, heavy: heavy.map((h) => h.slice(0, 160)) }).toMatchObject({ count: 1 }); // the statements are shown if this ever fails
      expect(heavy[0]).toMatch(/GROUP BY/i);
    });

    it('is still admin-only', async () => {
      await get('/attendance/company-stats?month=3&year=2026', employeeToken).expect(403);
    });
  });

  describe('indexes', () => {
    it('exist for the hot attendance, employee, leave and notification queries', async () => {
      const rows: Array<{ indexname: string }> = await q(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`);
      const names = new Set(rows.map((r) => r.indexname));
      for (const expected of [
        'ix_attendance_employee_date', 'ix_attendance_date', 'ix_employees_company', 'ix_employees_phone',
        'ix_leaves_employee', 'ix_leaves_status', 'ix_notifications_employee_created', 'ix_leave_balances_employee_year',
      ]) {
        expect(names).toContain(expected);
      }
    });

    it('the planner uses the attendance indexes once the table is more than a toy', async () => {
      await q(`INSERT INTO attendance (employee_id, attendance_date, session_number, punch_in, working_hours, status)
               SELECT 1 + (g % 5), date '2020-01-01' + (g % 2000), 1, timestamp '2020-01-01 09:00', interval '08:00', 'Present'
               FROM generate_series(1, 30000) g`);
      await q('ANALYZE attendance');
      const plan = (sql: string) => q(`EXPLAIN ${sql}`).then((r: any[]) => r.map((x) => x['QUERY PLAN']).join('\n'));
      expect(await plan(`SELECT * FROM attendance WHERE employee_id = ${ids.e1} AND attendance_date BETWEEN '2026-03-01' AND '2026-03-31'`)).toMatch(/Index.*ix_attendance_(employee_date|date)/);
      expect(await plan(`SELECT * FROM attendance WHERE attendance_date = '2026-03-02'`)).toMatch(/Index.*ix_attendance_date|Bitmap.*ix_attendance_date/);
      await q(`DELETE FROM attendance WHERE employee_id BETWEEN 1 AND 5 AND attendance_date < '2025-01-01' AND session_number = 1 AND punch_out IS NULL AND status = 'Present' AND working_hours = interval '08:00' AND punch_in = timestamp '2020-01-01 09:00'`);
    });
  });

  describe('compression', () => {
    beforeAll(async () => {
      for (let i = 0; i < 120; i++) {
        await q(`INSERT INTO notifications (employee_id, title, message, type) VALUES ($1, $2, $3, 'info')`, [ids.e1, `Title ${i}`, `Message number ${i}`]);
      }
    });

    it('compresses a large response when the client accepts gzip, and the body is identical when decoded', async () => {
      const plain = await request(server).get('/user').set('Authorization', `Bearer ${adminToken}`).set('Accept-Encoding', 'identity').expect(200);
      const zipped = await request(server).get('/user').set('Authorization', `Bearer ${adminToken}`).set('Accept-Encoding', 'gzip').expect(200);
      expect(zipped.headers['content-encoding']).toBe('gzip');
      expect(plain.headers['content-encoding']).toBeUndefined();
      expect(zipped.body).toEqual(plain.body); // supertest transparently gunzips
    });

    it('leaves small responses alone', async () => {
      const res = await request(server).get('/salary-countdown').set('Authorization', `Bearer ${adminToken}`).set('Accept-Encoding', 'gzip').expect(200);
      expect(res.headers['content-encoding']).toBeUndefined();
    });
  });

  describe('list limits', () => {
    it('notifications are capped at 100 by default, newest first, and ?limit works', async () => {
      const def = await get(`/notifications/${ids.e1}`, employeeToken).expect(200);
      expect(def.body).toHaveLength(100);
      const five = await get(`/notifications/${ids.e1}?limit=5`, employeeToken).expect(200);
      expect(five.body).toHaveLength(5);
      expect(def.body[0].id).toBeGreaterThan(def.body[99].id); // newest first
      const all = await get(`/notifications/${ids.e1}?limit=9999`, employeeToken).expect(200);
      expect(all.body).toHaveLength(120); // hard maximum is 500, there are only 120
      await get(`/notifications/${ids.e1}?limit=abc`, employeeToken).expect(400);
    });

    it('GET /user returns everyone by default and supports limit / offset in a stable order', async () => {
      const all = await get('/user').expect(200);
      expect(all.body).toHaveLength(6); // admin, e1..e4, inactive (the deleted one is hidden); other company excluded
      const ids1 = all.body.map((u: any) => u.id);
      expect(ids1).toEqual([...ids1].sort((a: number, b: number) => a - b));
      const page1 = await get('/user?limit=2').expect(200);
      const page2 = await get('/user?limit=2&offset=2').expect(200);
      expect(page1.body.map((u: any) => u.id)).toEqual(ids1.slice(0, 2));
      expect(page2.body.map((u: any) => u.id)).toEqual(ids1.slice(2, 4));
      await get('/user?limit=abc').expect(400);
      await get('/user?limit=0').expect(200); // clamped to 1, never an error or an unbounded query
    });
  });
});
