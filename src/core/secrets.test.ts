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
])('refused: %s', (body) => {
  expect(problem(body)).toMatch(/may only stand on its own/)
})

test('a subject is checked too, and a text with no secrets isn’t', () => {
  expect(problem('<p>Hi</p>', 'Code: {code}')).toBeNull()
  expect(problem('<p>Hi</p>', 'evil.example/{code}')).toMatch(/\{code\}/)
  expect(secretProblem({ ...spec, placeholders: [{ key: 'code', label: 'Code' }] }, { subject: '', body: '<img src="https://x.example/{code}">' })).toBeNull()
})
