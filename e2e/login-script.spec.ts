/** The saved-logins script inside web pages, in a real engine (native web views can't be driven here). */
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const LOGINS = readFileSync('src-tauri/src/browser/logins/page.js', 'utf8')
type Look = {
  forms: string[]
  sent: { form: string; kind: string; username: string; password: string; gone: boolean } | null
}
/** What the page's sign-in forms are and what was sent, as the backend asks it every few seconds. */
const look = (page: Page) => page.evaluate(`(${LOGINS})("look")`) as Promise<Look>
/** Fills a login, as the backend does once the user picked it. */
const fill = (page: Page, username = 'lucia', password = 's3cret "x"') =>
  page.evaluate(`(${LOGINS})("fill", ${JSON.stringify(username)}, ${JSON.stringify(password)})`)
/** The value of the field `selector`. */
const value = (page: Page, selector: string) => page.locator(selector).inputValue()

const FORM = `<form onsubmit="return false"><label>Username <input name="login"></label>
  <input name="pw" type="password"><button>Sign in</button></form>`

test('a sent login is told, and that its form went away', async ({ page }) => {
  await page.setContent(FORM)
  expect(await look(page)).toEqual({ forms: ['login|pw'], sent: null })
  await page.fill('[name=login]', 'lucia')
  await page.fill('[name=pw]', 'one')
  // Typed is not sent.
  expect((await look(page)).sent).toBeNull()
  await page.click('button')
  const sent = { form: 'login|pw', kind: 'login', username: 'lucia', password: 'one' }
  expect((await look(page)).sent).toEqual({ ...sent, gone: false })
  await page.evaluate(() => document.querySelector('form')!.remove())
  expect(await look(page)).toEqual({ forms: [], sent: { ...sent, gone: true } })
  // Told once.
  expect((await look(page)).sent).toBeNull()
})

test('a form still there after a while was refused by the site', async ({ page }) => {
  await page.clock.install()
  await page.setContent(FORM)
  await look(page)
  await page.fill('[name=pw]', 'wrong')
  await page.press('[name=pw]', 'Enter')
  expect((await look(page)).sent).toMatchObject({ username: '', password: 'wrong' })
  await page.clock.fastForward(7000)
  expect((await look(page)).sent).toBeNull()
  await page.evaluate(() => document.querySelector('form')!.remove())
  expect((await look(page)).sent).toBeNull()
})

test('a page without a form element, in any language, is understood', async ({ page }) => {
  await page.setContent(`<input id="user"><input id="pass" type="password">
    <div role="button">Anmelden</div>`)
  await look(page)
  await page.fill('#user', 'lucia')
  await page.fill('#pass', 'one')
  await page.click('div')
  expect((await look(page)).sent).toMatchObject({ form: 'user|pass', username: 'lucia' })
})

test('a button that only cancels or shows the password sends nothing', async ({ page }) => {
  await page.setContent(`<form onsubmit="return false"><input name="login">
    <input name="pw" type="password"><button type="button" id="no">Cancel</button>
    <button type="button" id="eye">Show</button><button>Sign in</button></form>`)
  await look(page)
  await page.fill('[name=pw]', 'one')
  await page.click('#no')
  await page.click('#eye')
  expect((await look(page)).sent).toBeNull()
})

test('a password shown as text is still a password', async ({ page }) => {
  await page.setContent(FORM)
  await look(page)
  await page.fill('[name=login]', 'lucia')
  await page.fill('[name=pw]', 'one')
  await page.evaluate(() => (document.querySelector<HTMLInputElement>('[name=pw]')!.type = 'text'))
  await page.click('button')
  expect((await look(page)).sent).toMatchObject({ username: 'lucia', password: 'one' })
})

test('a new password is told apart from the old one', async ({ page }) => {
  await page.setContent(`<form onsubmit="return false"><input type="password" name="old">
    <input type="password" name="a"><input type="password" name="b"><button>Save</button></form>`)
  await look(page)
  await page.fill('[name=old]', 'old')
  await page.fill('[name=a]', 'new')
  await page.fill('[name=b]', 'new')
  await page.click('button')
  expect((await look(page)).sent).toMatchObject({ kind: 'change', password: 'new' })
  await page.setContent(`<form onsubmit="return false"><input type="email" name="mail">
    <input type="password" autocomplete="new-password" name="a"><button>Join</button></form>`)
  await look(page)
  await page.fill('[name=mail]', 'l@a.com')
  await page.fill('[name=a]', 'new')
  await page.click('button')
  expect((await look(page)).sent).toMatchObject({ kind: 'signup', username: 'l@a.com' })
})

test('a name typed on its own step is told, a newsletter or a search is not', async ({ page }) => {
  await page.setContent(
    `<form onsubmit="return false"><input name="id"><button>Continue</button></form>`
  )
  await look(page)
  await page.fill('input', 'lucia')
  await page.click('button')
  expect((await look(page)).sent).toMatchObject({ kind: 'name', username: 'lucia', password: '' })
  for (const other of [
    '<input name="email"><button>Subscribe to the newsletter: continue</button>',
    '<input name="site_search"><button>Next</button>'
  ]) {
    await page.setContent(`<form onsubmit="return false">${other}</form>`)
    await look(page)
    await page.fill('input', 'lucia')
    await page.click('button')
    expect((await look(page)).sent).toBeNull()
  }
})

test('codes and card numbers are never taken for passwords', async ({ page }) => {
  await page.setContent(`<form onsubmit="return false"><input type="password" name="otpCode">
    <input type="password" name="cvc"><input type="password" autocomplete="one-time-code">
    <button>Continue</button></form>`)
  expect((await look(page)).forms).toEqual([])
  await page.fill('[name=otpCode]', '123456')
  await page.click('button')
  expect((await look(page)).sent).toBeNull()
  expect(await fill(page)).toBe('none')
})

test('a login fills both fields the way a framework notices', async ({ page }) => {
  await page.setContent(FORM)
  await page.evaluate(() => {
    // As React does: a value set through the element itself is not a change.
    for (const el of document.querySelectorAll('input')) {
      const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!
      Object.defineProperty(el, 'value', {
        get: () => own.get!.call(el),
        set: () => {
          Object.assign(window, { tracked: true })
        }
      })
      el.addEventListener('input', () => el.setAttribute('data-heard', own.get!.call(el)))
    }
  })
  expect(await fill(page)).toBe('all')
  expect(await page.locator('[name=login]').getAttribute('data-heard')).toBe('lucia')
  expect(await page.locator('[name=pw]').getAttribute('data-heard')).toBe('s3cret "x"')
  expect(await page.evaluate('window.tracked')).toBeUndefined()
})

test('a step with only a name gets only the name', async ({ page }) => {
  await page.setContent(`<form><input name="login" autocomplete="username"><button>Next</button>
    <input type="password" style="display:none"></form>`)
  expect(await fill(page)).toBe('username')
  expect(await value(page, '[name=login]')).toBe('lucia')
  expect(await value(page, '[type=password]')).toBe('')
})

test('a password never goes into a field that is hidden, covered or for a new one', async ({
  page
}) => {
  const box = (style: string, more = '') =>
    `<form><input name="login"><input type="password" style="${style}">${more}</form>`
  for (const html of [
    box('opacity:0.01'),
    box('width:2px;height:2px;padding:0;border:0'),
    box('position:absolute;left:-900px'),
    box('', '<div style="position:fixed;inset:0;background:#fff"></div>'),
    `<form><input name="login"><input type="password" autocomplete="new-password"></form>`,
    '<p>Nothing</p>'
  ]) {
    await page.setContent(html)
    expect(await fill(page), html).not.toBe('all')
    for (const field of await page.locator('[type=password]').all()) {
      expect(await field.inputValue(), html).toBe('')
    }
  }
})

test('a name that can not be changed must be the login that was picked', async ({ page }) => {
  const html = `<form><input name="login" readonly value="someone"><input type="password"></form>`
  await page.setContent(html)
  expect(await fill(page)).toBe('none')
  expect(await fill(page, 'Someone')).toBe('all')
})

test('a form inside a web component is seen and filled', async ({ page }) => {
  await page.setContent('<x-login></x-login>')
  await page.evaluate((form) => {
    document.querySelector('x-login')!.attachShadow({ mode: 'open' }).innerHTML = form
  }, FORM)
  expect((await look(page)).forms).toEqual(['login|pw'])
  expect(await fill(page)).toBe('all')
  await page.click('button')
  expect((await look(page)).sent).toMatchObject({ username: 'lucia' })
})
