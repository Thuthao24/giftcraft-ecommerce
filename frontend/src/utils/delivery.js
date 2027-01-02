// Same rules as the server: Vietnam time, and the shop needs 2 hours to prepare a same-day box
export const DELIVERY_SLOTS = [
  { value: '08:00-12:00', label: '08:00–12:00 (Sáng)', cutoffMinutes: 10 * 60 },
  { value: '13:00-17:00', label: '13:00–17:00 (Chiều)', cutoffMinutes: 15 * 60 },
  { value: '17:00-21:00', label: '17:00–21:00 (Tối)', cutoffMinutes: 19 * 60 },
];

const DAY_MS = 24 * 3600 * 1000;

export function vietnamClock(now = Date.now()) {
  const vn = new Date(now + 7 * 3600 * 1000);
  return {
    today: vn.toISOString().slice(0, 10),
    tomorrow: new Date(vn.getTime() + DAY_MS).toISOString().slice(0, 10),
    minutes: vn.getUTCHours() * 60 + vn.getUTCMinutes(),
  };
}

// Last day the shop takes a booking for, "2026-03-02"
export const lastBookableDay = (today, maxDays) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + maxDays * DAY_MS).toISOString().slice(0, 10);

export function isSlotOpen(slot, date, clock) {
  return date !== clock.today || clock.minutes < slot.cutoffMinutes;
}

// Turns what the customer picked into the nearest date and slot that can really be delivered
export function resolveSchedule({ isInnerCity, isExpress, date, slot, clock }) {
  const openToday = DELIVERY_SLOTS.some((s) => clock.minutes < s.cutoffMinutes);
  const canToday = isInnerCity && isExpress && openToday;
  const minDate = canToday ? clock.today : clock.tomorrow;
  if (!isInnerCity) return { minDate, date: date >= minDate ? date : '', slot: '', openToday };
  const finalDate = date >= minDate ? date : minDate;
  const open = DELIVERY_SLOTS.filter((s) => isSlotOpen(s, finalDate, clock));
  return { minDate, date: finalDate, slot: open.some((s) => s.value === slot) ? slot : open[0].value, openToday };
}

// "2026-01-31" -> "31/01/2026"
export const formatDay = (ymd) => String(ymd || '').slice(0, 10).split('-').reverse().join('/');

export function minutesSince(value) {
  const raw = String(value || '').trim();
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw);
  return Number.isNaN(ms) ? 0 : (Date.now() - ms) / 60000;
}

export const CANCEL_WINDOW_MINUTES = 30;
export const PAYMENT_WINDOW_MINUTES = 15;
export const minutesLeft = (createdAt, windowMinutes) =>
  Math.max(0, Math.ceil(windowMinutes - minutesSince(createdAt)));
