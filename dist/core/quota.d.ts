/** Google's published daily limits per account; set a line's dailyCap a little under its account's. */
export declare const GMAIL_DAILY_LIMITS: {
    readonly workspace: 2000;
    readonly consumer: 500;
};
/** The UTC day a time falls on, e.g. "2030-01-01": what sends are counted by. */
export declare const utcDay: (ms: number) => string;
/** The next UTC midnight: when a line held by its daily cap may send again. */
export declare const nextUtcDay: (ms: number) => number;
//# sourceMappingURL=quota.d.ts.map