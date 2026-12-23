const DAY = 86_400_000;
const LEVELS = "▂▃▄▅▆▇█";

const dateOf = (day) => new Date(day * DAY).toISOString().split("T")[0];
const dayOf = (date) => Math.floor(Date.parse(date) / DAY);

/** The UTC day of a timestamp, as a day number. */
export const dayNumber = (time) => Math.floor(time / DAY);

/** @param {Map<number, number>} counts Requests by day number. */
export function daysOf(counts) {
  return [...counts].sort(([a], [b]) => a - b).map(([day, requests]) => ({ date: dateOf(day), requests }));
}

/**
 * Group days into at most `limit` equal steps, with empty ones filled in. Steps are counted back from
 * the last day, so that only the first one can cover fewer days than the others.
 * @param {{ date: string, requests: number }[]} days
 * @param {{ from: string, to: string }} period
 */
export function trend(days, period, limit = 62) {
  const start = dayOf(period.from);
  const end = dayOf(period.to);
  const span = end - start + 1;
  const size = span <= limit ? 1 : span <= limit * 7 ? 7 : Math.ceil(span / limit);
  const total = Math.ceil(span / size);
  const steps = Array.from({ length: total }, (_, index) => ({
    date: dateOf(Math.max(start, end + 1 - (total - index) * size)), requests: 0,
  }));
  for (const { date, requests } of days) steps[total - 1 - Math.floor((end - dayOf(date)) / size)].requests += requests;
  return { unit: size === 1 ? "day" : size === 7 ? "week" : `${size} days`, steps };
}

/** One character per step. The lowest bar means no requests. */
export function sparkline(steps) {
  const highest = Math.max(...steps.map(({ requests }) => requests));
  return steps.map(({ requests }) => requests ? LEVELS[Math.ceil(requests / highest * LEVELS.length) - 1] : "▁").join("");
}
