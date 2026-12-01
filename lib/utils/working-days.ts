/**
 * Bulgarian working-day arithmetic. Pure (no server imports): usable on the
 * client and the server. Dates are `YYYY-MM-DD` strings (Sofia calendar dates);
 * arithmetic uses UTC noon so DST never shifts a day.
 */

/**
 * Days the government declares non-working by decree (e.g. a bridge day).
 * Empty for now. When a decree is published, add the `YYYY-MM-DD` dates here
 * by hand; nothing updates this list automatically.
 */
export const EXTRA_NON_WORKING_DAYS: readonly string[] = [];

const FIXED_HOLIDAYS = [
  '01-01',
  '03-03',
  '05-01',
  '05-06',
  '05-24',
  '09-06',
  '09-22',
  '12-24',
  '12-25',
  '12-26',
] as const;

const DAY_MS = 86_400_000;

function parseYmd(ymd: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) throw new Error(`Invalid date: ${ymd}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(Date.UTC(y, mo - 1, d, 12));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d
  ) {
    throw new Error(`Invalid date: ${ymd}`);
  }
  return date;
}

function formatYmd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function shiftDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function isWeekend(date: Date): boolean {
  const dow = date.getUTCDay();
  return dow === 0 || dow === 6;
}

/** Orthodox Easter Sunday (Julian computus + 13 days, valid 1900–2099). */
function orthodoxEaster(year: number): Date {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  return shiftDays(new Date(Date.UTC(year, month - 1, day, 12)), 13);
}

const holidayCache = new Map<number, Set<string>>();

export function getBulgarianPublicHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) return new Set(cached);

  const days = new Set<string>();
  const yearPrefix = `${year}-`;

  const fixed = FIXED_HOLIDAYS.map((md) => `${year}-${md}`);
  fixed.forEach((d) => days.add(d));

  const easter = orthodoxEaster(year);
  for (const offset of [-2, -1, 0, 1]) {
    days.add(formatYmd(shiftDays(easter, offset)));
  }

  EXTRA_NON_WORKING_DAYS.filter((d) => d.startsWith(yearPrefix)).forEach((d) =>
    days.add(d),
  );

  // Labour Code art. 154(2): a fixed holiday on a weekend moves to the next
  // weekday that is not already a day off. Fixed list is in date order.
  for (const d of fixed) {
    if (!isWeekend(parseYmd(d))) continue;
    let next = shiftDays(parseYmd(d), 1);
    while (isWeekend(next) || days.has(formatYmd(next))) {
      next = shiftDays(next, 1);
    }
    days.add(formatYmd(next));
  }

  holidayCache.set(year, days);
  return new Set(days);
}

export function isBulgarianWorkingDay(ymd: string): boolean {
  const date = parseYmd(ymd);
  if (isWeekend(date)) return false;
  return !getBulgarianPublicHolidays(date.getUTCFullYear()).has(ymd);
}

/**
 * n > 0: the n-th working day after `ymd`; n < 0: the |n|-th working day
 * before; n = 0: `ymd`. The start day itself never counts.
 */
export function addBulgarianWorkingDays(ymd: string, n: number): string {
  if (!Number.isInteger(n)) throw new Error(`Invalid number of days: ${n}`);
  let date = parseYmd(ymd);
  if (n === 0) return ymd;
  const step = n > 0 ? 1 : -1;
  let remaining = Math.abs(n);
  while (remaining > 0) {
    date = shiftDays(date, step);
    if (isBulgarianWorkingDay(formatYmd(date))) remaining--;
  }
  return formatYmd(date);
}

export function computeImmediateDeliveryDates(
  orderYmd: string,
  workingDays: number,
): { deliverBy: string; shipBy: string } {
  const deliverBy = addBulgarianWorkingDays(orderYmd, workingDays);
  const firstWorkingDay = isBulgarianWorkingDay(orderYmd)
    ? orderYmd
    : addBulgarianWorkingDays(orderYmd, 1);
  const dayBefore = addBulgarianWorkingDays(deliverBy, -1);
  const shipBy = dayBefore > firstWorkingDay ? dayBefore : firstWorkingDay;
  return { deliverBy, shipBy };
}

export function formatWorkingDaysPromise(n: number): string {
  return n === 1 ? 'до 1 работен ден' : `до ${n} работни дни`;
}
