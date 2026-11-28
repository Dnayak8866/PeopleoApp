import {
  CompanyCalendar,
  addDays,
  checkLocation,
  dateKeyInTz,
  distanceMeters,
  eachDay,
  isDateKey,
  isLate,
  isValidTimezone,
  minutesOfDayInTz,
  monthRange,
  salaryCountdown,
  weekday,
} from './company-calendar';

describe('date keys', () => {
  it('validates real calendar dates only', () => {
    expect(isDateKey('2026-02-28')).toBe(true);
    expect(isDateKey('2026-02-30')).toBe(false);
    expect(isDateKey('2026-2-3')).toBe(false);
    expect(isDateKey(20260228)).toBe(false);
  });

  it('adds days across month and year ends, and finds the weekday without any time zone', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29'); // leap year
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(weekday('2026-11-28')).toBe(6); // Saturday
    expect(weekday('2026-11-29')).toBe(0); // Sunday
    expect(eachDay('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    expect(monthRange(2024, 2)).toEqual({ start: '2024-02-01', end: '2024-02-29' });
  });
});

describe('time zones', () => {
  it('turns one instant into different days/times for different companies', () => {
    const instant = new Date('2026-11-27T20:00:00Z'); // 01:30 on 28 Nov in India, 15:00 on 27 Nov in New York
    expect(dateKeyInTz(instant, 'Asia/Kolkata')).toBe('2026-11-28');
    expect(minutesOfDayInTz(instant, 'Asia/Kolkata')).toBe(1 * 60 + 30);
    expect(dateKeyInTz(instant, 'America/New_York')).toBe('2026-11-27');
    expect(minutesOfDayInTz(instant, 'America/New_York')).toBe(15 * 60);
  });

  it('rejects unknown zones', () => {
    expect(isValidTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
    expect(isValidTimezone('')).toBe(false);
    expect(isValidTimezone(undefined)).toBe(false);
  });
});

describe('late rule', () => {
  // 09:00 shift + 30 minutes grace = late after 09:30, evaluated in the company's zone
  it('is measured in the company time zone, not the server zone', () => {
    const punch = new Date('2026-11-28T04:05:00Z'); // 09:35 in India (late), 23:05 the day before in New York
    expect(isLate(punch, 'Asia/Kolkata', '09:00:00', '09:00', 30)).toBe(true);
    expect(isLate(new Date('2026-11-28T04:00:00Z'), 'Asia/Kolkata', '09:00:00', '09:00', 30)).toBe(false); // 09:30 exactly
  });

  it('uses the employee shift when there is one, otherwise the company default', () => {
    const punch = new Date('2026-11-28T07:45:00Z'); // 13:15 in India
    expect(isLate(punch, 'Asia/Kolkata', '13:00:00', '09:00', 30)).toBe(false); // evening shift: on time
    expect(isLate(punch, 'Asia/Kolkata', null, '09:00', 30)).toBe(true); // no shift: 09:30 default
  });
});

describe('company calendar', () => {
  const cal = new CompanyCalendar({
    timezone: 'Asia/Kolkata',
    weeklyOff: [0], // six-day week: only Sunday off
    holidays: ['2026-11-26'], // a Thursday
  });

  it('classifies days', () => {
    expect(cal.dayType('2026-11-28')).toBe('working'); // Saturday is a working day here
    expect(cal.dayType('2026-11-29')).toBe('weekly_off');
    expect(cal.dayType('2026-11-26')).toBe('holiday');
  });

  it('counts leave in working days: weekly offs and holidays are free', () => {
    // Wed 25 Nov .. Mon 30 Nov: Wed, (Thu holiday), Fri, Sat, (Sun off), Mon = 4 days
    expect(cal.leaveDays('2026-11-25', '2026-11-30', 'Full Day')).toBe(4);
    expect(cal.leaveDays('2026-11-29', '2026-11-29', 'Full Day')).toBe(0); // only a Sunday
    expect(cal.leaveDays('2026-11-25', '2026-11-25', 'Half Day')).toBe(0.5);
  });

  it('clips a leave that spans two years to one of them', () => {
    const fiveDayWeek = new CompanyCalendar({ timezone: 'UTC', weeklyOff: [0, 6], holidays: [] });
    // Wed 30 Dec 2026 .. Mon 4 Jan 2027: Wed, Thu | Fri (1 Jan), Mon -> 2 working days in each year
    expect(fiveDayWeek.leaveDays('2026-12-30', '2027-01-04', 'Full Day', { from: '2026-01-01', to: '2026-12-31' })).toBe(2);
    expect(fiveDayWeek.leaveDays('2026-12-30', '2027-01-04', 'Full Day', { from: '2027-01-01', to: '2027-12-31' })).toBe(2);
  });

  it('knows "today" in the company zone', () => {
    expect(cal.today(new Date('2026-11-27T20:00:00Z'))).toBe('2026-11-28');
  });
});

describe('location', () => {
  const office = { latitude: 12.9716, longitude: 77.5946, radiusMeters: 200, mode: 'block' as const };

  it('computes realistic distances', () => {
    // one degree of latitude is about 111.2 km
    expect(Math.round(distanceMeters(0, 0, 1, 0) / 1000)).toBe(111);
    expect(distanceMeters(12.9716, 77.5946, 12.9716, 77.5946)).toBe(0);
    // Bengaluru -> Chennai is roughly 290 km
    const d = distanceMeters(12.9716, 77.5946, 13.0827, 80.2707) / 1000;
    expect(d).toBeGreaterThan(280);
    expect(d).toBeLessThan(300);
  });

  it('decides inside / outside by the radius', () => {
    const near = checkLocation(office, 12.9722, 77.5946); // ~67 m north
    expect(near.withinRange).toBe(true);
    expect(near.distanceMeters).toBeLessThanOrEqual(200);
    const far = checkLocation(office, 12.9816, 77.5946); // ~1.1 km north
    expect(far.withinRange).toBe(false);
    expect(far.reason).toBe('outside');
  });

  it('cannot be satisfied by a missing, invalid or mock location', () => {
    expect(checkLocation(office, null, null).reason).toBe('no_location');
    expect(checkLocation(office, NaN, 77).reason).toBe('no_location');
    expect(checkLocation(office, 120, 77).reason).toBe('no_location');
    expect(checkLocation(office, 12.9716, 77.5946, true).withinRange).toBe(false); // exact spot, but mocked
    expect(checkLocation(office, 12.9716, 77.5946, true).reason).toBe('mock_location');
  });

  it('enforces nothing when the company has no office or the mode is off', () => {
    expect(checkLocation({ ...office, latitude: null }, 1, 1).configured).toBe(false);
    expect(checkLocation({ ...office, mode: 'off' }, 1, 1).withinRange).toBeNull();
  });
});

describe('salary countdown', () => {
  it('counts to the next pay day and returns a plain date', () => {
    expect(salaryCountdown(1, '2026-11-28')).toEqual({ salaryDay: 1, nextSalaryDate: '2026-12-01', daysRemaining: 3 });
    expect(salaryCountdown(28, '2026-11-28')).toEqual({ salaryDay: 28, nextSalaryDate: '2026-11-28', daysRemaining: 0 });
    expect(salaryCountdown(15, '2026-12-20')).toEqual({ salaryDay: 15, nextSalaryDate: '2027-01-15', daysRemaining: 26 });
  });

  it('clamps day 31 to short months, including leap years', () => {
    expect(salaryCountdown(31, '2026-02-10').nextSalaryDate).toBe('2026-02-28');
    expect(salaryCountdown(31, '2028-02-10').nextSalaryDate).toBe('2028-02-29');
    expect(salaryCountdown(31, '2026-04-30')).toMatchObject({ nextSalaryDate: '2026-04-30', daysRemaining: 0 });
  });

  it('survives bad input instead of throwing', () => {
    expect(salaryCountdown(NaN, '2026-11-28').salaryDay).toBe(1);
    expect(salaryCountdown(0, '2026-11-28').salaryDay).toBe(1);
    expect(salaryCountdown(99, '2026-11-28').salaryDay).toBe(31);
  });
});
