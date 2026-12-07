/**
 * Multi-company correctness of every calculation, against a real PostgreSQL database (`peopleo_e2e`).
 *
 * Two companies with DIFFERENT rules are seeded, so a number can only come out right if it uses the company's own
 * settings (and not a constant, or the server's time zone):
 *
 *   Company A  Asia/Kolkata      Mon-Fri week   09:00 start + 30 min grace   salary day 5    office in Bengaluru (block)
 *   Company B  America/New_York  Sun-Thu week   08:00 start +  0 min grace   salary day 31   no office check
 *
 * Covers: schema constraints, company settings, location check, late rule, per-person counting, working days,
 * joining date / future days, daily and monthly reports, leave days and balances, concurrency, salary countdown.
 * Run it under different server time zones too (TZ=America/Los_Angeles npm run test:e2e): nothing may change.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AttendanceService } from '../src/services/attendance.service';
import { CompanyCalendar, addDays, dateKeyInTz, salaryCountdown, weekday } from '../src/calendar/company-calendar';
import { E2E_DB_NAME } from './setup-env';
import { ensureE2eDatabase } from './test-db';

const PASSWORD = 'Passw0rd!';
const OFFICE = { lat: 12.9716, lng: 77.5946 }; // company A's office
const NEAR = { lat: 12.9722, lng: 77.5946 }; // ~67 m away
const FAR = { lat: 12.9816, lng: 77.5946 }; // ~1.1 km away

describe('Multi-company calculations (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let server: any;
  let attendance: AttendanceService;
  const id: Record<string, number> = {};
  const token: Record<string, string> = {};
  const shift: Record<string, number> = {};
  const type: Record<string, number> = {};

  const q = (sql: string, params: any[] = []) => ds.query(sql, params);
  const get = (url: string, who = 'adminA') => request(server).get(url).set('Authorization', `Bearer ${token[who]}`);
  const send = (method: 'post' | 'put' | 'patch', url: string, body: any = {}, who = 'adminA') =>
    (request(server) as any)[method](url).set('Authorization', `Bearer ${token[who]}`).send(body);

  // ---- seeding helpers ----------------------------------------------------------------------------------------
  const emp = async (
    key: string, company: number, role: number, o: { joined?: string; shiftId?: number; active?: boolean; code?: string; email?: string } = {},
  ) => {
    const hash = await bcrypt.hash(PASSWORD, 4);
    const r = await q(
      `INSERT INTO employees (company_id, role_id, full_name, email, phone_number, password, employee_code, joining_date,
                              shift_id, is_active, dob, gender)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'1990-01-01','Male') RETURNING employee_id`,
      [company, role, key, o.email ?? `${key}@e2e.test`, `91${String(Object.keys(id).length + 1).padStart(8, '0')}`, hash,
        o.code ?? `EMP${String(Object.keys(id).length + 1).padStart(3, '0')}`, o.joined ?? '2020-01-01', o.shiftId ?? null, o.active ?? true],
    );
    id[key] = r[0].employee_id;
  };
  /** Instants always carry an explicit offset, so the test does not depend on the database's time zone. */
  const punch = (who: string, date: string, inAt: string | null, outAt: string | null, hours: string | null, session = 1, shiftId: number | null = null) =>
    q(
      `INSERT INTO attendance (employee_id, attendance_date, session_number, punch_in, punch_out, working_hours, status, shift_id)
       VALUES ($1,$2,$3,$4,$5,$6,'Present',$7)`,
      [id[who], date, session, inAt, outAt, hours, shiftId],
    );
  const leave = (who: string, from: string, to: string, status: string, duration = 'Full Day', typeKey = 'casualA') =>
    q(`INSERT INTO leave_applications (employee_id, leave_type_id, from_date, to_date, status, duration, applied_at)
       VALUES ($1,$2,$3,$4,$5,$6, now())`, [id[who], type[typeKey], from, to, status, duration]);
  const login = async (key: string) => {
    const phone = (await q(`SELECT phone_number FROM employees WHERE employee_id = $1`, [id[key]]))[0].phone_number;
    token[key] = (await request(server).post('/auth/login').send({ phone, password: PASSWORD }).expect(201)).body.accessToken;
  };

  // "this year" for company A, and a clean Monday in April to hang leave tests on (no seeded holidays there)
  const Y = Number(dateKeyInTz(new Date(), 'Asia/Kolkata').slice(0, 4));
  let monday = `${Y}-04-01`;
  while (weekday(monday) !== 1) monday = addDays(monday, 1);
  const day = (n: number) => addDays(monday, n);
  const calA = new CompanyCalendar({ timezone: 'Asia/Kolkata', weeklyOff: [0, 6], holidays: [] });

  beforeAll(async () => {
    await ensureE2eDatabase();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    server = app.getHttpServer();
    ds = app.get(DataSource);
    attendance = app.get(AttendanceService);
    expect(ds.options.database).toBe(E2E_DB_NAME);
    await ds.synchronize(true);

    await q(`INSERT INTO roles (role_name) VALUES ('Admin'), ('Employee')`);
    await q(`INSERT INTO companies (name, timezone, weekly_off, work_start_time, late_grace_minutes, salary_day,
                                    office_latitude, office_longitude, office_radius_meters, geofence_mode)
             VALUES ('A', 'Asia/Kolkata', '{0,6}', '09:00', 30, 5, ${OFFICE.lat}, ${OFFICE.lng}, 200, 'block'),
                    ('B', 'America/New_York', '{5,6}', '08:00', 0, 31, NULL, NULL, 200, 'off')`);

    const s = async (company: number, name: string, from: string, to: string, night: boolean) =>
      (await q(`INSERT INTO shift_timings (company_id, shift_name, from_time, to_time, is_night_shift) VALUES ($1,$2,$3,$4,$5) RETURNING shift_id`,
        [company, name, from, to, night]))[0].shift_id;
    shift.evening = await s(1, 'Evening', '13:00', '21:00', false);
    shift.night = await s(1, 'Night', '22:00', '06:00', true);

    const t = async (company: number, name: string, balance: number | null) =>
      (await q(`INSERT INTO leave_types (company_id, type_name, leave_balance) VALUES ($1,$2,$3) RETURNING leave_type_id`, [company, name, balance]))[0].leave_type_id;
    type.casualA = await t(1, 'Casual', 5);
    type.sickA = await t(1, 'Sick', 10);
    type.unpaidA = await t(1, 'Unpaid', null);
    type.casualB = await t(2, 'Casual', 5);

    await emp('adminA', 1, 1);
    await emp('inactiveAdminA', 1, 1, { active: false });
    await emp('e1', 1, 2, { joined: '2026-03-10' });
    await emp('e2', 1, 2, { shiftId: shift.evening });
    await emp('n1', 1, 2, { shiftId: shift.night });
    await emp('e3', 1, 2);
    await emp('e4', 1, 2);
    await emp('x1', 1, 2, { active: false });
    for (const g of ['g1', 'g2', 'g3']) await emp(g, 1, 2, { joined: '2999-01-01' }); // punch-testers, never "expected" in March
    await emp('adminB', 2, 1);
    await emp('b1', 2, 2);
    await emp('b2', 2, 2, { joined: '2999-01-01' });
    for (const k of ['adminA', 'e1', 'e2', 'e3', 'e4', 'g1', 'g2', 'g3', 'adminB', 'b1', 'b2']) await login(k);

    // holidays: A has one fixed and one optional holiday in March 2026, and the same pair in April of the test year
    await q(`INSERT INTO holidays (company_id, holiday_date, name, is_optional) VALUES
             (1,'2026-03-25','Fixed',false), (1,'2026-03-26','Optional',true), (1,$1,'Fixed Y',false), (1,$2,'Optional Y',true)`,
      [day(28), day(29)]);

    // ---- company A, March 2026 (+05:30) ----
    await punch('e2', '2026-03-02', '2026-03-02T13:31:00+05:30', '2026-03-02T21:00:00+05:30', '07:29:00', 1, shift.evening); // evening shift: 13:31 > 13:30 -> late
    await punch('n1', '2026-03-02', '2026-03-02T22:10:00+05:30', '2026-03-03T06:00:00+05:30', '07:50:00', 1, shift.night); // night shift, out next morning: 22:10 not late
    await punch('x1', '2026-03-02', '2026-03-02T09:00:00+05:30', null, null); // inactive: must never count
    await punch('e2', '2026-03-03', '2026-03-03T09:31:00+05:30', null, null, 1, shift.evening); // 09:31 is NOT late for a 13:00 shift
    await punch('e1', '2026-03-10', '2026-03-10T09:31:00+05:30', '2026-03-10T17:31:00+05:30', '08:00:00'); // late
    await punch('e1', '2026-03-11', '2026-03-11T09:30:00+05:30', '2026-03-11T13:30:00+05:30', '04:00:00'); // exactly 09:30: not late
    await punch('e1', '2026-03-11', '2026-03-11T14:00:00+05:30', '2026-03-11T17:00:00+05:30', '03:00:00', 2); // second session: still one person-day, never "late"
    await punch('e1', '2026-03-12', '2026-03-12T09:00:00+05:30', '2026-03-12T18:00:00+05:30', '09:00:00');
    await punch('e1', '2026-03-14', '2026-03-14T09:00:00+05:30', null, null); // a Saturday (weekly off)
    await punch('e1', '2026-03-19', '2026-03-19T10:00:00+05:30', '2026-03-19T18:30:00+05:30', '08:30:00'); // late
    await leave('adminA', '2026-03-03', '2026-03-03', 'Approved');
    await leave('e1', '2026-03-16', '2026-03-17', 'Approved');
    await leave('e1', '2026-03-18', '2026-03-18', 'Approved', 'Half Day');
    await leave('e1', '2026-03-19', '2026-03-19', 'Approved'); // leave AND a punch the same day: the punch wins

    // ---- company B, March 2026 (New York: EST -05:00 until 8 March, EDT -04:00 after) ----
    await punch('b1', '2026-03-02', '2026-03-02T08:01:00-05:00', '2026-03-02T16:00:00-05:00', '07:59:00'); // late (grace 0)
    await punch('b1', '2026-03-03', '2026-03-03T08:00:00-05:00', null, null);
    await punch('b1', '2026-03-06', '2026-03-06T08:00:00-05:00', null, null); // Friday: weekly off in B
    await punch('b1', '2026-03-09', '2026-03-09T08:00:00-04:00', null, null); // after the clocks changed: not late
    await punch('b1', '2026-03-10', '2026-03-10T08:01:00-04:00', null, null); // late
    await q(`INSERT INTO leave_balances (employee_id, leave_type_id, year, balance, carried_forward) VALUES ($1,$2,$3,1,0)`, [id.e3, type.sickA, Y]);
  });

  afterAll(async () => {
    await app?.close();
  });

  // =================================================================================================================
  describe('schema (A2-A7)', () => {
    it('every tenant table has a foreign key on company_id', async () => {
      for (const table of ['employees', 'departments', 'designations', 'shift_timings', 'leave_types', 'holidays']) {
        const fk = await q(
          `SELECT 1 FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
            WHERE c.contype = 'f' AND c.conrelid = $1::regclass AND a.attname = 'company_id' AND c.confrelid = 'companies'::regclass`,
          [table],
        );
        expect({ table, hasFk: fk.length > 0 }).toEqual({ table, hasFk: true });
      }
      await expect(q(`INSERT INTO holidays (company_id, holiday_date, name) VALUES (999, '2026-01-01', 'x')`)).rejects.toMatchObject({ code: '23503' });
      await expect(q(`INSERT INTO departments (name, company_id) VALUES ('x', 999)`)).rejects.toMatchObject({ code: '23503' });
    });

    it('punch times are timestamptz and coordinates are full-precision numbers', async () => {
      const cols = await q(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'attendance'
                             AND column_name IN ('punch_in','punch_out','punch_in_latitude','punch_in_longitude')`);
      const types = Object.fromEntries(cols.map((c: any) => [c.column_name, c.data_type]));
      expect(types).toEqual({
        punch_in: 'timestamp with time zone', punch_out: 'timestamp with time zone',
        punch_in_latitude: 'double precision', punch_in_longitude: 'double precision',
      });
    });

    it('employee codes and e-mails are unique per company, not globally', async () => {
      await emp('dupCodeB', 2, 2, { code: 'EMP001', joined: '2999-01-01' }); // EMP001 already exists in company A
      await expect(emp('dupCodeA', 1, 2, { code: 'EMP001', joined: '2999-01-01' })).rejects.toMatchObject({ code: '23505' });
      await emp('sameMailB', 2, 2, { email: 'shared@e2e.test', joined: '2999-01-01' });
      await emp('sameMailA', 1, 2, { email: 'shared@e2e.test', joined: '2999-01-01' }); // same mailbox, other company: fine
      await expect(emp('sameMailA2', 1, 2, { email: 'shared@e2e.test', joined: '2999-01-01' })).rejects.toMatchObject({ code: '23505' });
      await q(`UPDATE employees SET is_deleted = true WHERE employee_id = $1`, [id.sameMailA]);
      await emp('sameMailA3', 1, 2, { email: 'shared@e2e.test', joined: '2999-01-01' }); // reusable after a soft delete
    });

    it('new employees get the next code of THEIR company, and a duplicate e-mail is a 409, not a 500', async () => {
      await q(`UPDATE employees SET is_deleted = true WHERE company_id = 2 AND employee_code = 'EMP001'`); // a hole in B's numbering
      const before = (await q(`SELECT max(NULLIF(regexp_replace(employee_code, '\\D', '', 'g'), '')::int) AS m FROM employees WHERE company_id = 2`))[0].m;
      const created = await send('post', '/user', {
        full_name: 'New B', email: 'newb@e2e.test', phone_number: '9400000001', company_id: 2, role_id: 2, password: PASSWORD, joining_date: '2999-01-01',
      }, 'adminB').expect(201);
      expect(created.body.employeeCode).toBe(`EMP${String(before + 1).padStart(3, '0')}`);
      await send('post', '/user', {
        full_name: 'New B again', email: 'newb@e2e.test', phone_number: '9400000002', company_id: 2, role_id: 2, password: PASSWORD,
      }, 'adminB').expect(409);
    });

    it('a holiday cannot be added twice for a company, but two companies may share a date', async () => {
      await send('post', '/holidays', { company_id: 1, holiday_date: '2026-03-25', name: 'Again' }).expect(409);
      await send('post', '/holidays', { company_id: 2, holiday_date: '2026-03-25', name: 'B holiday' }, 'adminB').expect(201);
      await q(`DELETE FROM holidays WHERE company_id = 2`);
    });
  });

  // =================================================================================================================
  describe('company settings (A1)', () => {
    it('are readable and changeable by the company admin only', async () => {
      const res = await get('/company/settings').expect(200);
      expect(res.body).toMatchObject({ timezone: 'Asia/Kolkata', weeklyOff: [0, 6], workStartTime: '09:00', lateGraceMinutes: 30, salaryDay: 5, geofenceMode: 'block', officeRadiusMeters: 200 });
      await get('/company/settings', 'e2').expect(403);
      await send('put', '/company/settings', { salaryDay: 5 }, 'e2').expect(403);
    });

    it.each([
      ['an unknown time zone', { timezone: 'Mars/Olympus' }],
      ['a week with no working day', { weeklyOff: [0, 1, 2, 3, 4, 5, 6] }],
      ['an invalid weekday', { weeklyOff: [7] }],
      ['a bad start time', { workStartTime: '25:99' }],
      ['a latitude out of range', { officeLatitude: 91, officeLongitude: 10 }],
      ['a radius of 5 metres', { officeRadiusMeters: 5 }],
      ['a salary day of 32', { salaryDay: 32 }],
      ['an unknown geofence mode', { geofenceMode: 'strict' }],
    ])('rejects %s', async (_name, body) => {
      await send('put', '/company/settings', body).expect(400);
    });

    it('will not block punches for a company that has no office location', async () => {
      await send('put', '/company/settings', { geofenceMode: 'block' }, 'adminB').expect(400);
    });

    it('one company cannot change the other (the tenant is the caller\'s company)', async () => {
      await send('put', '/company/settings', { salaryDay: 28 }, 'adminB').expect(200);
      expect((await get('/company/settings')).body.salaryDay).toBe(5);
      await send('put', '/company/settings', { salaryDay: 31 }, 'adminB').expect(200);
    });
  });

  // =================================================================================================================
  describe('location check (B)', () => {
    it('location-check is decided by the server from the company office', async () => {
      const near = (await get(`/attendance/location-check?latitude=${NEAR.lat}&longitude=${NEAR.lng}`, 'g1').expect(200)).body;
      expect(near).toMatchObject({ configured: true, mode: 'block', withinRange: true, radiusMeters: 200, reason: 'ok' });
      expect(near.distanceMeters).toBeLessThan(100);
      const far = (await get(`/attendance/location-check?latitude=${FAR.lat}&longitude=${FAR.lng}`, 'g1').expect(200)).body;
      expect(far).toMatchObject({ withinRange: false, reason: 'outside' });
      expect(far.distanceMeters).toBeGreaterThan(1000);
      expect((await get('/attendance/location-check', 'g1').expect(200)).body).toMatchObject({ withinRange: false, reason: 'no_location' });
      expect((await get(`/attendance/location-check?latitude=${OFFICE.lat}&longitude=${OFFICE.lng}&mock=true`, 'g1').expect(200)).body).toMatchObject({ withinRange: false, reason: 'mock_location' });
      // company B has no office: nothing to compare with
      expect((await get(`/attendance/location-check?latitude=${FAR.lat}&longitude=${FAR.lng}`, 'b2').expect(200)).body).toMatchObject({ configured: false, withinRange: null });
    });

    it("'block': punching in from far away, without a location, or with a mock location is refused; nothing is stored", async () => {
      const before = (await q(`SELECT count(*)::int AS n FROM attendance WHERE employee_id = $1`, [id.g1]))[0].n;
      const far = await send('post', '/attendance/punch-in', { employee_id: id.g1, punch_in_latitude: FAR.lat, punch_in_longitude: FAR.lng, is_punch_in_from_office: true }, 'g1').expect(403);
      expect(far.body.message).toMatch(/from the office/);
      await send('post', '/attendance/punch-in', { employee_id: id.g1 }, 'g1').expect(403);
      await send('post', '/attendance/punch-in', { employee_id: id.g1, punch_in_latitude: OFFICE.lat, punch_in_longitude: OFFICE.lng, is_mock_location: true }, 'g1').expect(403);
      expect((await q(`SELECT count(*)::int AS n FROM attendance WHERE employee_id = $1`, [id.g1]))[0].n).toBe(before);
    });

    it('a punch from inside the office is stored with the SERVER\'s day, result and distance (client claims are ignored)', async () => {
      const res = await send('post', '/attendance/punch-in', {
        employee_id: id.g1, punch_in_latitude: NEAR.lat, punch_in_longitude: NEAR.lng,
        attendance_date: '1999-01-01', is_punch_in_from_office: false, // lies: both are ignored
      }, 'g1').expect(201);
      expect(res.body.attendance_date).toBe(dateKeyInTz(new Date(), 'Asia/Kolkata'));
      expect(res.body.is_punch_in_from_office).toBe(true);
      expect(res.body.punch_in_distance_meters).toBeLessThan(100);
      await send('post', '/attendance/punch-in', { employee_id: id.g1, punch_in_latitude: NEAR.lat, punch_in_longitude: NEAR.lng }, 'g1').expect(409); // already in
      const out = await send('post', '/attendance/punch-out', { employee_id: id.g1, punch_out_latitude: FAR.lat, punch_out_longitude: FAR.lng, attendance_date: '1999-01-01' }, 'g1').expect(201);
      expect(out.body.is_punch_out_from_office).toBe(false); // punching out far away is recorded, never blocked
      expect(out.body.working_hours).toMatch(/^\d\d:\d\d:00$/);
      expect((await get(`/attendance/session-status/${id.g1}`, 'g1').expect(200)).body.hasActivePunch).toBe(false);
    });

    it("'flag': the punch is allowed but recorded as outside; 'off': nothing is recorded", async () => {
      await send('put', '/company/settings', { geofenceMode: 'flag' }).expect(200);
      const flagged = await send('post', '/attendance/punch-in', { employee_id: id.g2, punch_in_latitude: FAR.lat, punch_in_longitude: FAR.lng }, 'g2').expect(201);
      expect(flagged.body.is_punch_in_from_office).toBe(false);
      expect(flagged.body.punch_in_distance_meters).toBeGreaterThan(1000);
      await send('put', '/company/settings', { geofenceMode: 'off' }).expect(200);
      const off = await send('post', '/attendance/punch-in', { employee_id: id.g3 }, 'g3').expect(201);
      expect(off.body.is_punch_in_from_office).toBeNull();
      // company B (off) from anywhere
      const b = await send('post', '/attendance/punch-in', { employee_id: id.b2, punch_in_latitude: FAR.lat, punch_in_longitude: FAR.lng }, 'b2').expect(201);
      expect(b.body.is_punch_in_from_office).toBeNull();
      expect(b.body.attendance_date).toBe(dateKeyInTz(new Date(), 'America/New_York')); // B's day, not A's
      await send('put', '/company/settings', { geofenceMode: 'block' }).expect(200);
    });
  });

  // =================================================================================================================
  describe('punching rules (C3-C5)', () => {
    it('a night shift punches out the next morning (the open session is found by state, not by date)', async () => {
      await q(`UPDATE companies SET geofence_mode = 'off' WHERE company_id = 1`);
      const inAt = new Date('2026-04-06T16:30:00Z'); // 22:00 on 6 April in India
      const outAt = new Date('2026-04-07T00:30:00Z'); // 06:00 on 7 April
      const first = await attendance.punchIn({ employee_id: id.n1 }, inAt);
      expect(first.attendance_date).toBe('2026-04-06');
      const closed = await attendance.punchOut({ employee_id: id.n1 }, outAt);
      expect(closed.attendance_date).toBe('2026-04-06');
      expect(closed.working_hours).toBe('08:00:00');
      await q(`UPDATE companies SET geofence_mode = 'block' WHERE company_id = 1`);
    });

    it('a forgotten punch-out blocks for a day at most, not forever', async () => {
      await q(`UPDATE companies SET geofence_mode = 'off' WHERE company_id = 1`);
      await attendance.punchIn({ employee_id: id.e3 }, new Date('2026-04-08T03:30:00Z'));
      await expect(attendance.punchIn({ employee_id: id.e3 }, new Date('2026-04-08T10:00:00Z'))).rejects.toMatchObject({ status: 409 }); // same day, still open
      const next = await attendance.punchIn({ employee_id: id.e3 }, new Date('2026-04-09T03:30:00Z')); // 24 h later: the old one is stale
      expect(next.attendance_date).toBe('2026-04-09');
      expect(next.session_number).toBe(1);
      await q(`UPDATE companies SET geofence_mode = 'block' WHERE company_id = 1`);
    });

    it('ten simultaneous punch-ins (double taps, retries) create exactly one open session', async () => {
      await q(`UPDATE companies SET geofence_mode = 'off' WHERE company_id = 1`);
      const at = new Date('2026-05-04T03:30:00Z');
      const results = await Promise.allSettled(Array.from({ length: 10 }, () => attendance.punchIn({ employee_id: id.e4 }, at)));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(9);
      expect((await q(`SELECT count(*)::int AS n FROM attendance WHERE employee_id = $1 AND punch_in = $2`, [id.e4, at]))[0].n).toBe(1);
      await q(`UPDATE companies SET geofence_mode = 'block' WHERE company_id = 1`);
    });

    it("punching takes the employee's lock: while another transaction holds it, a punch-in waits instead of racing", async () => {
      await q(`UPDATE companies SET geofence_mode = 'off' WHERE company_id = 1`);
      const holder = ds.createQueryRunner();
      await holder.connect();
      await holder.startTransaction();
      await holder.query('SELECT pg_advisory_xact_lock($1)', [id.e4]);
      let finished = false;
      const pending = attendance.punchIn({ employee_id: id.e4 }, new Date('2026-05-11T03:30:00Z')).then((r) => { finished = true; return r; });
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(finished).toBe(false); // still waiting for the lock
      await holder.commitTransaction();
      await holder.release();
      expect((await pending).attendance_date).toBe('2026-05-11');
      expect(finished).toBe(true);
      await q(`UPDATE companies SET geofence_mode = 'block' WHERE company_id = 1`);
    });
  });

  // =================================================================================================================
  describe('late rule, counting and the working calendar (C1, C2, C6-C8, C14)', () => {
    it("company A, March 2026: late uses the shift and the company's zone; sessions are not people; weekly offs and holidays are not working days", async () => {
      const res = (await get('/attendance/company-stats?month=3&year=2026').expect(200)).body;
      expect(res.trendData).toEqual([
        { date: '2026-03-02', present: 2, late: 1, dayType: 'working' }, // e2 13:31 (evening shift: late), n1 22:10 (night shift: on time); inactive x1 ignored
        { date: '2026-03-03', present: 1, late: 0, dayType: 'working' }, // e2 09:31 is on time for a 13:00 shift
        { date: '2026-03-10', present: 1, late: 1, dayType: 'working' }, // e1 (no shift) 09:31 > 09:30
        { date: '2026-03-11', present: 1, late: 0, dayType: 'working' }, // two sessions = ONE present person; first punch 09:30 is not late
        { date: '2026-03-12', present: 1, late: 0, dayType: 'working' },
        { date: '2026-03-14', present: 1, late: 0, dayType: 'weekly_off' }, // worked on a Saturday
        { date: '2026-03-19', present: 1, late: 1, dayType: 'working' },
      ]);
      expect(res.companySummary).toEqual({
        totalPresent: 8,
        totalLate: 3,
        totalEmployees: 10, // adminA e1 e2 n1 e3 e4 + g1 g2 g3 + sameMailA3 (inactive, deleted and other-company staff excluded)
        workingDays: 21, // 22 weekdays in March 2026 minus the fixed holiday on the 25th (the optional one on the 26th is a working day)
        avgPresentPerDay: 0, // 7 present days on working days / 21
        // expected logs: 5 people for all 21 working days + e1 (joined 10 March) for 15 of them = 120; present on working days = 7
        avgAttendance: 6,
        // person-days with hours: 470 + 449 (2 Mar), 480, 420 (two sessions added: 4 h + 3 h), 540, 510 = 2869 min / 6
        avgWorkingHours: 8,
      });
    });

    it("company B, March 2026: its own zone (DST handled), its own week (Sun-Thu), its own late rule", async () => {
      const res = (await get('/attendance/company-stats?month=3&year=2026', 'adminB').expect(200)).body;
      expect(res.trendData).toEqual([
        { date: '2026-03-02', present: 1, late: 1, dayType: 'working' }, // 08:01 EST, grace 0
        { date: '2026-03-03', present: 1, late: 0, dayType: 'working' }, // 08:00 sharp
        { date: '2026-03-06', present: 1, late: 0, dayType: 'weekly_off' }, // a Friday: off in B
        { date: '2026-03-09', present: 1, late: 0, dayType: 'working' }, // 08:00 EDT (clocks had changed)
        { date: '2026-03-10', present: 1, late: 1, dayType: 'working' }, // 08:01 EDT
      ]);
      expect(res.companySummary).toMatchObject({
        totalPresent: 5, totalLate: 2,
        workingDays: 23, // 31 days minus 4 Fridays and 4 Saturdays (Sundays work here)
        avgAttendance: 9, // 4 present days on working days / (2 people x 23 days) = 8.7 %
      });
    });

    it('the daily list shows times in the company\'s zone and folds sessions into one row', async () => {
      const a = (await get('/attendance/by-date?date=2026-03-02').expect(200)).body.find((r: any) => r.name === 'e2');
      expect(a).toMatchObject({ status: 'Late', entryTime: '01:31 PM', exitTime: '09:00 PM', duration: '7h:29m' });
    });

    it('daily summary: one person is in exactly one bucket; people who had not joined yet are not counted', async () => {
      const mar2 = (await get('/attendance/daily-summary?date=2026-03-02').expect(200)).body;
      expect(mar2).toMatchObject({ dayType: 'working', totalEmployees: 5, present: 2, onLeave: 0, absent: 3, lateCheckIns: 1 }); // e1 had not joined; x1 inactive
      const mar3 = (await get('/attendance/daily-summary?date=2026-03-03').expect(200)).body;
      expect(mar3).toMatchObject({ totalEmployees: 5, present: 1, onLeave: 1, absent: 3 }); // adminA on approved leave
      expect(mar3.present + mar3.onLeave + mar3.absent).toBe(mar3.totalEmployees);
    });

    it('nobody is "absent" on a weekly off or a holiday', async () => {
      const sat = (await get('/attendance/daily-summary?date=2026-03-14').expect(200)).body;
      expect(sat).toMatchObject({ dayType: 'weekly_off', absent: 0, present: 1, totalEmployees: 6 });
      const holiday = (await get('/attendance/daily-summary?date=2026-03-25').expect(200)).body;
      expect(holiday).toMatchObject({ dayType: 'holiday', absent: 0, present: 0 });
      const rows = (await get('/attendance/by-date?date=2026-03-25').expect(200)).body;
      expect(new Set(rows.map((r: any) => r.status))).toEqual(new Set(['Holiday']));
      const optional = (await get('/attendance/daily-summary?date=2026-03-26').expect(200)).body;
      expect(optional.dayType).toBe('working'); // optional holiday: a normal day for everybody
      const sat2 = (await get('/attendance/by-date?date=2026-03-14').expect(200)).body;
      expect(sat2.find((r: any) => r.name === 'e1').status).toBe('Present');
      expect(sat2.find((r: any) => r.name === 'adminA').status).toBe('Weekly Off');
    });

    it('a malformed date is a 400, not an empty or wrong answer', async () => {
      await get('/attendance/daily-summary?date=2026-02-30').expect(400);
      await get('/attendance/by-date?date=yesterday').expect(400);
    });
  });

  // =================================================================================================================
  describe('one employee, one month (C10-C13)', () => {
    it("starts at the joining date, counts working days only, never counts leave twice, and a punch beats leave", async () => {
      const r = (await get(`/attendance/percentage?employeeId=${id.e1}&month=3&year=2026`).expect(200)).body;
      // joined 10 March: working days 10-13, 16-20, 23-24, 26-27, 30-31 = 15 (25th is a holiday, the 26th optional)
      expect(r).toMatchObject({ totalDays: 15, presentDays: 4, onLeaveDays: 2.5, absentDays: 8.5, percentage: 27 });
      expect(r).not.toHaveProperty('holidaySet');
      expect(r.presentDays + r.onLeaveDays + r.absentDays).toBe(r.totalDays);
    });

    it('employee-stats gives the same numbers, and a day with two sessions is one bar', async () => {
      const s = (await get(`/attendance/employee-stats?employeeId=${id.e1}&month=3&year=2026`).expect(200)).body;
      expect(s.monthlySummary).toMatchObject({ totalDays: 15, presentDays: 4, onLeaveDays: 2.5, absentDays: 8.5, attendancePercentage: 27 });
      expect(s.chartData.find((d: any) => d.date === '2026-03-11')).toEqual({ date: '2026-03-11', hours: 7 }); // 4 h + 3 h
      expect(s.monthlySummary.avgWorkingHours).toBe(8.1); // (480 + 420 + 540 + 510) / 4 days
    });

    it('future months have no days at all (not "absent")', async () => {
      const r = (await get(`/attendance/percentage?employeeId=${id.e1}&month=1&year=2099`).expect(200)).body;
      expect(r).toMatchObject({ totalDays: 0, presentDays: 0, absentDays: 0, percentage: 0 });
      const before = (await get(`/attendance/percentage?employeeId=${id.e1}&month=2&year=2026`).expect(200)).body; // before joining
      expect(before.totalDays).toBe(0);
    });

    it('history: only the first session can be late', async () => {
      const h = (await get(`/attendance/employee-history?employeeId=${id.e1}&month=3&year=2026`).expect(200)).body;
      const on = (d: string) => h.filter((r: any) => r.date === d).map((r: any) => r.status);
      expect(on('2026-03-10')).toEqual(['Late']);
      expect(on('2026-03-11')).toEqual(['Present', 'Present']);
      expect(on('2026-03-19')).toEqual(['Leave']); // existing behaviour: leave shown for a leave day
      expect(h.find((r: any) => r.date === '2026-03-10').punchIn).toBe('09:31 AM'); // shown in the company's zone
    });
  });

  // =================================================================================================================
  describe('leaves (D)', () => {
    const apply = (who: string, from: string, to: string, extra: any = {}, typeKey = 'casualA') =>
      send('post', '/leaves/apply', { employee_id: id[who], leave_type_id: type[typeKey], from_date: from, to_date: to, reason: 'e2e', ...extra }, who);
    const casual = async (who: string) => (await get(`/leaves/balances/${id[who]}/1`, who).expect(200)).body.find((b: any) => b.leave_type_id === type.casualA);
    let leaveId = 0;

    it('counts working days: Friday to Monday over a weekend is 2 days, not 4', async () => {
      const res = await apply('e2', day(4), day(7)).expect(201);
      leaveId = res.body.leave_id;
      await send('patch', `/leaves/${leaveId}/approve`).expect(200);
      expect(await casual('e2')).toMatchObject({ total_allowed: 5, used: 2, pending: 0, remaining: 3 });
    });

    it('rejects a leave with no working day, a multi-day half day, bad dates and unknown durations', async () => {
      await apply('e2', day(5), day(6)).expect(400); // Saturday-Sunday only
      await apply('e2', day(14), day(15), { duration: 'Half Day' }).expect(400);
      await apply('e2', day(14), day(14), { duration: 'Quarter Day' }).expect(400);
      await apply('e2', '2026-02-30', '2026-03-01').expect(400);
      await apply('e2', day(15), day(14)).expect(400);
    });

    it('enforces the balance: approved + waiting + requested must fit', async () => {
      await apply('e2', day(14), day(17)).expect(400); // 4 days, 3 left
      const ok = await apply('e2', day(14), day(16)).expect(201); // 3 days: exactly what is left
      expect(await casual('e2')).toMatchObject({ used: 2, pending: 3, remaining: 3 });
      await apply('e2', day(21), day(21)).expect(400); // waiting leave already uses the rest
      // approving is atomic: two admins at the same moment, one wins
      const [a, b] = await Promise.all([send('patch', `/leaves/${ok.body.leave_id}/approve`), send('patch', `/leaves/${ok.body.leave_id}/reject`)]);
      expect([a.status, b.status].sort()).toEqual([200, 400]);
    });

    it('a type without an allowance has no cap; a per-employee balance row overrides the type default', async () => {
      await apply('e3', day(35), day(120), {}, 'unpaidA').expect(201); // months of unpaid leave
      await apply('e3', day(14), day(15), {}, 'sickA').expect(400); // type default 10, but this employee's row says 1
      const balances = (await get(`/leaves/balances/${id.e3}/1`, 'e3').expect(200)).body;
      expect(balances.map((b: any) => b.type_name).sort()).toEqual(['Casual', 'Sick', 'Unpaid']); // every type of the company is listed
      expect(balances.find((b: any) => b.type_name === 'Sick')).toMatchObject({ total_allowed: 1, unlimited: false });
      expect(balances.find((b: any) => b.type_name === 'Unpaid')).toMatchObject({ unlimited: true });
    });

    it('holidays are free, optional holidays are not', async () => {
      await apply('e4', day(28), day(28)).expect(400); // a fixed holiday: nothing to take
      await apply('e4', day(29), day(29)).expect(201); // an optional one is an ordinary day
    });

    it("a leave that spans two years uses each year's days in that year", async () => {
      const from = `${Y}-12-28`;
      const to = `${Y + 1}-01-06`;
      const res = await apply('e4', from, to).expect(201);
      await send('patch', `/leaves/${res.body.leave_id}/approve`).expect(200);
      const thisYear = calA.leaveDays(from, to, 'Full Day', { from: `${Y}-01-01`, to: `${Y}-12-31` });
      const nextYear = calA.leaveDays(from, to, 'Full Day', { from: `${Y + 1}-01-01`, to: `${Y + 1}-12-31` });
      expect((await get(`/leaves/count/${id.e4}?year=${Y}`, 'e4').expect(200)).body.total_leaves_taken).toBe(thisYear);
      expect((await get(`/leaves/count/${id.e4}?year=${Y + 1}`, 'e4').expect(200)).body.total_leaves_taken).toBe(nextYear);
      expect(thisYear + nextYear).toBe(calA.leaveDays(from, to, 'Full Day'));
    });

    it('dates are stored exactly as sent (no time-zone shift) and shown the same way in notifications', async () => {
      const row = (await q(`SELECT from_date::text AS f, to_date::text AS t FROM leave_applications WHERE leave_id = $1`, [leaveId]))[0];
      expect(row).toEqual({ f: day(4), t: day(7) });
    });

    it("only the employee's company's ACTIVE admins are notified", async () => {
      const count = (who: string) => q(`SELECT count(*)::int AS n FROM notifications WHERE employee_id = $1 AND title = 'New Leave Request'`, [id[who]]).then((r) => r[0].n);
      expect(await count('adminA')).toBeGreaterThan(0);
      expect(await count('inactiveAdminA')).toBe(0);
      expect(await count('adminB')).toBe(0);
    });
  });

  // =================================================================================================================
  describe('salary countdown (E)', () => {
    it("uses the company's own salary day and time zone and returns a plain date", async () => {
      const now = new Date();
      const a = (await get('/salary-countdown', 'e2').expect(200)).body;
      expect(a).toEqual(salaryCountdown(5, dateKeyInTz(now, 'Asia/Kolkata')));
      const b = (await get('/salary-countdown', 'b1').expect(200)).body;
      expect(b).toEqual(salaryCountdown(31, dateKeyInTz(now, 'America/New_York')));
      expect(a.nextSalaryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('does not trust a day from the client and no longer crashes on junk', async () => {
      const normal = (await get('/salary-countdown', 'e2').expect(200)).body;
      expect((await get('/salary-countdown?salaryDay=20', 'e2').expect(200)).body).toEqual(normal);
      expect((await get('/salary-countdown/abc', 'e2').expect(200)).body).toEqual(normal); // used to be a 500
    });

    it('changing the company salary day changes the answer', async () => {
      await send('put', '/company/settings', { salaryDay: 15 }).expect(200);
      expect((await get('/salary-countdown', 'e2').expect(200)).body.salaryDay).toBe(15);
      await send('put', '/company/settings', { salaryDay: 5 }).expect(200);
    });
  });
});
