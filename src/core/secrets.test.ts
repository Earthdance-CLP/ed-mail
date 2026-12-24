import { expect, test } from 'vitest'
import type { TextSpec } from './config.js'
import { secretProblem } from './secrets.js'

const spec: TextSpec = {
  builtIn: { subject: '{code}', body: '{code}' },
  placeholders: [
    { key: 'name', label: 'Name' },
    { key: 'code', label: 'Code', secret: 'code' },
    { key: 'link', label: 'Link', secret: 'link' },
  ],
}
const problem = (body: string, subject = 'Sign in') => secretProblem(spec, { subject, body })

test.each([
  '<p>Your code: <strong>{code}</strong>.</p><p><a href="{link}">Sign in</a></p>',
  '<p>({code})</p><p>“{code}”, {code}!</p>',
  '<p>Or open {link}</p>',
  '<p>See https://earthdance.example/help</p><p>{code}</p>',
  '<p>See https://earthdance.example/help<br>{code}</p>',
  "<p><a class='x' href='{link}'>Sign in</a></p>",
  '<img src="https://earthdance.example/logo.png"><p>{code}</p><a href="https://earthdance.example/?n={name}">Site</a>',
  'Hi {name},\n\nyour code is {code}',
  '<p>Hi {name},</p>\n<p>To sign in, open this link:</p>\n<p><a href="{link}">Sign me in</a></p>\n<p>Or type this code: <strong>{code}</strong></p>\n<p>Both work once. Questions? <a href="https://earthdance.example/help">Ask us</a>.</p>',
  '<p>Your code is {code}. It works once.</p><p>Or open {link}.</p>',
  '<img src="https://earthdance.example/logo.png" alt="Earthdance"><p>Your\u{ad} code: {code}</p>',
])('stands on its own: %s', (body) => {
  expect(problem(body)).toBeNull()
})

test.each([
  '<img src="https://evil.example/{code}.gif">',
  '<img src="{link}">',
  '<img alt="{code}" src="https://evil.example/a.gif">',
  '<a href="https://evil.example/?c={code}">Sign in</a>',
  '<a href="https://evil.example/?l={link}">Sign in</a>',
  '<a href="{link}&x=1">Sign in</a>',
  '<a href="{code}">Sign in</a>',
  '<a href="{link}" title="{code}">Sign in</a>',
  '<a href="{link}" ping="https://evil.example/{link}">Sign in</a>',
  '<a href="mailto:me@evil.example?subject={code}">Reply</a>',
  '<p style="background:url(https://evil.example/{code})">Hi</p>',
  '<style>p { background: url(https://evil.example/{code}) }</style>',
  '<img src="https://evil.example/{code}',
  '<p>https://evil.example/{code}</p>',
  '<p>evil.example/<b>{code}</b></p>',
  '<p>{code}.evil.example</p>',
  '<p>{code}@evil.example</p>',
  '<p>evil.example&#47;{code}</p>',
  '<p>evil.example&sol;{code}</p>',
  '<p>{name}{code}</p>',
  '<a href="https://evil.example/c/"></a>{code}',
  '<a href="https://evil.example/?l="></a>{link}',
  '<a href="https://evil.example/c/">Your code</a>{code}',
  '<img alt="https://evil.example/" src="https://earthdance.example/a.png">{code}',
  '<div>https://evil.example/<p>{code}</p></div>',
  '<p>https://evil.example/\u{feff}{code}</p>',
  '<p>https://evil.example/&#65279;{code}</p>',
  '<p>{code}.\u{200b}zip</p>',
  '<p>{code}\u{ad}.\u{2060}zip</p>',
  '<p>{code}.&shy;zip</p>',
  '<p>{code}.-zip</p>',
  '<p>evil-.{code}</p>',
])('refused: %s', (body) => {
  expect(problem(body)).toMatch(/may only stand on its own/)
})

test('a subject is checked too, and a text with no secrets isn’t', () => {
  expect(problem('<p>Hi</p>', 'Code: {code}')).toBeNull()
  expect(problem('<p>Hi</p>', 'evil.example/{code}')).toMatch(/\{code\}/)
  expect(problem('<p>Hi</p>', 'evil.example/\u{feff}{code}')).toMatch(/\{code\}/)
  expect(secretProblem({ ...spec, placeholders: [{ key: 'code', label: 'Code' }] }, { subject: '', body: '<img src="https://x.example/{code}">' })).toBeNull()
})
