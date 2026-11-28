// Run with:  npm test       (uses Node's built-in test runner, so no extra dependency)
//
// Every check runs in several time zones by switching `process.env.TZ` at runtime (supported by Node). That matters:
// the old `toISOString()` / `new Date('YYYY-MM-DD')` code was only wrong in some zones, e.g. it saved Jan 14 when
// Jan 15 was picked in India (UTC+5:30).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDateKey, toDateKey, todayKey } from './date.ts';

const ZONES = [
  'UTC',
  'Asia/Kolkata',          // UTC+5:30  (the reported bug)
  'Pacific/Kiritimati',    // UTC+14    (furthest ahead)
  'Australia/Lord_Howe',   // UTC+10:30/+11 with a 30-minute daylight-saving change
  'Europe/London',
  'America/Sao_Paulo',     // UTC-3
  'America/Los_Angeles',   // UTC-8/-7
  'Pacific/Pago_Pago',     // UTC-11    (furthest behind)
];

const DAYS: Array<[number, number, number]> = [
  [2000, 1, 15], [2000, 1, 1], [1999, 12, 31], [2024, 2, 29], [2026, 11, 28],
  [2026, 3, 8], [2026, 3, 29], [2026, 4, 5], [2026, 10, 25], [2026, 11, 1], // around daylight-saving changes
];
const key = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

function inEachZone(run: (zone: string) => void) {
  const original = process.env.TZ;
  try {
    for (const zone of ZONES) {
      process.env.TZ = zone;
      // Guard against a runtime that ignores the change (otherwise these tests would silently prove nothing).
      // Compare ICU's canonical names: it reports aliases such as Asia/Calcutta for Asia/Kolkata.
      const wanted = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
      assert.equal(new Intl.DateTimeFormat().resolvedOptions().timeZone, wanted, `could not switch to ${zone}`);
      run(zone);
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
}

test('the zone switch really changes how dates behave (this is what the old code got wrong)', () => {
  process.env.TZ = 'Asia/Kolkata';
  assert.equal(new Date(2000, 0, 15).toISOString().split('T')[0], '2000-01-14'); // old behaviour: one day early
  assert.equal(toDateKey(new Date(2000, 0, 15)), '2000-01-15'); // fixed behaviour
  process.env.TZ = 'America/Los_Angeles';
  assert.equal(new Date('2000-01-15').getDate(), 14); // old read: one day early
  assert.equal(parseDateKey('2000-01-15').getDate(), 15); // fixed read
  delete process.env.TZ;
});

test('a local-midnight Date (what a date picker returns) keeps its calendar day in every zone', () => {
  inEachZone((zone) => {
    for (const [y, m, d] of DAYS) {
      for (const [h, min, s] of [[0, 0, 0], [12, 0, 0], [23, 59, 59]]) {
        assert.equal(toDateKey(new Date(y, m - 1, d, h, min, s)), key(y, m, d), `${zone} ${key(y, m, d)} ${h}:${min}`);
      }
    }
  });
});

test('parseDateKey reads YYYY-MM-DD as local midnight and toDateKey round-trips it in every zone', () => {
  inEachZone((zone) => {
    for (const [y, m, d] of DAYS) {
      const parsed = parseDateKey(key(y, m, d));
      assert.deepEqual(
        [parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate()],
        [y, m, d],
        `${zone} ${key(y, m, d)}`,
      );
      assert.equal(toDateKey(parsed), key(y, m, d), `${zone} round trip ${key(y, m, d)}`);
    }
  });
});

test('strings that are not plain date keys fall back to the normal Date parser', () => {
  const iso = '2026-11-28T10:00:00.000Z';
  assert.equal(parseDateKey(iso).getTime(), new Date(iso).getTime());
  assert.ok(Number.isNaN(parseDateKey('not a date').getTime()));
});

test('todayKey is the local calendar day in every zone', () => {
  inEachZone(() => {
    assert.match(todayKey(), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(todayKey(), toDateKey(new Date()));
  });
});
