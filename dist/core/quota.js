// Gmail's daily sending limits, and the day they are counted by. Google counts per account over a
// rolling 24 hours; the library counts per UTC day, which is simpler to show and to wait for, so a
// cap should sit a little under Google's limit.
/** Google's published daily limits per account; set a line's dailyCap a little under its account's. */
export const GMAIL_DAILY_LIMITS = { workspace: 2000, consumer: 500 };
const DAY_MS = 24 * 60 * 60 * 1000;
/** The UTC day a time falls on, e.g. "2030-01-01": what sends are counted by. */
export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
/** The next UTC midnight: when a line held by its daily cap may send again. */
export const nextUtcDay = (ms) => Math.floor(ms / DAY_MS) * DAY_MS + DAY_MS;
//# sourceMappingURL=quota.js.map