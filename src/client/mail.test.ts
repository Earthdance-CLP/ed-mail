import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { emailDocument, emailShell } from '../core/emailHtml.js'
import { ADMIN, OWNER, STAFF, app, defined, local, scopeMissing, slept } from '../testing/app.js'
import { fakeGoogle, gmailUnavailable, gmailUnauthorized } from '../testing/fakeGoogle.js'

const { api, createTest } = defined
const MINUTE = 60_000

let google: ReturnType<typeof fakeGoogle>

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2030-01-01T12:00:00Z'))
  google = fakeGoogle({ email: 'welcome@example.org' })
  vi.stubGlobal('fetch', google.fetch)
  slept.length = 0
  scopeMissing.length = 0
  local.keepConfidential = false
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function setup() {
  const t = createTest()
  /** Runs what is due now, and what that schedules for now. */
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(1)
      await t.finishInProgressScheduledFunctions()
    }
  }
  const later = async (ms: number) => {
    vi.advanceTimersByTime(ms)
    await settle()
  }
  /** Signs in to Google for a line, as the browser would. */
  const connect = async (senderKey = 'welcome', code = 'c1') => {
    const { url } = await t.mutation(api.mailAdmin.startConnect, { auth: senderKey === 'accounts' ? OWNER : ADMIN, senderKey })
    const auth = new URL(url)
    expect(auth.searchParams.get('redirect_uri')).toBe('https://example.convex.site/google/oauth/callback')
    expect(auth.searchParams.get('scope')).toContain('gmail.send')
    return await t.action(api.app.callback, { url: `https://example.convex.site/google/oauth/callback?state=${auth.searchParams.get('state')}&code=${code}` })
  }
  const log = async (status?: 'queued' | 'sending' | 'sent' | 'failed' | 'cancelled') =>
    (await t.query(api.mailAdmin.messages, { auth: STAFF, paginationOpts: { numItems: 50, cursor: null }, status })).page
  const outcomes = () => t.query(api.app.outcomes, {})
  return { t, settle, later, connect, log, outcomes }
}

describe('senders', () => {
  test('signing in connects a line, encrypted; the admin list never shows the token', async () => {
    const { t, connect } = await setup()
    expect(await connect()).toEqual({ status: 302, location: 'https://app.example.org/admin/email?connected=welcome' })
    const { senders, googleReady, redirectUri } = await t.query(api.mailAdmin.senders, { auth: ADMIN })
    expect({ googleReady, redirectUri }).toEqual({ googleReady: true, redirectUri: 'https://example.convex.site/google/oauth/callback' })
    expect(senders.find((s) => s.key === 'welcome')!.sender).toMatchObject({ account: 'welcome@example.org', connectedBy: 'Admin', lastError: null })
    expect(JSON.stringify(senders)).not.toContain('refresh')
    const row = await t.run(async (ctx) => await ctx.runQuery(app.components.mail.senders.credentials, { key: 'welcome' }))
    expect(row!.refreshTokenEnc).not.toContain('refresh-c1')
  })

  test('a state that isn’t ours is left for the app; a cancelled sign-in comes back with why', async () => {
    const { t } = await setup()
    expect(await t.action(api.app.callback, { url: 'https://example.convex.site/google/oauth/callback?state=other&code=x' })).toBeNull()
    const { url } = await t.mutation(api.mailAdmin.startConnect, { auth: ADMIN, senderKey: 'welcome' })
    const state = new URL(url).searchParams.get('state')
    const back = await t.action(api.app.callback, { url: `https://example.convex.site/google/oauth/callback?state=${state}&error=access_denied` })
    expect(back!.location).toContain('error=Google%20sign-in%20was%20cancelled.')
  })

  test('without the send permission, the sign-in is refused and the token goes to onScopeMissing, not revoked', async () => {
    google = fakeGoogle({ scope: 'openid email' })
    vi.stubGlobal('fetch', google.fetch)
    const { t, connect } = await setup()
    expect((await connect())!.location).toContain('error=Google%20sign-in%20didn%E2%80%99t%20include%20permission%20to%20send%20email.')
    expect((await t.query(api.mailAdmin.senders, { auth: ADMIN })).senders.every((s) => s.sender === null)).toBe(true)
    expect(google.revoked).toEqual([])
    expect(scopeMissing).toEqual([{ token: 'refresh-c1', email: 'sender@example.org' }])
  })

  test('send as, name and reply-to are checked and used; disconnecting revokes the grant', async () => {
    const { t, connect, settle } = await setup()
    await connect()
    await expect(t.mutation(api.mailAdmin.updateSender, { auth: ADMIN, senderKey: 'welcome', fromEmail: 'nope', fromName: '', replyTo: '' })).rejects.toThrow(/Send as/)
    await t.mutation(api.mailAdmin.updateSender, { auth: ADMIN, senderKey: 'welcome', fromEmail: 'Hello@Example.org', fromName: 'Earthdance', replyTo: 'office@example.org' })
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await settle()
    expect(google.sent[0]).toMatchObject({ from: '"Earthdance" <hello@example.org>', to: ['ana@example.org'], replyTo: 'office@example.org', subject: 'Your offer' })
    await t.mutation(api.mailAdmin.disconnect, { auth: ADMIN, senderKey: 'welcome' })
    await settle()
    expect(google.revoked).toEqual(['refresh-c1'])
  })

  test('only admins manage senders; staff may read the log', async () => {
    const { t } = await setup()
    await expect(t.query(api.mailAdmin.senders, { auth: STAFF })).rejects.toThrow('Not allowed')
    await expect(t.mutation(api.mailAdmin.startConnect, { auth: STAFF, senderKey: 'welcome' })).rejects.toThrow('Not allowed')
    expect((await t.query(api.mailAdmin.messages, { auth: STAFF, paginationOpts: { numItems: 5, cursor: null } })).page).toEqual([])
    await expect(t.query(api.mailAdmin.messages, { auth: {}, paginationOpts: { numItems: 5, cursor: null } })).rejects.toThrow('Not allowed')
  })
})

describe('batches', () => {
  const counts = (n: Record<string, unknown>) => ({ total: 0, queued: 0, sent: 0, failed: 0, cancelled: 0, cancelledAt: null, ...n })

  test('enqueueMany queues a page, skips recipients already in the batch, refuses a bad address without failing the rest, and counts', async () => {
    const { t, connect, settle } = await setup()
    await connect()
    const first = await t.mutation(api.app.blast, { batch: 'b1', to: ['a@example.org', 'b@example.org', 'not an address'] })
    expect(first.results).toEqual([
      { id: expect.any(String), status: 'queued' },
      { id: expect.any(String), status: 'queued' },
      { id: null, status: 'refused', error: expect.stringContaining('isn’t an email address') },
    ])
    const again = await t.mutation(api.app.blast, { batch: 'b1', to: ['B@example.org', 'c@example.org', 'c@example.org'] })
    expect(again.results.map((r) => r.status)).toEqual(['skipped', 'queued', 'skipped'])
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 4, queued: 3, failed: 1 }))
    await settle()
    expect(google.sent.map((m) => m.to[0]).toSorted()).toEqual(['a@example.org', 'b@example.org', 'c@example.org'])
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 4, sent: 3, failed: 1 }))
    expect(await t.query(api.app.batchCounts, { batch: 'none' })).toBeNull()
  })

  test('a message counts once through retries, a final failure, Retry failed and a resend', async () => {
    const { t, connect, settle, later, log } = await setup()
    const retriesRunOut = async () => {
      await settle()
      for (const wait of [1, 5, 25]) await later(wait * MINUTE)
    }
    await connect()
    google.refuse((m) => (m.to[0] === 'b@example.org' ? gmailUnavailable() : undefined))
    await t.mutation(api.app.blast, { batch: 'b1', to: ['a@example.org', 'b@example.org'] })
    await settle()
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 2, sent: 1, queued: 1 }))
    await retriesRunOut()
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 2, sent: 1, failed: 1 }))
    await t.mutation(api.mailAdmin.retryFailed, { auth: ADMIN, senderKey: 'welcome' })
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 2, sent: 1, queued: 1 }))
    await retriesRunOut()
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 2, sent: 1, failed: 1 }))
    google.refuse()
    const failed = (await log('failed'))[0]
    await t.mutation(api.mailAdmin.resend, { auth: ADMIN, id: failed.id })
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 2, sent: 1, queued: 1 }))
    await settle()
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 2, sent: 2 }))
    // The original stays failed in the log, but it was sent again: neither resent nor retried a second time.
    await expect(t.mutation(api.mailAdmin.resend, { auth: ADMIN, id: failed.id })).rejects.toThrow(/newer copy/)
    expect(await t.mutation(api.mailAdmin.retryFailed, { auth: ADMIN, senderKey: 'welcome' })).toBe(0)
    const listed = await t.query(api.mailAdmin.messages, { auth: STAFF, paginationOpts: { numItems: 10, cursor: null }, batch: 'b1' })
    expect(listed.page).toHaveLength(3)
  })

  test('cancelling a batch cancels what is still queued, and nothing more is queued for it', async () => {
    const { t, connect, settle, outcomes } = await setup()
    await connect()
    await t.mutation(api.app.blast, { batch: 'b1', to: ['a@example.org', 'b@example.org'] })
    expect(await t.mutation(api.app.cancelBatch, { batch: 'b1' })).toEqual({ cancelled: 2, more: false })
    expect(await t.mutation(api.app.blast, { batch: 'b1', to: ['c@example.org'] })).toEqual({ cancelled: true, results: [{ id: null, status: 'skipped' }] })
    await settle()
    expect(google.sent).toEqual([])
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 2, cancelled: 2, cancelledAt: expect.any(Number) }))
    expect(await outcomes()).toEqual([])
  })

  test('with no sender connected the batch is counted failed at once; more than 500 a call is refused', async () => {
    const { t } = await setup()
    await t.mutation(api.app.blast, { batch: 'b1', to: ['a@example.org'] })
    expect(await t.query(api.app.batchCounts, { batch: 'b1' })).toEqual(counts({ total: 1, failed: 1 }))
    await expect(t.mutation(api.app.blast, { batch: 'b2', to: Array.from({ length: 501 }, (_, i) => `p${i}@example.org`) })).rejects.toThrow(/at most 500/)
  })
})

describe('sharing an account between lines', () => {
  test('a line can use the account another line signed in to; disconnecting it doesn’t revoke the shared grant', async () => {
    const { t, connect, settle } = await setup()
    await connect('welcome', 'c1')
    await t.mutation(api.mailAdmin.updateSender, { auth: ADMIN, senderKey: 'welcome', fromEmail: '', fromName: 'Earthdance', replyTo: '' })
    await expect(t.mutation(api.mailAdmin.shareConnection, { auth: STAFF, senderKey: 'bulk', fromKey: 'welcome' })).rejects.toThrow('Not allowed')
    await expect(t.mutation(api.mailAdmin.shareConnection, { auth: ADMIN, senderKey: 'bulk', fromKey: 'accounts' })).rejects.toThrow(/isn’t connected/)
    expect(await t.mutation(api.mailAdmin.shareConnection, { auth: ADMIN, senderKey: 'bulk', fromKey: 'welcome' })).toEqual({ account: 'welcome@example.org' })
    const { senders } = await t.query(api.mailAdmin.senders, { auth: ADMIN })
    expect(senders.find((s) => s.key === 'bulk')!.sender).toMatchObject({ account: 'welcome@example.org', fromName: 'Earthdance', connectedBy: 'Admin' })
    await t.mutation(api.app.blast, { batch: 'news', sender: 'bulk', to: ['a@example.org'] })
    await settle()
    expect(google.sent[0]).toMatchObject({ from: '"Earthdance" <welcome@example.org>', to: ['a@example.org'] })
    await t.mutation(api.mailAdmin.disconnect, { auth: ADMIN, senderKey: 'bulk' })
    await settle()
    expect(google.revoked).toEqual([])
  })
})

describe('daily caps and Gmail’s limits', () => {
  const HOUR = 60 * MINUTE
  const tomorrow = Date.parse('2030-01-02T00:00:00Z')
  const line = async (t: Awaited<ReturnType<typeof setup>>['t'], key: string) => (await t.query(api.mailAdmin.senders, { auth: ADMIN })).senders.find((s) => s.key === key)!

  test('a line holds its email at its daily cap, counting every line on the account, and sends the rest the next day', async () => {
    const { t, connect, settle, later, log, outcomes } = await setup()
    await connect('welcome', 'c1')
    await connect('bulk', 'c2') // the same Google account, so they share its count
    await t.mutation(api.app.blast, { batch: 'news', sender: 'bulk', to: ['a@example.org', 'b@example.org', 'c@example.org'] })
    await settle()
    expect(google.sent).toHaveLength(2)
    const held = (await log('queued'))[0]
    expect(held).toMatchObject({ senderKey: 'bulk', attempts: 0, heldUntil: tomorrow, error: null })
    expect(await line(t, 'bulk')).toMatchObject({ dailyCap: 2, sender: { heldUntil: tomorrow, heldReason: expect.stringContaining('daily cap of 2'), sentToday: 2 } })
    // The transactional line on the same account isn't held: the difference is its own.
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await settle()
    expect(google.sent).toHaveLength(3)
    expect((await line(t, 'welcome')).sender).toMatchObject({ heldUntil: null, sentToday: 3 })
    expect(await outcomes()).toEqual([expect.objectContaining({ ok: true })])
    await later(11 * HOUR)
    expect(google.sent).toHaveLength(3)
    await later(1 * HOUR)
    expect(google.sent).toHaveLength(4)
    expect(await t.query(api.app.batchCounts, { batch: 'news' })).toMatchObject({ total: 3, sent: 3, queued: 0 })
    expect((await line(t, 'bulk')).sender).toMatchObject({ heldUntil: null, sentToday: 1 })
  })

  test('a line whose account already reached its cap holds at once', async () => {
    const { t, connect, settle, log } = await setup()
    await connect('welcome', 'c1')
    await connect('bulk', 'c2')
    await t.mutation(api.app.offer, { to: 'a@example.org' })
    await t.mutation(api.app.offer, { to: 'b@example.org' })
    await settle()
    await t.mutation(api.app.blast, { batch: 'news', sender: 'bulk', to: ['c@example.org'] })
    await settle()
    expect(google.sent).toHaveLength(2)
    expect((await log('queued'))[0]).toMatchObject({ senderKey: 'bulk', heldUntil: tomorrow })
  })

  test('Gmail’s daily limit holds the line until the next day instead of failing; no attempt is counted', async () => {
    const { t, connect, settle, later, log, outcomes } = await setup()
    await connect()
    google.refuse(() => Response.json({ error: { message: 'Daily user sending limit exceeded.', errors: [{ reason: 'dailyLimitExceeded' }] } }, { status: 429 }))
    await t.mutation(api.app.offer, { to: 'a@example.org' })
    await t.mutation(api.app.offer, { to: 'b@example.org' })
    await settle()
    expect(await log('queued')).toEqual([expect.objectContaining({ attempts: 0, heldUntil: tomorrow }), expect.objectContaining({ attempts: 0, heldUntil: tomorrow })])
    expect((await line(t, 'welcome')).sender).toMatchObject({ heldUntil: tomorrow, heldReason: expect.stringContaining('Daily user sending limit'), lastError: null })
    expect(await outcomes()).toEqual([])
    google.refuse()
    await later(11 * HOUR)
    expect(google.sent).toHaveLength(0)
    await later(1 * HOUR)
    expect((await log('sent')).map((m) => m.attempts)).toEqual([1, 1])
  })

  test('a rate limit waits until the time Gmail gives', async () => {
    const { t, connect, settle, later, log } = await setup()
    await connect()
    google.refuse(() => Response.json({ error: { message: 'User-rate limit exceeded.  Retry after 2030-01-01T12:30:00.000Z', errors: [{ reason: 'rateLimitExceeded' }] } }, { status: 429 }))
    await t.mutation(api.app.offer, { to: 'a@example.org' })
    await settle()
    expect((await log('queued'))[0]).toMatchObject({ attempts: 0, heldUntil: Date.parse('2030-01-01T12:30:00Z') })
    google.refuse()
    await later(30 * MINUTE)
    expect((await log('sent'))[0]).toMatchObject({ attempts: 1 })
  })
})

describe('queueing and the drain', () => {
  test('one-click unsubscribe links go out as headers, and stay on a resend; a bad link is refused', async () => {
    const { t, connect, settle, log } = await setup()
    await connect()
    const id = await t.mutation(api.app.offer, { to: 'ana@example.org', unsubscribe: 'https://app.example.org/unsubscribe?t=abc' })
    await settle()
    expect(google.sent[0]).toMatchObject({ listUnsubscribe: '<https://app.example.org/unsubscribe?t=abc>, <mailto:unsubscribe@example.org>', listUnsubscribePost: 'List-Unsubscribe=One-Click' })
    expect((await log())[0].listUnsubscribe).toEqual({ url: 'https://app.example.org/unsubscribe?t=abc', mailto: 'unsubscribe@example.org' })
    const copy = await t.run(async (ctx) => await ctx.runMutation(app.components.mail.messages.resend, { id, senderTitle: 'Emails to registrants', now: Date.now() }))
    expect((await log()).find((m) => m.id === copy.id)!.listUnsubscribe).toEqual({ url: 'https://app.example.org/unsubscribe?t=abc', mailto: 'unsubscribe@example.org' })
    await expect(t.mutation(api.app.offer, { to: 'ana@example.org', unsubscribe: 'https://x.org/a\r\nBcc: b@c.d' })).rejects.toThrow(/https address/)
  })

  test('a queued email goes out once, is logged with its body, and onSettled hears once', async () => {
    const { t, connect, settle, log, outcomes } = await setup()
    await connect()
    const id = await t.mutation(api.app.offer, { to: 'ana@example.org' })
    expect((await log())[0]).toMatchObject({ id, status: 'queued', kind: 'demo.offer', senderKey: 'welcome', to: ['ana@example.org'] })
    expect(await t.query(api.app.statusFor, {})).toMatchObject({ status: 'queued' })
    await settle()
    expect(google.sent).toHaveLength(1)
    expect(google.sent[0].text).toBe('Take it')
    expect((await log())[0]).toMatchObject({ status: 'sent', attempts: 1, sentAt: expect.any(Number) })
    expect(await outcomes()).toEqual([expect.objectContaining({ messageId: id, ok: true, context: { app: 'app1' } })])
    const detail = await t.query(api.mailAdmin.message, { auth: ADMIN, id })
    expect(detail).toMatchObject({ html: '<p>Take it</p>', text: 'Take it' })
    await expect(t.query(api.mailAdmin.message, { auth: STAFF, id })).rejects.toThrow('Not allowed')
  })

  test('with no sender connected it fails at once, says why, and onSettled hears in the same transaction', async () => {
    const { t, log, outcomes } = await setup()
    const id = await t.mutation(api.app.offer, { to: 'ana@example.org' })
    expect((await log())[0]).toMatchObject({ id, status: 'failed', error: expect.stringContaining('No Google account is connected for Emails to registrants') })
    expect(await outcomes()).toEqual([expect.objectContaining({ messageId: id, ok: false, error: expect.stringContaining('No Google account') })])
  })

  test('failures are retried after 1, 5 and 25 minutes, and only the final one is reported', async () => {
    const { t, connect, settle, later, log, outcomes } = await setup()
    await connect()
    google.refuse(() => gmailUnavailable())
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await settle()
    expect((await log())[0]).toMatchObject({ status: 'queued', attempts: 1, error: expect.stringContaining('Gmail answered 503') })
    expect(await outcomes()).toEqual([])
    const senders = await t.query(api.mailAdmin.senders, { auth: ADMIN })
    expect(senders.senders.find((s) => s.key === 'welcome')!.sender!.lastError).toContain('503')
    await later(MINUTE)
    await later(5 * MINUTE)
    expect(await outcomes()).toEqual([])
    await later(25 * MINUTE)
    expect((await log())[0]).toMatchObject({ status: 'failed', attempts: 4 })
    expect(await outcomes()).toEqual([expect.objectContaining({ ok: false, error: expect.stringContaining('503') })])
    await later(60 * MINUTE)
    expect((await log())[0].attempts).toBe(4)
  })

  test('a retry that works is reported as sent, and clears the line’s last error', async () => {
    const { t, connect, settle, later, log, outcomes } = await setup()
    await connect()
    google.refuse(() => gmailUnavailable())
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await settle()
    google.refuse()
    await later(MINUTE)
    expect((await log())[0]).toMatchObject({ status: 'sent', attempts: 2 })
    expect(await outcomes()).toEqual([expect.objectContaining({ ok: true })])
    expect((await t.query(api.mailAdmin.senders, { auth: ADMIN })).senders.find((s) => s.key === 'welcome')!.sender!.lastError).toBeNull()
  })

  test('a sign-in Google stopped accepting fails everything queued for the line at once, without retries', async () => {
    const { t, connect, settle, later, log, outcomes } = await setup()
    await connect()
    // The stored sign-in breaks: every refresh is refused.
    await t.run(async (ctx) => {
      const row = await ctx.runQuery(app.components.mail.senders.credentials, { key: 'welcome' })
      await ctx.runMutation(app.components.mail.senders.importSender, { key: 'welcome', account: row!.account, refreshTokenEnc: await encryptBroken(), connectedAt: 0 })
    })
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await t.mutation(api.app.offer, { to: 'ben@example.org' })
    await settle()
    expect((await log('failed')).map((m) => m.attempts)).toEqual([1, 1])
    await later(60 * MINUTE)
    expect(google.sent).toEqual([])
    expect((await outcomes()).map((o) => o.ok)).toEqual([false, false])
    expect((await outcomes())[0].error).toContain('Sign in to Google again')
    expect((await t.query(api.mailAdmin.senders, { auth: ADMIN })).senders.find((s) => s.key === 'welcome')!.sender!.lastError).toContain('Sign in to Google again')
  })

  test('an access token Gmail rejects is refreshed once before giving up', async () => {
    const { t, connect, settle, log } = await setup()
    await connect()
    let refusals = 1
    google.refuse(() => (refusals-- > 0 ? gmailUnauthorized() : undefined))
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await settle()
    expect((await log())[0].status).toBe('sent')
    expect(google.refreshes).toBe(2)
  })

  test('the access token is fetched once and kept between drains', async () => {
    const { t, connect, settle } = await setup()
    await connect()
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await settle()
    await t.mutation(api.app.offer, { to: 'ben@example.org' })
    await settle()
    expect(google.sent).toHaveLength(2)
    expect(google.refreshes).toBe(1)
    expect(new Set(google.sent.map((m) => m.auth))).toEqual(new Set(['Bearer access-1']))
  })

  test('a guard that says no cancels the email quietly', async () => {
    const { t, connect, settle, log, outcomes } = await setup()
    await connect()
    await t.mutation(api.app.setWanted, { key: 'withdrawn', yes: false })
    await t.mutation(api.app.offer, { to: 'ana@example.org', guardKey: 'withdrawn' })
    await settle()
    expect(google.sent).toEqual([])
    expect((await log())[0]).toMatchObject({ status: 'cancelled' })
    expect(await outcomes()).toEqual([])
  })

  test('a newer email in the same chain replaces one still queued, so a resend during retries sends once', async () => {
    const { t, connect, settle, later, log } = await setup()
    await connect()
    google.refuse(() => gmailUnavailable())
    await t.mutation(api.app.offer, { to: 'ana@example.org', chain: 'offer:app1' })
    await settle()
    google.refuse()
    await t.mutation(api.app.offer, { to: 'ana@example.org', chain: 'offer:app1' })
    await settle()
    await later(30 * MINUTE)
    expect(google.sent).toHaveLength(1)
    expect((await log()).map((m) => m.status)).toEqual(['sent', 'cancelled'])
    expect(await t.mutation(api.app.cancel, { chain: 'offer:app1' })).toBe(0)
  })

  test('sends from one line are paced, one drain at a time, and named files are fetched once', async () => {
    const { t, connect, settle } = await setup()
    await connect()
    for (const to of ['a@example.org', 'b@example.org', 'c@example.org']) await t.mutation(api.app.offer, { to, attachments: ['guide', 'none'] })
    await settle()
    expect(google.sent.map((m) => m.to[0])).toEqual(['a@example.org', 'b@example.org', 'c@example.org'])
    expect(google.sent[0].attachments).toEqual([{ filename: 'Guide.pdf', contentType: 'application/pdf', size: 4 }])
    expect(slept).toEqual([1500, 1500])
  })

  test('a file that can’t be fetched fails the email, not the line', async () => {
    const { t, connect, later, settle, log } = await setup()
    await connect()
    await t.mutation(api.app.offer, { to: 'ana@example.org', attachments: ['broken'] })
    await settle()
    for (const m of [1, 5, 25]) await later(m * MINUTE)
    expect((await log())[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('The guide link is broken') })
    expect((await t.query(api.mailAdmin.senders, { auth: ADMIN })).senders.find((s) => s.key === 'welcome')!.sender!.lastError).toBeNull()
  })

  test('a file that isn’t what was asked for is left off, and the email is sent with a warning', async () => {
    const { t, connect, settle, log } = await setup()
    await connect()
    await t.mutation(api.app.offer, { to: 'ana@example.org', attachments: ['guide', 'webPage'] })
    await settle()
    expect(google.sent[0].attachments).toEqual([{ filename: 'Guide.pdf', contentType: 'application/pdf', size: 4 }])
    expect((await log())[0]).toMatchObject({ status: 'sent', error: null, warning: 'Sent without the webPage attachment: The link leads to a web page, not a file.' })
  })

  test('a drain that crashed leaves its claim; the next one takes over when the lease runs out', async () => {
    const { t, connect, later, log } = await setup()
    await connect()
    // A drain claims the email and dies before sending: the row stays "sending" with the lease held.
    await t.run(async (ctx) => {
      const queued = await ctx.runMutation(app.components.mail.messages.enqueue, {
        kind: 'demo.offer',
        senderKey: 'welcome',
        senderTitle: 'Emails to registrants',
        to: ['ana@example.org'],
        subject: 'Your offer',
        html: '<p>x</p>',
        text: 'x',
        now: Date.now(),
      })
      // Its drain was never scheduled: this claim is that drain's, which then dies.
      const claim = await ctx.runMutation(app.components.mail.drain.claim, { senderKey: 'welcome', senderTitle: 'x', leaseId: queued.drain!.leaseId, batch: 5, now: Date.now() })
      expect(claim.state).toBe('claimed')
    })
    // Another email arrives: the dead drain's lease is still live, so no new drain yet.
    await t.mutation(api.app.offer, { to: 'ben@example.org' })
    await later(1)
    expect(google.sent).toEqual([])
    await later(4 * MINUTE)
    expect(google.sent.map((m) => m.to[0]).sort()).toEqual(['ana@example.org', 'ben@example.org'])
    expect((await log()).every((m) => m.status === 'sent')).toBe(true)
  })

  test('a drain that runs past its lease stops; the drain that took over sends each email once', async () => {
    const { t, connect, later, log } = await setup()
    await connect()
    // A drain takes the lease for Ana's email (it is never scheduled: it stands for a slow drain).
    const leaseId = await t.run(async (ctx) => {
      const queued = await ctx.runMutation(app.components.mail.messages.enqueue, {
        kind: 'demo.offer',
        senderKey: 'welcome',
        senderTitle: 'Emails to registrants',
        to: ['ana@example.org'],
        subject: 'Your offer',
        html: '<p>x</p>',
        text: 'x',
        now: Date.now(),
      })
      return queued.drain!.leaseId
    })
    // Ben's email waits behind that lease, so a takeover is scheduled for when it runs out.
    await t.mutation(api.app.offer, { to: 'ben@example.org' })
    // The slow drain claims both, then takes longer than the lease before sending either.
    const claim = await t.run((ctx) => ctx.runMutation(app.components.mail.drain.claim, { senderKey: 'welcome', senderTitle: 'x', leaseId, batch: 5, now: Date.now() }))
    expect(claim.state === 'claimed' && claim.messages.length).toBe(2)
    await later(4 * MINUTE)
    expect(google.sent.map((m) => m.to[0]).sort()).toEqual(['ana@example.org', 'ben@example.org'])
    // The slow drain wakes up: before each send it asks, and is told the emails are no longer its own.
    for (const m of await log()) {
      const go = await t.run((ctx) => ctx.runMutation(app.components.mail.drain.begin, { id: m.id, senderKey: 'welcome', leaseId, now: Date.now() }))
      expect(go).not.toBe('go')
    }
    expect(google.sent).toHaveLength(2)
  })

  test('a claim settled by its first drain is skipped by the drain that took over', async () => {
    const { t, connect } = await setup()
    await connect()
    const out = await t.run(async (ctx) => {
      const queued = await ctx.runMutation(app.components.mail.messages.enqueue, {
        kind: 'demo.offer',
        senderKey: 'welcome',
        senderTitle: 'Emails to registrants',
        to: ['ana@example.org'],
        subject: 'Your offer',
        html: '<p>x</p>',
        text: 'x',
        now: Date.now(),
      })
      const first = queued.drain!.leaseId
      await ctx.runMutation(app.components.mail.drain.claim, { senderKey: 'welcome', senderTitle: 'x', leaseId: first, batch: 5, now: Date.now() })
      // The first drain's send is slow: the lease runs out and a second drain claims the same email.
      const later = Date.now() + 4 * MINUTE
      const claim = await ctx.runMutation(app.components.mail.drain.claim, { senderKey: 'welcome', senderTitle: 'x', leaseId: 'second', batch: 5, now: later })
      const id = claim.state === 'claimed' ? claim.messages[0].message.id : null
      // The first drain's send went through after all, and it says so.
      await ctx.runMutation(app.components.mail.drain.settle, { id: id!, now: later + 1 })
      return {
        second: await ctx.runMutation(app.components.mail.drain.begin, { id: id!, senderKey: 'welcome', leaseId: 'second', now: later + 2 }),
        first: await ctx.runMutation(app.components.mail.drain.begin, { id: id!, senderKey: 'welcome', leaseId: first, now: later + 2 }),
      }
    })
    expect(out).toEqual({ second: 'skip', first: 'lost' })
  })

  test('“Retry failed emails” queues the line’s failures again once it is connected', async () => {
    const { t, connect, settle, log, outcomes } = await setup()
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await expect(t.mutation(api.mailAdmin.retryFailed, { auth: ADMIN, senderKey: 'welcome' })).rejects.toThrow(/Connect a Google account/)
    await connect()
    expect(await t.mutation(api.mailAdmin.retryFailed, { auth: ADMIN, senderKey: 'welcome' })).toBe(1)
    await settle()
    expect((await log())[0]).toMatchObject({ status: 'sent' })
    expect((await outcomes()).map((o) => o.ok)).toEqual([false, true])
  })

  test('the log resends a stored copy, but not an email that has to be rebuilt', async () => {
    const { t, connect, settle, log } = await setup()
    await connect('accounts')
    const sent = await t.action(api.app.sendNow, { to: 'ana@example.org' })
    expect(sent.ok).toBe(true)
    await t.mutation(api.mailAdmin.resend, { auth: ADMIN, id: sent.id })
    await settle()
    expect(google.sent.map((m) => m.subject)).toEqual(['Invoice', 'Invoice'])
    expect((await log())[0]).toMatchObject({ resendOf: sent.id, by: 'Admin', status: 'sent' })

    await connect('welcome', 'c2')
    const offer = await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await settle()
    await expect(t.mutation(api.mailAdmin.resend, { auth: ADMIN, id: offer })).rejects.toThrow(/send it again from where it belongs/)
  })

  test('sendNow sends once and logs names and sizes of files, which can’t be resent', async () => {
    const { t, connect, log } = await setup()
    expect(await t.action(api.app.sendNow, { to: 'ana@example.org' })).toMatchObject({ ok: false, error: expect.stringContaining('Account emails') })
    await connect('accounts')
    const res = await t.action(api.app.sendNow, { to: 'ana@example.org', withFile: true })
    expect(res.ok).toBe(true)
    expect(google.sent[0]).toMatchObject({ text: 'Attached.\n\nThanks', attachments: [{ filename: 'Invoice.pdf', contentType: 'application/pdf', size: 3 }] })
    // Typed as plain text: framed like every other email.
    expect(google.sent[0].html).toBe(emailDocument(emailShell('<p>Attached.</p>\n<p>Thanks</p>')))
    expect((await log())[0]).toMatchObject({ status: 'sent', files: [{ filename: 'Invoice.pdf', size: 3 }] })
    await expect(t.mutation(api.mailAdmin.resend, { auth: ADMIN, id: res.id })).rejects.toThrow(/files attached/)
  })

  test('sendNow leaves off a file that isn’t what was asked for, and says so in its result and the log', async () => {
    const { t, connect, log } = await setup()
    await connect('accounts')
    const res = await t.action(api.app.sendNow, { to: 'ana@example.org', attachments: ['guide', 'webPage'] })
    expect(res).toMatchObject({ ok: true, warning: 'Sent without the webPage attachment: The link leads to a web page, not a file.' })
    expect(google.sent[0].attachments).toEqual([{ filename: 'Guide.pdf', contentType: 'application/pdf', size: 4 }])
    expect((await log())[0]).toMatchObject({ status: 'sent', warning: res.warning })
  })

  test('a test email goes to the admin pressing the button', async () => {
    const { t, connect, settle } = await setup()
    await connect()
    await t.mutation(api.mailAdmin.sendTest, { auth: ADMIN, senderKey: 'welcome' })
    await settle()
    expect(google.sent[0]).toMatchObject({ to: ['admin@example.org'], subject: 'Test email: Emails to registrants' })
  })

  test('the letter editor’s test sends its preview, as it is, from the kind’s line', async () => {
    const { t, connect, settle } = await setup()
    await connect()
    const html = '<table><tr><td><p>Hi Ana, <a href="https://example.org/x">take it</a></p></td></tr></table>'
    await t.mutation(api.mailAdmin.sendTest, { auth: ADMIN, senderKey: 'welcome', letter: { subject: 'Your offer, Ana', html } })
    await settle()
    expect(google.sent[0]).toMatchObject({ to: ['admin@example.org'], subject: 'Test: Your offer, Ana' })
    expect(google.sent[0].html).toContain('<table>')
  })

  test('recipients are checked; the log is searched by address', async () => {
    const { t, connect } = await setup()
    await expect(t.mutation(api.app.offer, { to: 'not an address' })).rejects.toThrow(/isn’t an email address/)
    await connect()
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    await t.mutation(api.app.offer, { to: 'ben@example.org' })
    const found = await t.query(api.mailAdmin.searchMessages, { auth: STAFF, text: 'ben@example.org' })
    expect(found.map((m) => m.to[0])).toEqual(['ben@example.org'])
  })
})

describe('wording', () => {
  test('saving cleans the HTML and checks the placeholders; reset goes back to the built-in', async () => {
    const { t } = await setup()
    await expect(t.mutation(api.mailAdmin.saveText, { auth: ADMIN, kind: 'demo.offer', subject: 'Hi', body: '<p>No link</p>' })).rejects.toThrow('It must include {link}.')
    await expect(t.mutation(api.mailAdmin.saveText, { auth: ADMIN, kind: 'demo.offer', subject: 'Hi', body: '<p>{link} {nope}</p>' })).rejects.toThrow(/\{nope\}/)
    await expect(t.mutation(api.mailAdmin.saveText, { auth: ADMIN, kind: 'demo.offer', subject: ' ', body: '<p>{link}</p>' })).rejects.toThrow(/subject/)
    const stored = await t.mutation(api.mailAdmin.saveText, {
      auth: ADMIN,
      kind: 'demo.offer',
      subject: ' Hi  {first_name} ',
      body: '<p onclick="x()">Go: <a href="{link}">here</a></p><script>x</script>',
    })
    // Returned as stored, so the editor shows the cleaned text rather than what was typed.
    expect(stored).toEqual({ subject: 'Hi {first_name}', body: '<p>Go: <a href="{link}">here</a></p>&lt;script&gt;x&lt;/script&gt;' })
    expect(await t.query(api.app.text, { kind: 'demo.offer' })).toEqual({ ...stored, custom: true })
    const texts = await t.query(api.mailAdmin.texts, { auth: ADMIN })
    expect(texts.map((x) => x.kind)).toEqual(['accounts.signIn', 'demo.offer', 'demo.info'])
    expect(texts[1]).toMatchObject({ custom: true, updatedBy: 'Admin', builtIn: { subject: 'Your offer, {first_name}' } })
    await t.mutation(api.mailAdmin.resetText, { auth: ADMIN, kind: 'demo.offer' })
    expect(await t.query(api.app.text, { kind: 'demo.offer' })).toMatchObject({ subject: 'Your offer, {first_name}', custom: false })
  })

  test('a text that isn’t an email has no subject', async () => {
    const { t } = await setup()
    await t.mutation(api.mailAdmin.saveText, { auth: ADMIN, kind: 'demo.info', subject: 'ignored', body: '<p>Six hours.</p>' })
    expect(await t.query(api.app.text, { kind: 'demo.info' })).toEqual({ subject: '', body: '<p>Six hours.</p>', custom: true })
  })
})

describe('confidential emails', () => {
  const CODE = '482913'
  const page = { numItems: 50, cursor: null }
  type T = Awaited<ReturnType<typeof setup>>['t']

  /** Everything the admin api, a badge and the component's own queries say about an email. */
  const everythingSaid = async (t: T, id: string) => {
    const { messages } = app.components.mail
    return JSON.stringify([
      ...(await Promise.all([
        t.query(api.mailAdmin.messages, { auth: OWNER, paginationOpts: page }),
        t.query(api.mailAdmin.searchMessages, { auth: OWNER, text: 'ana@example.org' }),
        t.query(api.mailAdmin.message, { auth: OWNER, id }),
        t.query(api.app.signInStatus, {}),
        t.query(api.app.outcomes, {}),
      ])),
      ...(await t.run(async (ctx) => [
        await ctx.runQuery(messages.list, { paginationOpts: page }),
        await ctx.runQuery(messages.search, { text: 'ana@example.org' }),
        await ctx.runQuery(messages.get, { id }),
        await ctx.runQuery(messages.getWithBody, { id }),
        await ctx.runQuery(messages.statusFor, { ref: { type: 'account', id: 'a1' } }),
        await ctx.runQuery(app.components.mail.maintenance.unreported, {}),
      ])),
    ])
  }

  test('the recipient gets the code in the subject; the log has the kind’s title, from the queue to the end', async () => {
    const { t, connect, settle, log } = await setup()
    await connect('accounts')
    const id = await t.mutation(api.app.signIn, { to: 'ana@example.org', code: CODE })
    expect((await log())[0]).toMatchObject({ id, status: 'queued', subject: 'Sign-in email' })
    expect(await everythingSaid(t, id)).not.toContain(CODE)
    await settle()
    expect(google.sent).toHaveLength(1)
    expect(google.sent[0]).toMatchObject({ to: ['ana@example.org'], subject: `Your code: ${CODE}` })
    expect(google.sent[0].html).toContain(CODE)
    expect((await log())[0]).toMatchObject({ status: 'sent', subject: 'Sign-in email' })
    expect(await everythingSaid(t, id)).not.toContain(CODE)
    expect(await t.query(api.mailAdmin.message, { auth: OWNER, id })).toMatchObject({ html: '', text: '' })
  })

  test('a retry still sends the real subject and body; one given up is reported by title and can’t be sent again', async () => {
    const { t, connect, settle, later, log, outcomes } = await setup()
    await connect('accounts')
    google.refuse(() => gmailUnavailable())
    const first = await t.mutation(api.app.signIn, { to: 'ana@example.org', code: CODE })
    await settle()
    expect((await log())[0]).toMatchObject({ status: 'queued', attempts: 1, subject: 'Sign-in email' })
    expect(await everythingSaid(t, first)).not.toContain(CODE)
    google.refuse()
    await later(1 * MINUTE)
    expect(google.sent[0]).toMatchObject({ subject: `Your code: ${CODE}` })

    google.refuse(() => gmailUnavailable())
    const id = await t.mutation(api.app.signIn, { to: 'ana@example.org', code: CODE })
    await settle()
    for (const wait of [1, 5, 25]) await later(wait * MINUTE)
    google.refuse()
    expect((await outcomes()).at(-1)).toMatchObject({ messageId: id, ok: false })
    expect(await everythingSaid(t, id)).not.toContain(CODE)
    await expect(t.mutation(api.mailAdmin.resend, { auth: OWNER, id })).rejects.toThrow(/confidential/)
    await expect(t.run((ctx) => ctx.runMutation(app.components.mail.messages.resend, { id, senderTitle: 'x', now: Date.now() }))).rejects.toThrow(/confidential/)
    expect(await t.mutation(api.mailAdmin.retryFailed, { auth: OWNER, senderKey: 'accounts' })).toBe(0)
    await t.mutation(api.mailAdmin.updateSettings, { auth: OWNER, digestTo: 'office@example.org' })
    await t.action(api.app.digest, {})
    const report = google.sent.at(-1)!
    expect(report.html).toContain('Sign-in email')
    expect(report.raw + report.html + report.text).not.toContain(CODE)
  })

  test('sendNow, an unconnected line and a replaced email keep nothing either', async () => {
    const { t, connect, settle, log } = await setup()
    const failed = await t.mutation(api.app.signIn, { to: 'ana@example.org', code: CODE })
    expect((await log())[0]).toMatchObject({ id: failed, status: 'failed', subject: 'Sign-in email' })
    expect(await everythingSaid(t, failed)).not.toContain(CODE)
    await connect('accounts')
    const now = await t.action(api.app.signInNow, { to: 'ana@example.org', code: CODE })
    expect(now.ok).toBe(true)
    expect(google.sent[0]).toMatchObject({ subject: `Your code: ${CODE}` })
    expect(await everythingSaid(t, now.id)).not.toContain(CODE)
    const replaced = await t.mutation(api.app.signIn, { to: 'ana@example.org', code: CODE, chain: 'c' })
    await t.mutation(api.app.signIn, { to: 'ana@example.org', code: '000111', chain: 'c' })
    await settle()
    expect((await log('cancelled')).map((m) => m.id)).toEqual([replaced])
    expect(google.sent.map((m) => m.subject)).toEqual([`Your code: ${CODE}`, 'Your code: 000111'])
    expect(await everythingSaid(t, replaced)).not.toContain(CODE)
  })

  test('one queued before the kind was confidential still goes out, and its log row hides the subject and body', async () => {
    const { t, connect, settle, log } = await setup()
    await connect('accounts')
    const before = (to: string) =>
      t.run(
        async (ctx) =>
          (
            await ctx.runMutation(app.components.mail.messages.enqueue, {
              kind: 'accounts.signIn',
              senderKey: 'accounts',
              senderTitle: 'Account emails',
              to: [to],
              subject: `Your code: ${CODE}`,
              html: `<p>${CODE}</p>`,
              text: CODE,
              ref: { type: 'account', id: 'a1' },
              now: Date.now(),
            })
          ).id,
      )
    const old = await before('old@example.org')
    const said = async () =>
      JSON.stringify([
        await log(),
        await t.query(api.mailAdmin.searchMessages, { auth: OWNER, text: 'old@example.org' }),
        await t.query(api.mailAdmin.message, { auth: OWNER, id: old }),
        await t.query(api.app.signInStatus, {}),
      ])
    expect(await said()).not.toContain(CODE)
    // A new email on the line starts its drain, which takes the old one too.
    await t.mutation(api.app.signIn, { to: 'ana@example.org', code: '000111' })
    vi.advanceTimersByTime(4 * MINUTE)
    await settle()
    await t.mutation(api.app.signIn, { to: 'ana@example.org', code: '000222' })
    await settle()
    expect(google.sent.find((m) => m.to[0] === 'old@example.org')).toMatchObject({ subject: `Your code: ${CODE}`, text: CODE })
    expect(await said()).not.toContain(CODE)
    await expect(t.mutation(api.mailAdmin.resend, { auth: OWNER, id: old })).rejects.toThrow(/confidential/)
    await t.run((ctx) => ctx.runMutation(app.components.mail.messages.finish, { id: old, error: 'gave up', now: Date.now() }))
    expect(await t.mutation(api.mailAdmin.retryFailed, { auth: OWNER, senderKey: 'accounts' })).toBe(0)
  })

  test('a local backend may keep the body for its developer; the admin api still shows none', async () => {
    local.keepConfidential = true
    const { t, log } = await setup()
    const id = await t.mutation(api.app.signIn, { to: 'ana@example.org', code: CODE })
    expect((await log())[0].subject).toBe('Sign-in email')
    expect(await t.query(api.mailAdmin.message, { auth: OWNER, id })).toMatchObject({ html: '', text: '' })
    const kept = await t.run((ctx) => ctx.runQuery(app.components.mail.messages.getWithBody, { id }))
    expect(kept).toMatchObject({ message: { subject: 'Sign-in email' }, text: expect.stringContaining(CODE) })
  })

  const good = { kind: 'accounts.signIn', subject: 'Code {code}', body: '<p>{code}</p>' }

  test('only who the app says may change its wording or test a letter on its line; other wording stays every admin’s', async () => {
    const { t, connect } = await setup()
    await connect('accounts')
    await expect(t.mutation(api.mailAdmin.saveText, { auth: ADMIN, ...good })).rejects.toThrow('Only the owner')
    await expect(t.mutation(api.mailAdmin.resetText, { auth: ADMIN, kind: 'accounts.signIn' })).rejects.toThrow('Only the owner')
    await expect(t.mutation(api.mailAdmin.sendTest, { auth: ADMIN, senderKey: 'accounts', letter: { subject: 'Code', html: '<p>1</p>' } })).rejects.toThrow('Only the owner')
    await expect(t.mutation(api.mailAdmin.saveText, { auth: STAFF, ...good })).rejects.toThrow('Not allowed')
    const lockedFor = async (auth: { token: string }) => (await t.query(api.mailAdmin.texts, { auth })).flatMap((x) => (x.locked ? [x.kind] : []))
    expect(await lockedFor(ADMIN)).toEqual(['accounts.signIn'])
    expect(await lockedFor(OWNER)).toEqual([])
    await t.mutation(api.mailAdmin.saveText, { auth: ADMIN, kind: 'demo.info', subject: '', body: '<p>Six.</p>' })
    await t.mutation(api.mailAdmin.sendTest, { auth: ADMIN, senderKey: 'accounts' })
    await t.mutation(api.mailAdmin.sendTest, { auth: ADMIN, senderKey: 'welcome', letter: { subject: 'Hi', html: '<p>1</p>' } })
    expect(await t.mutation(api.mailAdmin.saveText, { auth: OWNER, ...good })).toEqual({ subject: good.subject, body: good.body })
    await t.mutation(api.mailAdmin.sendTest, { auth: OWNER, senderKey: 'accounts', letter: { subject: 'Code', html: '<p>1</p>' } })
    await t.mutation(api.mailAdmin.resetText, { auth: OWNER, kind: 'accounts.signIn' })
  })

  test('only who the app says may connect its line to an account, by signing in or with another line’s; other lines stay every admin’s', async () => {
    const { t, connect } = await setup()
    await connect('welcome')
    const share = { senderKey: 'accounts', fromKey: 'welcome' }
    await expect(t.mutation(api.mailAdmin.startConnect, { auth: ADMIN, senderKey: 'accounts' })).rejects.toThrow('Only the owner')
    await expect(t.mutation(api.mailAdmin.shareConnection, { auth: ADMIN, ...share })).rejects.toThrow('Only the owner')
    const lockedFor = async (auth: { token: string }) => (await t.query(api.mailAdmin.senders, { auth })).senders.flatMap((s) => (s.locked ? [s.key] : []))
    expect(await lockedFor(ADMIN)).toEqual(['accounts'])
    expect(await lockedFor(OWNER)).toEqual([])
    expect(await t.mutation(api.mailAdmin.shareConnection, { auth: OWNER, ...share })).toEqual({ account: 'welcome@example.org' })
  })

  test('wording that sends the code elsewhere isn’t saved, by anyone; saved before the check, the built-in goes out instead', async () => {
    const { t, connect, settle } = await setup()
    await connect('accounts')
    const leak = '<p>{code}</p><img src="https://evil.example/{code}.gif">'
    await expect(t.mutation(api.mailAdmin.saveText, { auth: OWNER, ...good, body: leak })).rejects.toThrow(/\{code\} may only stand on its own/)
    await expect(t.mutation(api.mailAdmin.saveText, { auth: OWNER, ...good, body: '<p style="background:url(https://evil.example/{code})">{code}</p>' })).rejects.toThrow(/\{code\} may only/)
    await t.run((ctx) => ctx.runMutation(app.components.mail.texts.save, { key: 'accounts.signIn', subject: 'Mine: {code}', body: leak, by: 'Mallory', now: 0 }))
    await t.mutation(api.app.signIn, { to: 'ana@example.org', code: CODE })
    await settle()
    expect(google.sent[0]).toMatchObject({ subject: `Your code: ${CODE}` })
    expect(google.sent[0].html).not.toContain('evil.example')
    const row = (await t.query(api.mailAdmin.texts, { auth: OWNER })).find((x) => x.kind === 'accounts.signIn')
    expect(row).toMatchObject({ custom: true, updatedBy: 'Mallory', unused: expect.stringMatching(/may only stand on its own/) })
  })
})

describe('keeping and reporting', () => {
  test('cleanup deletes messages and bodies past the retention days, and keeps what is still queued', async () => {
    const { t, connect, settle, log } = await setup()
    await t.mutation(api.mailAdmin.updateSettings, { auth: ADMIN, retentionDays: 30 })
    await connect()
    google.refuse(() => gmailUnavailable())
    await t.mutation(api.app.offer, { to: 'old@example.org' })
    await settle()
    google.refuse()
    const queued = await t.run(async (ctx) =>
      ctx.runMutation(app.components.mail.messages.enqueue, { kind: 'demo.offer', senderKey: 'welcome', senderTitle: 'x', to: ['q@example.org'], subject: 's', html: 'h', text: 't', now: Date.now() }),
    )
    void queued
    vi.setSystemTime(Date.now() + 31 * 24 * 60 * MINUTE)
    await t.run(async (ctx) => {
      // The first one is sent long ago; the stuck one stays queued.
      const sent = (await ctx.runQuery(app.components.mail.messages.search, { text: 'old@example.org' }))[0]
      expect(sent).toBeTruthy()
    })
    await t.mutation(api.mailAdmin.updateSettings, { auth: ADMIN, retentionDays: 30 })
    // Settle the old one as failed so it can be deleted.
    await t.run(async (ctx) => {
      const [m] = await ctx.runQuery(app.components.mail.messages.search, { text: 'old@example.org' })
      await ctx.runMutation(app.components.mail.messages.finish, { id: m.id, error: 'gave up', now: Date.now() })
    })
    expect(await t.mutation(api.app.cleanup, {})).toEqual({ deleted: 1, more: false })
    expect((await log()).map((m) => m.to[0])).toEqual(['q@example.org'])
    expect(await t.run(async (ctx) => (await ctx.runQuery(app.components.mail.messages.search, { text: 'old' })).length)).toBe(0)
  })

  test('settings are checked', async () => {
    const { t } = await setup()
    expect(await t.query(api.mailAdmin.settings, { auth: ADMIN })).toEqual({ retentionDays: 183, digestTo: '', retryMinutes: [1, 5, 25] })
    await expect(t.mutation(api.mailAdmin.updateSettings, { auth: ADMIN, retentionDays: 0 })).rejects.toThrow(/whole number of days/)
    await expect(t.mutation(api.mailAdmin.updateSettings, { auth: ADMIN, digestTo: 'nope' })).rejects.toThrow(/email address/)
  })

  test('the digest reports each failure once, from a healthy sender, and never its own failures', async () => {
    const { t, connect, settle, later } = await setup()
    await connect('accounts')
    // No address set: no report.
    await t.mutation(api.app.offer, { to: 'ana@example.org' })
    expect(await t.action(api.app.digest, {})).toBeNull()
    await t.mutation(api.mailAdmin.updateSettings, { auth: ADMIN, digestTo: 'office@example.org' })
    expect(await t.query(api.mailAdmin.failureCount, { auth: STAFF })).toBe(1)
    expect(await t.action(api.app.digest, {})).toEqual({ sent: 1 })
    const report = google.sent.at(-1)!
    expect(report).toMatchObject({ to: ['office@example.org'], subject: '1 email failed' })
    expect(report.html).toContain('No Google account is connected for Emails to registrants')
    expect(report.html).toContain('https://app.example.org/admin/email?tab=log')
    expect(await t.action(api.app.digest, {})).toBeNull()

    // The report itself fails: it isn't reported, and the failure it carried waits for the next one.
    await t.mutation(api.app.offer, { to: 'ben@example.org' })
    google.refuse(() => gmailUnavailable())
    expect(await t.action(api.app.digest, {})).toBeNull()
    google.refuse()
    expect(await t.action(api.app.digest, {})).toEqual({ sent: 1 })
    expect(google.sent.at(-1)!.html).toContain('ben@example.org')
    void settle
    void later
  })
})

/** A refresh token Google will refuse, encrypted as the library stores them. */
async function encryptBroken() {
  const { encryptToken } = await import('../core/tokenCrypt.js')
  return encryptToken('client-secret', 'revoked-token')
}
