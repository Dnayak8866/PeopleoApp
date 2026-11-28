import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, MoreThan, Repository } from 'typeorm';
import { Attendance } from '../entities/attendance.entity';
import { User } from '../entities/user.entity';
import { Company } from '../entities/company.entity';
import { ShiftTiming } from '../entities/shift-timing.entity';
import { LeaveApplication } from '../entities/leave-application.entity';
import { PunchInDto } from '../dto/punch-in.dto';
import { PunchOutDto } from '../dto/punch-out.dto';
import { CompanyService } from './company.service';
import {
  CompanyCalendar,
  DateKey,
  LocationCheck,
  checkLocation,
  dateKeyInTz,
  eachDay,
  isDateKey,
  isLate,
  maxKey,
  minKey,
  monthRange,
  toKey,
} from '../calendar/company-calendar';

/**
 * An open session (punched in, not out) older than this is treated as a forgotten punch-out: it still counts as a
 * present day, but it no longer blocks the next punch-in. Long enough for any shift, including nights.
 */
export const MAX_OPEN_SESSION_HOURS = 16;

const officeOf = (c: Company) => ({
  latitude: c.officeLatitude,
  longitude: c.officeLongitude,
  radiusMeters: c.officeRadiusMeters,
  mode: c.geofenceMode,
});

const hhmm = (t: unknown): string | null => (t == null ? null : String(t).slice(0, 8));

/** One person's attendance on one day, folded from all their sessions. */
interface DayFold {
  employeeId: number;
  firstIn: Date | null;
  lastOut: Date | null;
  open: boolean;
  minutes: number;
  late: boolean;
}

@Injectable()
export class AttendanceService {
  constructor(
    @InjectRepository(Attendance)
    private attendanceRepository: Repository<Attendance>,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectRepository(ShiftTiming)
    private shiftRepository: Repository<ShiftTiming>,
    private companies: CompanyService,
  ) { }

  // ---------------------------------------------------------------------------------------------------------------
  // Punching
  // ---------------------------------------------------------------------------------------------------------------

  private openSessionCutoff(now: Date): Date {
    return new Date(now.getTime() - MAX_OPEN_SESSION_HOURS * 3_600_000);
  }

  private async activeEmployee(employeeId: number): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id: employeeId, isActive: true, isDeleted: false } });
    if (!user) throw new NotFoundException('Employee not found');
    return user;
  }

  /** Where would a punch from these coordinates count? Used by the app to show the real "in range" state. */
  async checkLocationFor(companyId: number, latitude?: number, longitude?: number, isMock = false): Promise<LocationCheck> {
    const company = await this.companies.findOne(companyId);
    return checkLocation(officeOf(company), latitude, longitude, isMock);
  }

  /**
   * The attendance day, the late rule and the office check all come from the server and the company's settings.
   * Nothing about "when" or "where" is trusted from the client except the raw coordinates.
   *
   * Policy `block` applies to punching IN only (refusing a punch-out would trap people who already left).
   */
  async punchIn(dto: PunchInDto, now: Date = new Date()): Promise<Attendance> {
    const user = await this.activeEmployee(dto.employee_id);
    const company = await this.companies.findOne(user.companyId);
    const attendanceDate = dateKeyInTz(now, company.timezone);
    const loc = checkLocation(officeOf(company), dto.punch_in_latitude, dto.punch_in_longitude, dto.is_mock_location === true);

    if (loc.configured && company.geofenceMode === 'block' && !loc.withinRange) {
      throw new ForbiddenException(this.outOfRangeMessage(loc));
    }

    return this.attendanceRepository.manager.transaction(async (m) => {
      // Serialise this employee's punches so a double tap or a retry cannot create two open sessions.
      await m.query('SELECT pg_advisory_xact_lock($1)', [user.id]);
      const repo = m.getRepository(Attendance);

      const open = await repo.findOne({
        where: { employeeId: user.id, punch_out: IsNull(), punch_in: MoreThan(this.openSessionCutoff(now)) },
        order: { attendance_id: 'DESC' },
      });
      if (open) throw new ConflictException('Previous session not completed. Please punch out first.');

      const last = await repo.findOne({
        where: { employeeId: user.id, attendance_date: attendanceDate as any },
        order: { session_number: 'DESC' },
      });

      const attendance = repo.create();
      attendance.employeeId = user.id;
      attendance.shiftId = dto.shift_id ?? user.shiftId ?? null;
      attendance.attendance_date = attendanceDate as any;
      attendance.session_number = (last?.session_number || 0) + 1;
      attendance.punch_in = now;
      attendance.punch_in_latitude = dto.punch_in_latitude as number;
      attendance.punch_in_longitude = dto.punch_in_longitude as number;
      attendance.is_punch_in_from_office = loc.configured ? loc.withinRange : null;
      attendance.punch_in_distance_meters = loc.distanceMeters;
      attendance.is_punch_out_from_office = null;
      attendance.punch_out_distance_meters = null;
      attendance.status = 'Present';
      return repo.save(attendance);
    });
  }

  async punchOut(dto: PunchOutDto, now: Date = new Date()): Promise<Attendance> {
    const user = await this.activeEmployee(dto.employee_id);
    const company = await this.companies.findOne(user.companyId);
    const loc = checkLocation(officeOf(company), dto.punch_out_latitude, dto.punch_out_longitude, dto.is_mock_location === true);

    return this.attendanceRepository.manager.transaction(async (m) => {
      await m.query('SELECT pg_advisory_xact_lock($1)', [user.id]);
      const repo = m.getRepository(Attendance);

      // The open session is found by *state*, not by a client-supplied date, so a night shift (22:00 -> 06:00) works.
      const session = await repo.findOne({
        where: { employeeId: user.id, punch_out: IsNull(), punch_in: MoreThan(this.openSessionCutoff(now)) },
        order: { attendance_id: 'DESC' },
      });
      if (!session) throw new NotFoundException('No active punch-in session found. Please punch in first.');

      session.punch_out = now;
      session.punch_out_latitude = dto.punch_out_latitude as number;
      session.punch_out_longitude = dto.punch_out_longitude as number;
      session.is_punch_out_from_office = loc.configured ? loc.withinRange : null;
      session.punch_out_distance_meters = loc.distanceMeters;

      const diffMs = Math.max(0, now.getTime() - new Date(session.punch_in).getTime());
      const hours = Math.floor(diffMs / 3_600_000);
      const minutes = Math.floor((diffMs % 3_600_000) / 60_000);
      session.working_hours = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;

      return repo.save(session);
    });
  }

  private outOfRangeMessage(loc: LocationCheck): string {
    switch (loc.reason) {
      case 'no_location': return 'Your location is required to punch in. Turn on location services and try again.';
      case 'mock_location': return 'A mock (fake) location was detected. Turn it off to punch in.';
      default: return `You are ${loc.distanceMeters} m from the office; punching in is allowed within ${loc.radiusMeters} m.`;
    }
  }

  async getTodaySessionStatus(employeeId: number, now: Date = new Date()): Promise<{
    hasActivePunch: boolean;
    sessionNumber: number;
    punchIn: Date | null;
  }> {
    const active = await this.attendanceRepository.findOne({
      where: { employeeId, punch_out: IsNull(), punch_in: MoreThan(this.openSessionCutoff(now)) },
      order: { attendance_id: 'DESC' },
    });
    if (active) return { hasActivePunch: true, sessionNumber: active.session_number, punchIn: active.punch_in };
    return { hasActivePunch: false, sessionNumber: 0, punchIn: null };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------------------------------------------

  private parseWorkingHoursToMinutes(workingHours: any): number {
    if (!workingHours) return 0;

    if (typeof workingHours === 'string') {
      if (workingHours.includes(':')) {
        const parts = workingHours.split(':');
        const hours = parseInt(parts[0], 10) || 0;
        const minutes = parseInt(parts[1], 10) || 0;
        return hours * 60 + minutes;
      }
      const hoursMatch = workingHours.match(/(\d+)\s*h/i);
      const minsMatch = workingHours.match(/(\d+)\s*m/i);
      const hours = hoursMatch ? parseInt(hoursMatch[1], 10) : 0;
      const mins = minsMatch ? parseInt(minsMatch[1], 10) : 0;
      return hours * 60 + mins;
    }

    if (typeof workingHours === 'object') {
      const days = typeof workingHours.days === 'number' ? workingHours.days : 0;
      const hours = typeof workingHours.hours === 'number' ? workingHours.hours : 0;
      const minutes = typeof workingHours.minutes === 'number' ? workingHours.minutes : 0;
      return (days * 24 + hours) * 60 + minutes;
    }

    if (typeof workingHours === 'number') {
      return Math.floor(workingHours);
    }

    return 0;
  }

  private assertDateKey(value: string, name = 'date'): DateKey {
    if (!isDateKey(value)) throw new BadRequestException(`${name} must be a valid date in YYYY-MM-DD format`);
    return value;
  }

  private formatTime(ts: Date | null, tz: string): string | null {
    if (!ts) return null;
    return new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: tz });
  }

  private async shiftStarts(companyId: number): Promise<Map<number, string>> {
    const shifts = await this.shiftRepository.find({ where: { company_id: companyId } });
    return new Map(shifts.map((s) => [s.shift_id, String(s.from_time)]));
  }

  /** Employee id -> 1 (full day) or 0.5 (half day) for approved leave that covers `date`. */
  private async approvedLeaveOn(date: DateKey, employeeIds: number[]): Promise<Map<number, number>> {
    const map = new Map<number, number>();
    if (employeeIds.length === 0) return map;
    const rows: Array<{ employee_id: number; duration: string }> = await this.attendanceRepository.manager
      .getRepository(LeaveApplication)
      .createQueryBuilder('l')
      .select(['l.employee_id AS employee_id', 'l.duration AS duration'])
      .where('l.status = :status', { status: 'Approved' })
      .andWhere('l.from_date <= :date AND l.to_date >= :date', { date })
      .andWhere('l.employee_id IN (:...ids)', { ids: employeeIds })
      .getRawMany();
    for (const r of rows) {
      const frac = r.duration === 'Half Day' ? 0.5 : 1;
      map.set(r.employee_id, Math.max(map.get(r.employee_id) ?? 0, frac));
    }
    return map;
  }

  /**
   * Everything the daily views need, computed once: who counts (active, already joined), how each person's sessions
   * fold into one day, who is on leave, and what kind of day it is for this company.
   */
  private async loadDay(date: DateKey, companyId: number) {
    const { company, calendar } = await this.companies.calendar(companyId, date, date);
    const all = await this.userRepository.find({ where: { companyId, isActive: true, isDeleted: false }, order: { id: 'ASC' } });
    const employees = all.filter((e) => !e.joiningDate || toKey(e.joiningDate as any) <= date);
    const ids = employees.map((e) => e.id);
    const folds = new Map<number, DayFold>();
    if (ids.length > 0) {
      const starts = await this.shiftStarts(companyId);
      const rows = await this.attendanceRepository
        .createQueryBuilder('a')
        .where('a.attendance_date = :date', { date })
        .andWhere('a.employee_id IN (:...ids)', { ids })
        .orderBy('a.punch_in', 'ASC')
        .addOrderBy('a.session_number', 'ASC')
        .getMany();
      for (const r of rows) {
        if (!r.punch_in) continue;
        let f = folds.get(r.employeeId);
        if (!f) {
          const start = r.shiftId != null ? starts.get(r.shiftId) : null;
          f = {
            employeeId: r.employeeId,
            firstIn: r.punch_in,
            lastOut: null,
            open: false,
            minutes: 0,
            late: isLate(r.punch_in, company.timezone, start, String(company.workStartTime), company.lateGraceMinutes),
          };
          folds.set(r.employeeId, f);
        }
        if (r.punch_out) f.lastOut = f.lastOut && f.lastOut > r.punch_out ? f.lastOut : r.punch_out;
        else f.open = true;
        f.minutes += this.parseWorkingHoursToMinutes(r.working_hours);
      }
    }
    const leave = await this.approvedLeaveOn(date, ids);
    return { company, calendar, employees, folds, leave, dayType: calendar.dayType(date) };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Daily views (admin)
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * Present / absent / on leave / late for one date. Each employee is counted once, in exactly one of
   * present, on leave or absent (a punch beats leave). Nobody is "absent" on a weekly off or holiday.
   */
  async getDailySummary(date: string, companyId: number) {
    this.assertDateKey(date);
    const { employees, folds, leave, dayType } = await this.loadDay(date, companyId);
    const totalEmployees = employees.length;

    let present = 0;
    let lateCheckIns = 0;
    let onLeave = 0;
    let minutes = 0;
    let withMinutes = 0;
    for (const e of employees) {
      const f = folds.get(e.id);
      if (f) {
        present++;
        if (f.late) lateCheckIns++;
        if (f.minutes > 0) { minutes += f.minutes; withMinutes++; }
      } else if (leave.has(e.id)) {
        onLeave++;
      }
    }
    const absent = dayType === 'working' ? totalEmployees - present - onLeave : 0;
    return {
      date,
      dayType,
      totalEmployees,
      present,
      absent,
      onLeave,
      lateCheckIns,
      avgWorkingHours: withMinutes > 0 ? Math.round((minutes / withMinutes / 60) * 100) / 100 : 0,
    };
  }

  /** Every active employee with their status for a date (one row each, sessions folded). */
  async getAttendanceByDate(date: string, companyId: number) {
    this.assertDateKey(date);
    const { company, employees, folds, leave, dayType } = await this.loadDay(date, companyId);
    const tz = company.timezone;

    const duration = (mins: number) => (mins === 0 ? '0h:00m' : `${Math.floor(mins / 60)}h:${String(mins % 60).padStart(2, '0')}m`);

    return employees.map((emp) => {
      const f = folds.get(emp.id);
      let status: string;
      if (f) status = f.late ? 'Late' : 'Present';
      else if (leave.has(emp.id)) status = 'Leave';
      else if (dayType === 'holiday') status = 'Holiday';
      else if (dayType === 'weekly_off') status = 'Weekly Off';
      else status = 'Absent';

      return {
        id: emp.id,
        name: emp.fullName || '',
        designation: emp.designationId ? String(emp.designationId) : '',
        avatar: (emp as any).avatar || null,
        status,
        entryTime: f ? this.formatTime(f.firstIn, tz) : null,
        exitTime: f && !f.open ? this.formatTime(f.lastOut, tz) : null,
        duration: duration(f?.minutes ?? 0),
      };
    });
  }

  async findOne(id: number): Promise<Attendance> {
    const attendance = await this.attendanceRepository.findOne({
      where: { attendance_id: id },
      relations: ['employee'],
    });
    if (!attendance) throw new NotFoundException('Attendance not found');
    return attendance;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // One employee, one month
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * The month for one employee, day by day, on the company's calendar.
   *
   * Only **working days** count (not weekly offs, not holidays), only days **from the joining date** up to **today**
   * (in the company's time zone), never future days. Each working day is exactly one of present / on leave / absent
   * (a punch beats leave; a half-day leave without a punch is half leave, half absent).
   * `percentage` = present days / working days.
   */
  private async monthFor(employee: User, month: number, year: number) {
    const { start, end } = monthRange(year, month);
    const { company, calendar } = await this.companies.calendar(employee.companyId, start, end);
    const today = calendar.today();
    const from = employee.joiningDate ? maxKey(start, toKey(employee.joiningDate as any)) : start;
    const to = minKey(end, today);

    const punched = new Set<DateKey>();
    const leaveDays = new Map<DateKey, number>();
    if (from <= to) {
      const rows: Array<{ d: string }> = await this.attendanceRepository
        .createQueryBuilder('a')
        .select("to_char(a.attendance_date, 'YYYY-MM-DD')", 'd')
        .where('a.employee_id = :id', { id: employee.id })
        .andWhere('a.attendance_date BETWEEN :from AND :to', { from, to })
        .andWhere('a.punch_in IS NOT NULL')
        .distinct(true)
        .getRawMany();
      for (const r of rows) punched.add(r.d);

      const leaves: Array<{ from_date: string; to_date: string; duration: string }> = await this.attendanceRepository.manager
        .getRepository(LeaveApplication)
        .createQueryBuilder('l')
        .select(["to_char(l.from_date, 'YYYY-MM-DD') AS from_date", "to_char(l.to_date, 'YYYY-MM-DD') AS to_date", 'l.duration AS duration'])
        .where('l.employee_id = :id', { id: employee.id })
        .andWhere('l.status = :status', { status: 'Approved' })
        .andWhere('l.from_date <= :to AND l.to_date >= :from', { from, to })
        .getRawMany();
      for (const l of leaves) {
        const frac = l.duration === 'Half Day' ? 0.5 : 1;
        for (const d of eachDay(maxKey(l.from_date, from), minKey(l.to_date, to))) {
          leaveDays.set(d, Math.max(leaveDays.get(d) ?? 0, frac));
        }
      }
    }

    let totalDays = 0;
    let presentDays = 0;
    let onLeaveDays = 0;
    let absentDays = 0;
    if (from <= to) {
      for (const d of calendar.workingDays(from, to)) {
        totalDays++;
        if (punched.has(d)) presentDays++;
        else {
          const frac = leaveDays.get(d) ?? 0;
          onLeaveDays += frac;
          absentDays += 1 - frac;
        }
      }
    }
    const percentage = totalDays > 0 ? Math.round((presentDays / totalDays) * 100) : 0;
    return { company, calendar, totalDays, presentDays, absentDays, onLeaveDays, percentage };
  }

  private async employeeOrFail(employeeId: number): Promise<User> {
    const e = await this.userRepository.findOne({ where: { id: employeeId, isDeleted: false } });
    if (!e) throw new NotFoundException('Employee not found');
    return e;
  }

  async getEmployeeMonthlyPercentage(employeeId: number, month: number, year: number, companyId?: number) {
    const employee = await this.employeeOrFail(employeeId);
    const m = await this.monthFor(employee, month, year);
    return {
      employeeId, month, year,
      companyId: companyId ?? employee.companyId,
      totalDays: m.totalDays,
      presentDays: m.presentDays,
      absentDays: m.absentDays,
      onLeaveDays: m.onLeaveDays,
      percentage: m.percentage,
    };
  }

  /** Monthly numbers and the daily-hours chart for the employee reports screen. */
  async getEmployeeStats(employeeId: number, month: number, year: number) {
    const employee = await this.employeeOrFail(employeeId);
    const { start, end } = monthRange(year, month);
    const summary = await this.monthFor(employee, month, year);

    // Hours per day: all of a day's sessions added together (a day with two sessions is one bar, not two).
    const rows: Array<{ d: string; working_hours: any }> = await this.attendanceRepository
      .createQueryBuilder('a')
      .select("to_char(a.attendance_date, 'YYYY-MM-DD')", 'd')
      .addSelect('a.working_hours', 'working_hours')
      .where('a.employee_id = :id', { id: employeeId })
      .andWhere('a.attendance_date BETWEEN :start AND :end', { start, end })
      .orderBy('a.attendance_date', 'ASC')
      .getRawMany();
    const byDay = new Map<string, number>();
    for (const r of rows) byDay.set(r.d, (byDay.get(r.d) ?? 0) + this.parseWorkingHoursToMinutes(r.working_hours));

    let totalMinutes = 0;
    let daysWithHours = 0;
    const chartData: Array<{ date: string; hours: number }> = [];
    for (const [date, mins] of byDay) {
      if (mins > 0) { totalMinutes += mins; daysWithHours++; }
      chartData.push({ date, hours: Math.round((mins / 60) * 10) / 10 });
    }

    return {
      monthlySummary: {
        totalDays: summary.totalDays,
        presentDays: summary.presentDays,
        absentDays: summary.absentDays,
        onLeaveDays: summary.onLeaveDays,
        attendancePercentage: summary.percentage,
        avgWorkingHours: daysWithHours > 0 ? Math.round((totalMinutes / daysWithHours / 60) * 10) / 10 : 0,
      },
      chartData,
    };
  }

  async getEmployeeAttendanceHistory(employeeId: number, month: number, year: number) {
    const employee = await this.employeeOrFail(employeeId);
    const { start, end } = monthRange(year, month);
    const { company } = await this.companies.calendar(employee.companyId, start, end);
    const tz = company.timezone;
    const starts = await this.shiftStarts(employee.companyId);

    const records = await this.attendanceRepository.createQueryBuilder('a')
      .where('a.employee_id = :employeeId', { employeeId })
      .andWhere('a.attendance_date BETWEEN :start AND :end', { start, end })
      .orderBy('a.attendance_date', 'DESC')
      .addOrderBy('a.session_number', 'DESC')
      .getMany();

    const leaves: Array<{ from_date: string; to_date: string; type_name: string | null }> = await this.attendanceRepository.manager
      .getRepository(LeaveApplication)
      .createQueryBuilder('l')
      .leftJoin('l.leave_type', 'lt')
      .select(["to_char(l.from_date, 'YYYY-MM-DD') AS from_date", "to_char(l.to_date, 'YYYY-MM-DD') AS to_date", 'lt.type_name AS type_name'])
      .where('l.employee_id = :employeeId', { employeeId })
      .andWhere('l.status = :status', { status: 'Approved' })
      .andWhere('l.from_date <= :end AND l.to_date >= :start', { start, end })
      .getRawMany();
    const leaveDateMap = new Map<string, string>();
    for (const l of leaves) {
      for (const d of eachDay(maxKey(l.from_date, start), minKey(l.to_date, end))) leaveDateMap.set(d, l.type_name || 'Leave');
    }

    const worked = (mins: number) => (mins === 0 ? '0h 0m' : `${Math.floor(mins / 60)}h ${mins % 60}m`);

    return records.map((record) => {
      const dateKey = toKey(record.attendance_date as any);
      let status: string;
      if (leaveDateMap.has(dateKey)) status = 'Leave';
      else if (!record.punch_in) status = 'Absent';
      else {
        const shiftStart = record.shiftId != null ? starts.get(record.shiftId) : null;
        // only the first session of the day can be late (a 14:00 return after lunch is not)
        status = record.session_number === 1 && isLate(record.punch_in, tz, shiftStart, String(company.workStartTime), company.lateGraceMinutes) ? 'Late' : 'Present';
      }
      return {
        date: dateKey,
        punchIn: this.formatTime(record.punch_in, tz),
        punchOut: this.formatTime(record.punch_out, tz),
        workedHours: worked(this.parseWorkingHoursToMinutes(record.working_hours)),
        status,
        leaveType: leaveDateMap.get(dateKey) || null,
      };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Company report
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * Monthly numbers for a whole company, counted in the database (one row per day) and on the company's calendar.
   *
   *  - "present" = people with a punch that day (a person with three sessions is one present day);
   *  - "late" = the person's FIRST punch of the day is after (shift start or company start) + grace, measured in the
   *    company's time zone (same rule as `isLate`);
   *  - `avgAttendance` = present days on working days / (people who had already joined x working days so far);
   *  - `avgPresentPerDay` = present on working days / working days so far;
   *  - hours are summed per person-day, then averaged over person-days that have hours.
   */
  async getCompanyMonthlyStats(companyId: number, month: number, year: number) {
    const { start, end } = monthRange(year, month);
    const { company, calendar } = await this.companies.calendar(companyId, start, end);

    const rows: Array<{ date: string; present: number; late: number; mins: number; counted: number }> =
      await this.attendanceRepository.query(
        `WITH sessions AS (
           SELECT a.attendance_date AS d, a.employee_id AS emp, a.punch_in,
                  floor(EXTRACT(EPOCH FROM a.working_hours) / 60) AS mins,
                  (a.punch_in AT TIME ZONE $4)::time AS local_t,
                  COALESCE(s.from_time, $5::time) AS start_t
             FROM attendance a
             JOIN employees e ON e.employee_id = a.employee_id
             LEFT JOIN shift_timings s ON s.shift_id = a.shift_id
            WHERE a.attendance_date BETWEEN $1 AND $2
              AND e.company_id = $3
              AND e.is_active = true
              AND e.is_deleted = false
         ), person_days AS (
           SELECT d, emp,
                  bool_or(punch_in IS NOT NULL) AS punched,
                  (array_agg((EXTRACT(HOUR FROM local_t) * 60 + EXTRACT(MINUTE FROM local_t))
                             > (EXTRACT(HOUR FROM start_t) * 60 + EXTRACT(MINUTE FROM start_t) + $6)
                             ORDER BY punch_in ASC) FILTER (WHERE punch_in IS NOT NULL))[1] AS late,
                  COALESCE(sum(mins) FILTER (WHERE mins > 0), 0) AS mins
             FROM sessions
            GROUP BY d, emp
         )
         SELECT to_char(d, 'YYYY-MM-DD')                                  AS date,
                (count(*) FILTER (WHERE punched))::int                     AS present,
                (count(*) FILTER (WHERE punched AND late))::int            AS late,
                COALESCE(sum(mins), 0)::bigint                             AS mins,
                (count(*) FILTER (WHERE mins > 0))::int                    AS counted
           FROM person_days
          GROUP BY d
          ORDER BY d`,
        [start, end, companyId, company.timezone, String(company.workStartTime), company.lateGraceMinutes],
      );

    // Who counts on which day: active people who had already joined.
    const people = await this.userRepository.find({
      where: { companyId, isActive: true, isDeleted: false },
      select: { id: true, joiningDate: true },
    });
    const joined = people.map((p) => (p.joiningDate ? toKey(p.joiningDate as any) : '0000-00-00'));
    const totalEmployees = people.length;

    const today = calendar.today();
    const workingSoFar = calendar.workingDays(start, minKey(end, today));
    let expectedLogs = 0;
    for (const d of workingSoFar) expectedLogs += joined.filter((j) => j <= d).length;

    let totalPresent = 0;
    let totalLate = 0;
    let presentOnWorkingDays = 0;
    let totalMins = 0;
    let personDaysWithHours = 0;
    const trendData: Array<{ date: string; present: number; late: number; dayType: string }> = [];
    for (const r of rows) {
      totalPresent += r.present;
      totalLate += r.late;
      totalMins += Number(r.mins);
      personDaysWithHours += r.counted;
      if (calendar.isWorkingDay(r.date)) presentOnWorkingDays += r.present;
      trendData.push({ date: r.date, present: r.present, late: r.late, dayType: calendar.dayType(r.date) });
    }

    return {
      companySummary: {
        totalPresent,
        totalLate,
        totalEmployees,
        workingDays: workingSoFar.length,
        avgPresentPerDay: workingSoFar.length > 0 ? Math.round(presentOnWorkingDays / workingSoFar.length) : 0,
        avgAttendance: expectedLogs > 0 ? Math.min(100, Math.round((presentOnWorkingDays / expectedLogs) * 100)) : 0,
        avgWorkingHours: personDaysWithHours > 0 ? Math.round((totalMins / personDaysWithHours / 60) * 10) / 10 : 0,
      },
      trendData,
    };
  }
}

// Re-exported for tests that want to reason about the same calendar the service uses.
export type { CompanyCalendar };
