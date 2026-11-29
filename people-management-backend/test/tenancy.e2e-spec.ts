/**
 * Multi-tenant and role-based access tests against a real PostgreSQL database (`peopleo_e2e`, created on demand).
 *
 * Two companies (A and B) are seeded. The tests prove that:
 *  1. every route in the API is classified in ROUTE_POLICY (a new route without a decision fails the build),
 *  2. no route works without a valid token,
 *  3. employees cannot use admin routes,
 *  4. nobody can read, change or delete another company's data, and cannot reach it with a forged company id,
 *  5. role and company come from the database, not from the token (deactivation and demotion apply immediately),
 *  6. a company cannot lock itself out by losing its last administrator,
 *  7. the legitimate flows still work (so the tests cannot pass just because everything is denied).
 */
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { Company } from '../src/entities/company.entity';
import { Department } from '../src/entities/department.entity';
import { Designation } from '../src/entities/designation.entity';
import { Holiday } from '../src/entities/holiday.entity';
import { LeaveApplication } from '../src/entities/leave-application.entity';
import { LeaveType } from '../src/entities/leave-type.entity';
import { Notification } from '../src/entities/notification.entity';
import { Role } from '../src/entities/role.entity';
import { ShiftTiming } from '../src/entities/shift-timing.entity';
import { User } from '../src/entities/user.entity';
import { E2E_DB_NAME } from './setup-env';
import { ensureE2eDatabase } from './test-db';

const PASSWORD = 'Passw0rd!';

type Policy = 'public' | 'any' | 'admin' | 'self' | 'self-or-admin';

/**
 * The access decision for every route. "any" = any signed-in user, but only within their own company.
 * "self" = only the caller's own record. "self-or-admin" = own record, or any employee of the caller's company
 * if the caller is an admin. A route added to the API MUST be added here (see the coverage test).
 */
const ROUTE_POLICY: Record<string, Policy> = {
  'POST /auth/login': 'public',
  'POST /auth/accessToken': 'public',
  'POST /auth/home-page-details': 'self',
  'POST /auth/reset-password': 'self',

  'GET /company/settings': 'admin',
  'PUT /company/settings': 'admin',

  'GET /attendance/location-check': 'any',

  'GET /salary-countdown': 'any',
  'GET /salary-countdown/{day}': 'any',

  'POST /user': 'admin',
  'GET /user': 'admin',
  'GET /user/{id}': 'self-or-admin',
  'PATCH /user/{id}': 'self-or-admin',
  'DELETE /user/{id}': 'admin',

  'POST /departments': 'admin',
  'GET /departments': 'any',
  'GET /departments/{id}': 'any',
  'PUT /departments/{id}': 'admin',
  'DELETE /departments/{id}': 'admin',

  'POST /designations': 'admin',
  'GET /designations': 'any',
  'GET /designations/{id}': 'any',
  'PUT /designations/{id}': 'admin',
  'DELETE /designations/{id}': 'admin',

  'POST /shift-timings': 'admin',
  'GET /shift-timings': 'any',
  'GET /shift-timings/{id}': 'any',
  'PUT /shift-timings/{id}': 'admin',
  'DELETE /shift-timings/{id}': 'admin',

  'POST /leave-types': 'admin',
  'GET /leave-types': 'any',
  'GET /leave-types/{id}': 'any',
  'PUT /leave-types/{id}': 'admin',
  'DELETE /leave-types/{id}': 'admin',

  'POST /holidays': 'admin',
  'GET /holidays': 'any',
  'GET /holidays/year/{year}': 'any',
  'GET /holidays/{id}': 'any',
  'PUT /holidays/{id}': 'admin',
  'DELETE /holidays/{id}': 'admin',

  'POST /attendance/punch-in': 'self',
  'POST /attendance/punch-out': 'self',
  'GET /attendance/session-status/{employeeId}': 'self-or-admin',
  'GET /attendance/daily-summary': 'admin',
  'GET /attendance/by-date': 'admin',
  'GET /attendance/percentage': 'self-or-admin',
  'GET /attendance/employee-stats': 'self-or-admin',
  'GET /attendance/employee-history': 'self-or-admin',
  'GET /attendance/company-stats': 'admin',

  'POST /leaves/apply': 'self',
  'GET /leaves/employee/{id}': 'self-or-admin',
  'GET /leaves/balances/{employeeId}/{companyId}': 'self-or-admin',
  'GET /leaves/pending/{companyId}': 'admin',
  'PATCH /leaves/{id}/approve': 'admin',
  'PATCH /leaves/{id}/reject': 'admin',
  'GET /leaves/count/{employeeId}': 'self-or-admin',
  'GET /leaves/pending-count/{companyId}': 'admin',

  'GET /notifications/{employeeId}': 'self',
  'PATCH /notifications/{employeeId}/read-all': 'self',
  'PATCH /notifications/{id}/read': 'self',
};

interface Tenant {
  company: number;
  admin: number;
  emp1: number;
  emp2: number;
  dept: number;
  desig: number;
  shift: number;
  leaveType: number;
  holiday: number;
  leave: number;
  notif: number;
}

describe('Tenant isolation and role-based access (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let server: any;
  let A: Tenant;
  let B: Tenant;
  let passwordHash: string;
  const token: Record<string, string> = {};

  // ---------- helpers ----------
  const call = (method: string, url: string, who?: string, body?: object) => {
    let r = (request(server) as any)[method.toLowerCase()](url);
    if (who) r = r.set('Authorization', `Bearer ${token[who]}`);
    return body !== undefined ? r.send(body) : r.send({});
  };
  const q = async (sql: string, params: any[] = []) => ds.query(sql, params);
  const scalar = async (sql: string, params: any[] = []) => {
    const rows = await q(sql, params);
    return rows[0] ? Object.values(rows[0])[0] : undefined;
  };

  async function seedTenant(
    label: string,
    phonePrefix: string,
    roles: { admin: number; employee: number },
  ): Promise<Tenant> {
    const company = await ds
      .getRepository(Company)
      .save({ name: `Company ${label}` } as any);
    const mkUser = (
      roleId: number,
      name: string,
      phone: string,
      code: string,
    ) =>
      ds.getRepository(User).save({
        companyId: company.id,
        roleId,
        fullName: name,
        email: `${phone}@e2e.test`,
        phoneNumber: phone,
        employeeCode: code,
        password: passwordHash,
        isActive: true,
        isDeleted: false,
        dob: new Date('1990-01-01'),
        gender: 'Male',
        joiningDate: '2024-01-01',
      } as any);
    const admin = await mkUser(
      roles.admin,
      `${label} Admin`,
      `${phonePrefix}01`,
      `${label}-ADM`,
    );
    const emp1 = await mkUser(
      roles.employee,
      `${label} Employee One`,
      `${phonePrefix}02`,
      `${label}-E1`,
    );
    const emp2 = await mkUser(
      roles.employee,
      `${label} Employee Two`,
      `${phonePrefix}03`,
      `${label}-E2`,
    );
    const dept = await ds
      .getRepository(Department)
      .save({ name: `${label} Dept`, company_id: company.id } as any);
    const desig = await ds
      .getRepository(Designation)
      .save({ name: `${label} Desig`, company_id: company.id } as any);
    const shift = await ds.getRepository(ShiftTiming).save({
      company_id: company.id,
      shift_name: `${label} Shift`,
      from_time: '09:00:00',
      to_time: '17:00:00',
      is_night_shift: false,
    } as any);
    const leaveType = await ds.getRepository(LeaveType).save({
      company_id: company.id,
      type_name: `${label} Casual`,
      description: 'x',
      leave_balance: 12,
    } as any);
    const holiday = await ds.getRepository(Holiday).save({
      company_id: company.id,
      holiday_date: '2026-01-26',
      name: `${label} Holiday`,
      is_optional: false,
    } as any);
    const leave = await ds.getRepository(LeaveApplication).save({
      employee_id: emp1.id,
      leave_type_id: leaveType.leave_type_id,
      from_date: '2026-03-02',
      to_date: '2026-03-03',
      status: 'Pending',
      duration: 'Full Day',
      applied_at: new Date(),
    } as any);
    const notif = await ds.getRepository(Notification).save({
      employeeId: emp1.id,
      title: `${label} note`,
      message: 'hello',
      type: 'info',
    } as any);
    return {
      company: company.id,
      admin: admin.id,
      emp1: emp1.id,
      emp2: emp2.id,
      dept: dept.department_id,
      desig: desig.designation_id,
      shift: shift.shift_id,
      leaveType: leaveType.leave_type_id,
      holiday: holiday.holiday_id,
      leave: leave.leave_id,
      notif: notif.id,
    };
  }

  async function seed() {
    expect(ds.options.database).toBe(E2E_DB_NAME); // never wipe anything but the e2e database
    // Many tables reference companies without a real foreign key, so truncate every table, not just the parents.
    const tables: Array<{ tablename: string }> = await q(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    await q(
      `TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );
    const roles = ds.getRepository(Role);
    const admin = await roles.save({ roleName: 'Admin' } as any);
    const employee = await roles.save({ roleName: 'Employee' } as any);
    A = await seedTenant('A', '91000000', {
      admin: admin.id,
      employee: employee.id,
    });
    B = await seedTenant('B', '92000000', {
      admin: admin.id,
      employee: employee.id,
    });
  }

  async function login(phone: string): Promise<string> {
    const res = await request(server)
      .post('/auth/login')
      .send({ phone, password: PASSWORD })
      .expect(201);
    return res.body.accessToken;
  }

  /** Fills `{params}` of a documented path with ids that belong to company A (so only the policy can deny it). */
  function urlFor(path: string): string {
    const byPrefix = (p: string) =>
      p.startsWith('/user')
        ? A.emp2
        : p.startsWith('/departments')
          ? A.dept
          : p.startsWith('/designations')
            ? A.desig
            : p.startsWith('/shift-timings')
              ? A.shift
              : p.startsWith('/leave-types')
                ? A.leaveType
                : p.startsWith('/holidays')
                  ? A.holiday
                  : p.startsWith('/leaves')
                    ? A.leave
                    : p.startsWith('/notifications')
                      ? A.notif
                      : 1;
    return path
      .replace('{companyId}', String(A.company))
      .replace('{employeeId}', String(A.emp1))
      .replace('{year}', '2026')
      .replace('{day}', '1')
      .replace('{id}', String(byPrefix(path)));
  }

  beforeAll(async () => {
    await ensureE2eDatabase();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();
    ds = app.get(DataSource);
    expect(ds.options.database).toBe(E2E_DB_NAME);
    await ds.synchronize(true); // drop and recreate the schema of the e2e database
    passwordHash = await bcrypt.hash(PASSWORD, 4);
    await seed();
    token.adminA = await login('9100000001');
    token.emp1A = await login('9100000002');
    token.emp2A = await login('9100000003');
    token.adminB = await login('9200000001');
    token.empB = await login('9200000002');
  });

  beforeEach(async () => {
    await seed(); // ids restart identically, so the tokens above stay valid
  });

  afterAll(async () => {
    await app?.close();
  });

  // ---------- 1. every route is classified ----------
  describe('route coverage', () => {
    it('every route of the API has an access decision in ROUTE_POLICY (and none is stale)', () => {
      const doc = SwaggerModule.createDocument(
        app,
        new DocumentBuilder().build(),
      );
      const actual = new Set<string>();
      for (const [path, ops] of Object.entries(doc.paths)) {
        for (const method of Object.keys(ops))
          actual.add(`${method.toUpperCase()} ${path}`);
      }
      const documented = new Set(Object.keys(ROUTE_POLICY));
      const unclassified = [...actual].filter((r) => !documented.has(r)).sort();
      const stale = [...documented].filter((r) => !actual.has(r)).sort();
      expect({ unclassified, stale }).toEqual({ unclassified: [], stale: [] });
    });
  });

  // ---------- 2. authentication ----------
  describe('authentication', () => {
    const protectedRoutes = Object.entries(ROUTE_POLICY).filter(
      ([, p]) => p !== 'public',
    );

    it.each(protectedRoutes)(
      '%s rejects a request with no token (401)',
      async (route) => {
        const [method, path] = route.split(' ');
        await call(method, urlFor(path)).expect(401);
      },
    );

    it.each(protectedRoutes)(
      '%s rejects a garbage token (401)',
      async (route) => {
        const [method, path] = route.split(' ');
        const r = (request(server) as any)
          [method.toLowerCase()](urlFor(path))
          .set('Authorization', 'Bearer not.a.jwt');
        await r.send({}).expect(401);
      },
    );

    it('rejects non-Bearer schemes, tokens signed with the wrong secret, expired tokens and unknown users', async () => {
      const jwt = new JwtService({});
      const forge = (
        secret: string,
        payload: object,
        opts: object = { expiresIn: '1h' },
      ) => jwt.sign(payload, { secret, ...opts });
      const bad = [
        `Basic ${Buffer.from('a:b').toString('base64')}`,
        `Bearer ${forge(process.env.JWT_SECRET_KEY!, { sub: A.admin })}`, // the module's default secret
        `Bearer ${forge(process.env.JWT_REFRESH_SECRET!, { sub: A.admin })}`, // a refresh-secret token is not an access token
        `Bearer ${forge(process.env.JWT_ACCESS_SECRET!, { sub: A.admin }, { expiresIn: '-10s' })}`,
        `Bearer ${forge(process.env.JWT_ACCESS_SECRET!, { sub: 999999 })}`, // valid signature, user does not exist
        `Bearer ${forge(process.env.JWT_ACCESS_SECRET!, { sub: 'abc' })}`,
        `Bearer ${forge(process.env.JWT_ACCESS_SECRET!, { companyId: A.company })}`, // no subject
      ];
      for (const h of bad) {
        await request(server).get('/user').set('Authorization', h).expect(401);
      }
    });

    it('login and refresh are public and work', async () => {
      const res = await request(server)
        .post('/auth/login')
        .send({ phone: '9100000001', password: PASSWORD })
        .expect(201);
      const refreshed = await request(server)
        .post('/auth/accessToken')
        .send({ refreshToken: res.body.refreshToken })
        .expect(201);
      await request(server)
        .get(`/user/${A.admin}`)
        .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
        .expect(200);
    });
  });

  // ---------- 3. employees cannot use admin routes ----------
  describe('admin-only routes', () => {
    const adminRoutes = Object.entries(ROUTE_POLICY).filter(
      ([, p]) => p === 'admin',
    );
    it.each(adminRoutes)(
      '%s is forbidden for an employee (403)',
      async (route) => {
        const [method, path] = route.split(' ');
        await call(method, urlFor(path), 'emp1A').expect(403);
      },
    );
  });

  // ---------- 4. cross-company attacks ----------
  interface Attack {
    name: string;
    who: 'adminA' | 'emp1A';
    method: string;
    url: () => string;
    body?: () => object;
    status: number;
    unchanged?: () => Promise<void>;
  }
  const nameOf = (table: string, idCol: string, id: number, col: string) =>
    scalar(`SELECT ${col} FROM ${table} WHERE ${idCol} = $1`, [id]);

  const attacks: Attack[] = [
    // employees
    {
      name: "read another company's employee",
      who: 'adminA',
      method: 'GET',
      url: () => `/user/${B.emp1}`,
      status: 404,
    },
    {
      name: "edit another company's employee",
      who: 'adminA',
      method: 'PATCH',
      url: () => `/user/${B.emp1}`,
      body: () => ({ full_name: 'HACKED' }),
      status: 404,
      unchanged: async () =>
        expect(
          await nameOf('employees', 'employee_id', B.emp1, 'full_name'),
        ).toBe('B Employee One'),
    },
    {
      name: "delete another company's employee",
      who: 'adminA',
      method: 'DELETE',
      url: () => `/user/${B.emp1}`,
      status: 404,
      unchanged: async () =>
        expect(
          await nameOf('employees', 'employee_id', B.emp1, 'is_deleted'),
        ).toBe(false),
    },
    {
      name: 'create an employee inside another company',
      who: 'adminA',
      method: 'POST',
      url: () => '/user',
      status: 403,
      body: () => ({
        full_name: 'Intruder',
        phone_number: '9300000001',
        email: 'i@e2e.test',
        company_id: B.company,
        role_id: 2,
        password: PASSWORD,
      }),
      unchanged: async () =>
        expect(
          await scalar(
            `SELECT count(*)::int FROM employees WHERE full_name = 'Intruder'`,
          ),
        ).toBe(0),
    },
    {
      name: "create an employee using another company's department",
      who: 'adminA',
      method: 'POST',
      url: () => '/user',
      status: 404,
      body: () => ({
        full_name: 'Intruder',
        phone_number: '9300000001',
        email: 'i@e2e.test',
        company_id: A.company,
        role_id: 2,
        password: PASSWORD,
        department_id: B.dept,
      }),
      unchanged: async () =>
        expect(
          await scalar(
            `SELECT count(*)::int FROM employees WHERE full_name = 'Intruder'`,
          ),
        ).toBe(0),
    },
    {
      name: "create an employee using another company's shift",
      who: 'adminA',
      method: 'POST',
      url: () => '/user',
      status: 404,
      body: () => ({
        full_name: 'Intruder',
        phone_number: '9300000001',
        email: 'i@e2e.test',
        company_id: A.company,
        role_id: 2,
        password: PASSWORD,
        shift_id: B.shift,
      }),
    },
    // master data (same shape for each resource)
    ...(
      [
        ['departments', 'dept', 'department_id', 'name', { name: 'HACKED' }],
        ['designations', 'desig', 'designation_id', 'name', { name: 'HACKED' }],
        [
          'shift-timings',
          'shift',
          'shift_id',
          'shift_name',
          {
            shift_name: 'HACKED',
            from_time: '01:00:00',
            to_time: '02:00:00',
            is_night_shift: false,
          },
        ],
        [
          'leave-types',
          'leaveType',
          'leave_type_id',
          'type_name',
          { type_name: 'HACKED', description: 'x', leave_balance: 99 },
        ],
        [
          'holidays',
          'holiday',
          'holiday_id',
          'name',
          { name: 'HACKED', holiday_date: '2026-05-05', is_optional: false },
        ],
      ] as Array<[string, keyof Tenant, string, string, object]>
    ).flatMap(([path, key, idCol, nameCol, patch]): Attack[] => {
      const table = (
        {
          departments: 'departments',
          designations: 'designations',
          'shift-timings': 'shift_timings',
          'leave-types': 'leave_types',
          holidays: 'holidays',
        } as any
      )[path];
      const before = () => nameOf(table, idCol, B[key] as number, nameCol);
      return [
        {
          name: `list ${path} of another company with its id`,
          who: 'adminA',
          method: 'GET',
          url: () => `/${path}?companyId=${B.company}`,
          status: 403,
        },
        {
          name: `read another company's ${path} record`,
          who: 'adminA',
          method: 'GET',
          url: () => `/${path}/${B[key]}`,
          status: 404,
        },
        {
          name: `edit another company's ${path} record`,
          who: 'adminA',
          method: 'PUT',
          url: () => `/${path}/${B[key]}`,
          status: 404,
          body: () => ({ ...patch, company_id: A.company }),
          unchanged: async () => expect(await before()).not.toBe('HACKED'),
        },
        {
          name: `move my ${path} record into another company`,
          who: 'adminA',
          method: 'PUT',
          url: () => `/${path}/${A[key]}`,
          status: 403,
          body: () => ({ ...patch, company_id: B.company }),
          unchanged: async () =>
            expect(
              await scalar(
                `SELECT company_id FROM ${table} WHERE ${idCol} = $1`,
                [A[key]],
              ),
            ).toBe(A.company),
        },
        {
          name: `delete another company's ${path} record`,
          who: 'adminA',
          method: 'DELETE',
          url: () => `/${path}/${B[key]}`,
          status: 404,
          unchanged: async () =>
            expect(
              await scalar(
                `SELECT count(*)::int FROM ${table} WHERE ${idCol} = $1`,
                [B[key]],
              ),
            ).toBe(1),
        },
        {
          name: `create ${path} inside another company`,
          who: 'adminA',
          method: 'POST',
          url: () => `/${path}`,
          status: 403,
          body: () => ({ ...patch, company_id: B.company }),
          unchanged: async () =>
            expect(
              await scalar(
                `SELECT count(*)::int FROM ${table} WHERE company_id = $1 AND ${nameCol} = 'HACKED'`,
                [B.company],
              ),
            ).toBe(0),
        },
      ];
    }),
    {
      name: "list another company's holidays for a year",
      who: 'adminA',
      method: 'GET',
      url: () => `/holidays/year/2026?companyId=${B.company}`,
      status: 403,
    },
    // attendance
    {
      name: 'daily summary of another company',
      who: 'adminA',
      method: 'GET',
      url: () =>
        `/attendance/daily-summary?date=2026-01-05&company_id=${B.company}`,
      status: 403,
    },
    {
      name: 'attendance by date of another company',
      who: 'adminA',
      method: 'GET',
      url: () => `/attendance/by-date?date=2026-01-05&company_id=${B.company}`,
      status: 403,
    },
    {
      name: 'company stats of another company',
      who: 'adminA',
      method: 'GET',
      url: () =>
        `/attendance/company-stats?companyId=${B.company}&month=1&year=2026`,
      status: 403,
    },
    {
      name: "session status of another company's employee",
      who: 'adminA',
      method: 'GET',
      url: () => `/attendance/session-status/${B.emp1}`,
      status: 404,
    },
    {
      name: "attendance percentage of another company's employee",
      who: 'adminA',
      method: 'GET',
      url: () => `/attendance/percentage?employeeId=${B.emp1}&month=1`,
      status: 404,
    },
    {
      name: "employee stats of another company's employee",
      who: 'adminA',
      method: 'GET',
      url: () =>
        `/attendance/employee-stats?employeeId=${B.emp1}&month=1&year=2026`,
      status: 404,
    },
    {
      name: "employee history of another company's employee",
      who: 'adminA',
      method: 'GET',
      url: () =>
        `/attendance/employee-history?employeeId=${B.emp1}&month=1&year=2026`,
      status: 404,
    },
    {
      name: 'punch in for another employee (even as an admin)',
      who: 'adminA',
      method: 'POST',
      url: () => '/attendance/punch-in',
      status: 403,
      body: () => ({ employee_id: B.emp1, attendance_date: '2026-01-05' }),
      unchanged: async () =>
        expect(await scalar(`SELECT count(*)::int FROM attendance`)).toBe(0),
    },
    {
      name: "punch in using another company's shift",
      who: 'emp1A',
      method: 'POST',
      url: () => '/attendance/punch-in',
      status: 404,
      body: () => ({
        employee_id: A.emp1,
        attendance_date: '2026-01-05',
        shift_id: B.shift,
      }),
      unchanged: async () =>
        expect(await scalar(`SELECT count(*)::int FROM attendance`)).toBe(0),
    },
    {
      name: 'punch out for another employee',
      who: 'adminA',
      method: 'POST',
      url: () => '/attendance/punch-out',
      status: 403,
      body: () => ({ employee_id: B.emp1, attendance_date: '2026-01-05' }),
    },
    // leaves
    {
      name: "read another company's employee leaves",
      who: 'adminA',
      method: 'GET',
      url: () => `/leaves/employee/${B.emp1}`,
      status: 404,
    },
    {
      name: "leave balances of another company's employee",
      who: 'adminA',
      method: 'GET',
      url: () => `/leaves/balances/${B.emp1}/${A.company}`,
      status: 404,
    },
    {
      name: 'leave balances with another company id',
      who: 'adminA',
      method: 'GET',
      url: () => `/leaves/balances/${A.emp1}/${B.company}`,
      status: 403,
    },
    {
      name: 'pending leaves of another company',
      who: 'adminA',
      method: 'GET',
      url: () => `/leaves/pending/${B.company}`,
      status: 403,
    },
    {
      name: "approve another company's leave",
      who: 'adminA',
      method: 'PATCH',
      url: () => `/leaves/${B.leave}/approve`,
      status: 404,
      unchanged: async () =>
        expect(
          await nameOf('leave_applications', 'leave_id', B.leave, 'status'),
        ).toBe('Pending'),
    },
    {
      name: "reject another company's leave",
      who: 'adminA',
      method: 'PATCH',
      url: () => `/leaves/${B.leave}/reject`,
      status: 404,
      unchanged: async () =>
        expect(
          await nameOf('leave_applications', 'leave_id', B.leave, 'status'),
        ).toBe('Pending'),
    },
    {
      name: "leave count of another company's employee",
      who: 'adminA',
      method: 'GET',
      url: () => `/leaves/count/${B.emp1}`,
      status: 404,
    },
    {
      name: 'pending leave count of another company',
      who: 'adminA',
      method: 'GET',
      url: () => `/leaves/pending-count/${B.company}`,
      status: 403,
    },
    {
      name: "apply for leave on behalf of another company's employee",
      who: 'adminA',
      method: 'POST',
      url: () => '/leaves/apply',
      status: 403,
      body: () => ({
        employee_id: B.emp1,
        leave_type_id: A.leaveType,
        from_date: '2026-04-01',
        to_date: '2026-04-02',
      }),
    },
    {
      name: "apply for leave with another company's leave type",
      who: 'emp1A',
      method: 'POST',
      url: () => '/leaves/apply',
      status: 404,
      body: () => ({
        leave_type_id: B.leaveType,
        from_date: '2026-04-01',
        to_date: '2026-04-02',
      }),
      unchanged: async () =>
        expect(
          await scalar(
            `SELECT count(*)::int FROM leave_applications WHERE leave_type_id = $1`,
            [B.leaveType],
          ),
        ).toBe(1), // only the seeded one
    },
    // notifications (private even from administrators)
    {
      name: "read another company's notifications",
      who: 'adminA',
      method: 'GET',
      url: () => `/notifications/${B.emp1}`,
      status: 403,
    },
    {
      name: "read a colleague's notifications as an admin",
      who: 'adminA',
      method: 'GET',
      url: () => `/notifications/${A.emp1}`,
      status: 403,
    },
    {
      name: "mark another company's notifications read",
      who: 'adminA',
      method: 'PATCH',
      url: () => `/notifications/${B.emp1}/read-all`,
      status: 403,
    },
    {
      name: "mark another company's notification read",
      who: 'adminA',
      method: 'PATCH',
      url: () => `/notifications/${B.notif}/read`,
      status: 404,
      unchanged: async () =>
        expect(await nameOf('notifications', 'id', B.notif, 'is_read')).toBe(
          false,
        ),
    },
    // auth endpoints that take a user id
    {
      name: "home-page details of another company's user",
      who: 'adminA',
      method: 'POST',
      url: () => '/auth/home-page-details',
      status: 403,
      body: () => ({ userId: B.emp1, companyId: B.company }),
    },
    {
      name: 'home-page details with another company id',
      who: 'adminA',
      method: 'POST',
      url: () => '/auth/home-page-details',
      status: 403,
      body: () => ({ userId: A.admin, companyId: B.company }),
    },
    {
      name: "reset another company's user password",
      who: 'adminA',
      method: 'POST',
      url: () => '/auth/reset-password',
      status: 403,
      body: () => ({
        userId: B.emp1,
        currentPassword: PASSWORD,
        newPassword: 'NewPassw0rd!',
      }),
      unchanged: async () =>
        expect(
          await bcrypt.compare(
            PASSWORD,
            (await scalar(
              `SELECT password FROM employees WHERE employee_id = $1`,
              [B.emp1],
            )) as string,
          ),
        ).toBe(true),
    },
    // an ordinary employee reaching for other people's data
    {
      name: 'employee reads a colleague',
      who: 'emp1A',
      method: 'GET',
      url: () => `/user/${A.emp2}`,
      status: 403,
    },
    {
      name: 'employee reads an admin',
      who: 'emp1A',
      method: 'GET',
      url: () => `/user/${A.admin}`,
      status: 403,
    },
    {
      name: "employee reads another company's employee",
      who: 'emp1A',
      method: 'GET',
      url: () => `/user/${B.emp1}`,
      status: 403,
    },
    {
      name: 'employee lists everyone',
      who: 'emp1A',
      method: 'GET',
      url: () => '/user',
      status: 403,
    },
    {
      name: 'employee edits an admin',
      who: 'emp1A',
      method: 'PATCH',
      url: () => `/user/${A.admin}`,
      body: () => ({ role_id: 2, full_name: 'HACKED' }),
      status: 403,
      unchanged: async () =>
        expect(
          await nameOf('employees', 'employee_id', A.admin, 'full_name'),
        ).toBe('A Admin'),
    },
    {
      name: 'employee deletes an admin',
      who: 'emp1A',
      method: 'DELETE',
      url: () => `/user/${A.admin}`,
      status: 403,
    },
    {
      name: "employee reads another company's department",
      who: 'emp1A',
      method: 'GET',
      url: () => `/departments/${B.dept}`,
      status: 404,
    },
    {
      name: "employee lists another company's departments",
      who: 'emp1A',
      method: 'GET',
      url: () => `/departments?companyId=${B.company}`,
      status: 403,
    },
    {
      name: 'employee punches in for a colleague',
      who: 'emp1A',
      method: 'POST',
      url: () => '/attendance/punch-in',
      status: 403,
      body: () => ({ employee_id: A.emp2, attendance_date: '2026-01-05' }),
    },
    {
      name: "employee reads a colleague's leaves",
      who: 'emp1A',
      method: 'GET',
      url: () => `/leaves/employee/${A.emp2}`,
      status: 403,
    },
    {
      name: "employee reads a colleague's attendance stats",
      who: 'emp1A',
      method: 'GET',
      url: () =>
        `/attendance/employee-stats?employeeId=${A.emp2}&month=1&year=2026`,
      status: 403,
    },
    {
      name: 'employee approves a leave',
      who: 'emp1A',
      method: 'PATCH',
      url: () => `/leaves/${A.leave}/approve`,
      status: 403,
    },
    {
      name: "employee reads a colleague's notifications",
      who: 'emp1A',
      method: 'GET',
      url: () => `/notifications/${A.emp2}`,
      status: 403,
    },
  ];

  describe('cross-company and cross-employee attacks', () => {
    it.each(attacks.map((a) => [a.name, a] as const))(
      '%s',
      async (_name, a) => {
        const res = await call(a.method, a.url(), a.who, a.body?.());
        expect([a.name, res.status, res.body?.message]).toEqual([
          a.name,
          a.status,
          res.body?.message,
        ]);
        if (a.unchanged) await a.unchanged();
      },
    );
  });

  // ---------- 5. list endpoints only ever contain the caller's company ----------
  describe("list endpoints are scoped to the caller's company", () => {
    it("GET /user returns exactly company A's employees", async () => {
      const res = await call('GET', '/user', 'adminA').expect(200);
      expect(res.body.map((u: any) => u.id).sort()).toEqual(
        [A.admin, A.emp1, A.emp2].sort(),
      );
      expect(res.body.every((u: any) => u.companyId === A.company)).toBe(true);
      expect(res.body.some((u: any) => 'password' in u)).toBe(false);
    });

    it.each([
      ['departments', 'dept', 'department_id'],
      ['designations', 'desig', 'designation_id'],
      ['shift-timings', 'shift', 'shift_id'],
      ['leave-types', 'leaveType', 'leave_type_id'],
      ['holidays', 'holiday', 'holiday_id'],
    ] as Array<[string, keyof Tenant, string]>)(
      "GET /%s returns only the caller's company (admin and employee)",
      async (path, key, idCol) => {
        for (const who of ['adminA', 'emp1A']) {
          const res = await call('GET', `/${path}`, who).expect(200);
          expect(res.body.map((r: any) => r[idCol])).toEqual([A[key]]);
        }
        const asB = await call('GET', `/${path}`, 'empB').expect(200);
        expect(asB.body.map((r: any) => r[idCol])).toEqual([B[key]]);
      },
    );

    it("the pending leave list contains only company A's requests", async () => {
      const res = await call(
        'GET',
        `/leaves/pending/${A.company}`,
        'adminA',
      ).expect(200);
      expect(res.body.map((l: any) => l.leave_id)).toEqual([A.leave]);
    });

    it('company-wide attendance reports only count company A', async () => {
      const summary = await call(
        'GET',
        '/attendance/daily-summary?date=2026-01-05',
        'adminA',
      ).expect(200);
      expect(summary.body.totalEmployees).toBe(3);
    });
  });

  // ---------- 6. self-service rules ----------
  describe('an employee editing their own profile', () => {
    it('can change personal details but not role, phone, department or joining date', async () => {
      const res = await call('PATCH', `/user/${A.emp1}`, 'emp1A', {
        full_name: 'Renamed Employee',
        city: 'Pune',
        role_id: 1,
        department_id: A.dept,
        phone_number: '9999999999',
        joining_date: '2000-01-01',
      }).expect(200);
      expect(res.body.fullName).toBe('Renamed Employee');
      expect('password' in res.body).toBe(false);
      const row = (
        await q(
          `SELECT full_name, role_id, phone_number, department_id, joining_date FROM employees WHERE employee_id = $1`,
          [A.emp1],
        )
      )[0];
      expect(row.full_name).toBe('Renamed Employee');
      expect(row.role_id).toBe(2); // still an employee
      expect(row.phone_number).toBe('9100000002'); // login identity unchanged
      expect(row.department_id).toBeNull();
      expect(String(row.joining_date)).toContain('2024');
      expect(
        await scalar(
          `SELECT city FROM employee_details WHERE employee_id = $1`,
          [A.emp1],
        ),
      ).toBe('Pune');
    });

    it('an administrator can change those fields for anyone in their company', async () => {
      await call('PATCH', `/user/${A.emp1}`, 'adminA', {
        department_id: A.dept,
        designation_id: A.desig,
        shift_id: A.shift,
      }).expect(200);
      const row = (
        await q(
          `SELECT department_id, designation_id, shift_id FROM employees WHERE employee_id = $1`,
          [A.emp1],
        )
      )[0];
      expect(row).toEqual({
        department_id: A.dept,
        designation_id: A.desig,
        shift_id: A.shift,
      });
    });

    it('rejects a non-numeric id with 400', async () => {
      await call('GET', '/user/abc', 'adminA').expect(400);
    });
  });

  // ---------- 7. role and company come from the database ----------
  describe('token claims are not trusted', () => {
    it("a deactivated user's existing token stops working immediately", async () => {
      await call('GET', `/user/${A.emp2}`, 'emp2A').expect(200);
      await q(`UPDATE employees SET is_active = false WHERE employee_id = $1`, [
        A.emp2,
      ]);
      await call('GET', `/user/${A.emp2}`, 'emp2A').expect(401);
    });

    it("a deleted user's existing token stops working immediately", async () => {
      await q(`UPDATE employees SET is_deleted = true WHERE employee_id = $1`, [
        A.emp2,
      ]);
      await call('GET', `/user/${A.emp2}`, 'emp2A').expect(401);
    });

    it('demoting an admin takes effect on their very next request', async () => {
      await call('GET', '/user', 'adminA').expect(200);
      await q(
        `UPDATE employees SET role_id = (SELECT role_id FROM roles WHERE role_name = 'Employee') WHERE employee_id = $1`,
        [A.admin],
      );
      await call('GET', '/user', 'adminA').expect(403);
    });

    it('moving a user to another company takes effect immediately', async () => {
      await q(`UPDATE employees SET company_id = $1 WHERE employee_id = $2`, [
        B.company,
        A.emp1,
      ]);
      const res = await call('GET', '/departments', 'emp1A').expect(200);
      expect(res.body.map((d: any) => d.department_id)).toEqual([B.dept]); // sees company B now, not A
    });
  });

  // ---------- 8. a company cannot lock itself out ----------
  describe('the last administrator', () => {
    it('cannot delete themselves', async () => {
      const res = await call('DELETE', `/user/${A.admin}`, 'adminA').expect(
        400,
      );
      expect(res.body.message).toMatch(/own account/i);
    });

    it('cannot demote themselves while they are the only active admin', async () => {
      const res = await call('PATCH', `/user/${A.admin}`, 'adminA', {
        role_id: 2,
      }).expect(400);
      expect(res.body.message).toMatch(/at least one active administrator/i);
      expect(
        await scalar(
          `SELECT r.role_name FROM employees e JOIN roles r ON r.role_id = e.role_id WHERE e.employee_id = $1`,
          [A.admin],
        ),
      ).toBe('Admin');
    });

    it('can hand over: with a second admin, the first can be demoted and deleted', async () => {
      const created = await call('POST', '/user', 'adminA', {
        full_name: 'Second Admin',
        phone_number: '9100000099',
        email: 'second@e2e.test',
        role_id: 1,
        password: PASSWORD,
      }).expect(201);
      const second = created.body.id;
      expect(created.body.companyId).toBe(A.company);
      token.secondAdmin = await login('9100000099');
      await call('PATCH', `/user/${A.admin}`, 'secondAdmin', {
        role_id: 2,
      }).expect(200);
      // second is now the only admin again, so the guard applies to them
      await call('DELETE', `/user/${second}`, 'secondAdmin').expect(400);
      expect(
        await scalar(
          `SELECT count(*)::int FROM employees e JOIN roles r ON r.role_id = e.role_id WHERE r.role_name = 'Admin' AND e.company_id = $1 AND e.is_deleted = false`,
          [A.company],
        ),
      ).toBe(1);
    });

    it("company B is unaffected by company A's admin rules", async () => {
      await call('DELETE', `/user/${B.emp2}`, 'adminB').expect(200);
    });
  });

  // ---------- 9. legitimate flows still work ----------
  describe('legitimate flows', () => {
    it('an admin creates, edits and removes employees and master data in their own company', async () => {
      const created = await call('POST', '/user', 'adminA', {
        full_name: 'New Hire',
        phone_number: '9100000050',
        email: 'newhire@e2e.test',
        role_id: 2,
        password: PASSWORD,
        department_id: A.dept,
        designation_id: A.desig,
        shift_id: A.shift,
      }).expect(201);
      expect(created.body.companyId).toBe(A.company);
      expect('password' in created.body).toBe(false);

      const dept = await call('POST', '/departments', 'adminA', {
        name: 'Brand New',
      }).expect(201); // no company_id needed
      expect(dept.body.company_id).toBe(A.company);
      await call('PUT', `/departments/${dept.body.department_id}`, 'adminA', {
        name: 'Renamed',
      }).expect(200);
      expect(
        await scalar(`SELECT name FROM departments WHERE department_id = $1`, [
          dept.body.department_id,
        ]),
      ).toBe('Renamed');
      await call(
        'DELETE',
        `/departments/${dept.body.department_id}`,
        'adminA',
      ).expect(200);
      await call('DELETE', `/user/${created.body.id}`, 'adminA').expect(200);
      expect(
        await scalar(
          `SELECT is_deleted FROM employees WHERE employee_id = $1`,
          [created.body.id],
        ),
      ).toBe(true);
    });

    it("an admin approves and rejects their own company's leave; the approver is the caller", async () => {
      await call('PATCH', `/leaves/${A.leave}/approve`, 'adminA', {
        approved_by: A.admin,
      }).expect(200);
      expect(
        await scalar(
          `SELECT status FROM leave_applications WHERE leave_id = $1`,
          [A.leave],
        ),
      ).toBe('Approved');
      expect(
        await scalar(
          `SELECT approved_by FROM leave_applications WHERE leave_id = $1`,
          [A.leave],
        ),
      ).toBe(A.admin);
      await call('PATCH', `/leaves/${A.leave}/approve`, 'adminA', {
        approved_by: A.admin,
      }).expect(400); // already approved
    });

    it('rejects an approval that names a different approver', async () => {
      await call('PATCH', `/leaves/${A.leave}/approve`, 'adminA', {
        approved_by: A.emp1,
      }).expect(403);
      expect(
        await scalar(
          `SELECT status FROM leave_applications WHERE leave_id = $1`,
          [A.leave],
        ),
      ).toBe('Pending');
    });

    it('an employee uses their own data: profile, punch, leave, notifications, master data', async () => {
      await call('GET', `/user/${A.emp1}`, 'emp1A').expect(200);
      const punch = await call('POST', '/attendance/punch-in', 'emp1A', {
        employee_id: A.emp1,
        attendance_date: '2026-01-05',
        shift_id: A.shift,
      }).expect(201);
      expect(punch.body.employeeId).toBe(A.emp1);
      await call(
        'GET',
        `/attendance/session-status/${A.emp1}?date=2026-01-05`,
        'emp1A',
      ).expect(200);
      await call('POST', '/attendance/punch-out', 'emp1A', {
        employee_id: A.emp1,
        attendance_date: '2026-01-05',
      }).expect(201);
      await call(
        'GET',
        `/attendance/employee-stats?employeeId=${A.emp1}&month=1&year=2026`,
        'emp1A',
      ).expect(200);
      await call(
        'GET',
        `/attendance/percentage?employeeId=${A.emp1}&month=1`,
        'emp1A',
      ).expect(200);
      await call(
        'GET',
        `/leaves/balances/${A.emp1}/${A.company}`,
        'emp1A',
      ).expect(200);
      await call('GET', `/leaves/count/${A.emp1}`, 'emp1A').expect(200);
      await call('GET', `/leaves/employee/${A.emp1}`, 'emp1A').expect(200);
      await call('GET', '/salary-countdown', 'emp1A').expect(200);
      const notes = await call(
        'GET',
        `/notifications/${A.emp1}`,
        'emp1A',
      ).expect(200);
      expect(notes.body.map((n: any) => n.id)).toEqual([A.notif]);
      await call('PATCH', `/notifications/${A.notif}/read`, 'emp1A').expect(
        200,
      );
      await call('PATCH', `/notifications/${A.emp1}/read-all`, 'emp1A').expect(
        200,
      );
      await call('POST', '/auth/home-page-details', 'emp1A', {
        userId: A.emp1,
        companyId: A.company,
      }).expect(201);
    });

    it('applying for leave ignores forged ownership and status fields', async () => {
      const res = await call('POST', '/leaves/apply', 'emp1A', {
        leave_type_id: A.leaveType,
        from_date: '2026-06-01',
        to_date: '2026-06-02',
        status: 'Approved',
        approved_by: A.admin,
      }).expect(201);
      const row = (
        await q(
          `SELECT employee_id, status, approved_by FROM leave_applications WHERE leave_id = $1`,
          [res.body.leave_id],
        )
      )[0];
      expect(row).toEqual({
        employee_id: A.emp1,
        status: 'Pending',
        approved_by: null,
      });
    });

    it('an employee can change their own password and sign in with it', async () => {
      await call('POST', '/auth/reset-password', 'emp1A', {
        currentPassword: PASSWORD,
        newPassword: 'BrandNewPass1',
      }).expect(201);
      await request(server)
        .post('/auth/login')
        .send({ phone: '9100000002', password: 'BrandNewPass1' })
        .expect(201);
      await request(server)
        .post('/auth/login')
        .send({ phone: '9100000002', password: PASSWORD })
        .expect(401);
    });

    it('company B works end to end in parallel and sees only its own data', async () => {
      const list = await call('GET', '/user', 'adminB').expect(200);
      expect(list.body.map((u: any) => u.id).sort()).toEqual(
        [B.admin, B.emp1, B.emp2].sort(),
      );
      await call('PATCH', `/leaves/${B.leave}/approve`, 'adminB', {
        approved_by: B.admin,
      }).expect(200);
    });
  });
});
