// Saved logins inside a page. `look` tells which sign-in forms are on screen and what the user
// sent with one, so the app can offer to save it; `fill` types a login the user picked into the
// form. What it returns comes from the page and is checked again by the backend, which only runs
// `fill` where the address is the login's own.
// shortcut: only the page itself, not the frames in it; add them if users miss sign-ins there.
//
// Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
// oxlint-disable-next-line no-unused-vars -- the backend wraps it and calls it with its arguments
function logins(step, username, password) {
  const KEY = Symbol.for('nexum.logins')
  /** Sets up what the steps share. */
  const start = () => {
    /** A form still on screen this long after it was sent: the site refused it. */
    const REFUSED_MS = 6000
    const TEXT = /^(text|email|number|search|tel|url)$/
    const CODE =
      /one ?time|\b(otp|otc|totp|sms|2fa|mfa)\b|verif(y|ication)? ?code|two ?factor|2 ?factor|security ?code|ssn|social ?security|cvc|cvv|csc|card ?(verification|security)/
    const NAME = /user.?name|login|e-?mail|account|user.?id|identifier/i
    const SEARCH = /\b(search|query|find)\b/
    const NEWS = /newsletter|subscri(be|ption)|mailing.?list/i
    const GO = /sign.?in|log.?in|continue|next/i
    const SEND = /sign.?(in|up)|log.?in|continue|next|submit|register|create|save|update|change/i
    const BUTTON =
      'button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]'

    /** Fields that were password ones once: a "show password" button makes them text. */
    const secret = new WeakSet()
    /** What the user sent last, until it is told. */
    let sent = null

    /** `siteSearch` and `otp_code` as separate words. */
    const words = (text) =>
      text
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[^A-Za-z0-9]+/g, ' ')
        .toLowerCase()
    /** What the page says a field is for. */
    const purpose = (el) => {
      const said = (el.getAttribute('autocomplete') ?? '').trim().toLowerCase().split(/\s+/)
      return (said.at(-1) === 'webauthn' ? said.at(-2) : said.at(-1)) ?? ''
    }
    const isPassword = (el) => el.type === 'password' || secret.has(el)
    const isSearch = (el) =>
      el.type === 'search' || SEARCH.test(words(`${el.name} ${el.id} ${el.placeholder}`))
    /** Whether a field can be part of a sign-in: no codes, no cards. */
    const usable = (el) =>
      !el.disabled &&
      (isPassword(el) || TEXT.test(el.type)) &&
      !/^(one-time-code|cc-)/.test(purpose(el)) &&
      !CODE.test(words(`${el.name} ${el.id}`))
    const shown = (el) => {
      const { width, height } = el.getBoundingClientRect()
      return width > 0 && height > 0 && getComputedStyle(el).visibility !== 'hidden'
    }

    /** Every field under `root`, web components included, in order. */
    const inputs = (root, found = []) => {
      for (const el of root.querySelectorAll('*')) {
        if (el.localName === 'input') {
          if (el.type === 'password') {
            secret.add(el)
          }
          found.push(el)
        }
        if (el.shadowRoot) {
          inputs(el.shadowRoot, found)
        }
      }
      return found
    }
    /** The outermost form around `el`, across web components; the document without one. */
    const rootOf = (el) => {
      let form = null
      for (let node = el; node; node = node.parentNode ?? node.host) {
        if (node.localName === 'form') {
          form = node
        }
      }
      return form ?? el.form ?? document
    }
    const textOf = (el) =>
      `${el.textContent ?? ''} ${el.value ?? ''} ${el.getAttribute('aria-label') ?? ''}`
    /** The text of a form, or of the page's buttons when there is no form. */
    const about = (root) => {
      const own = root === document ? '' : root.textContent.slice(0, 2000)
      const buttons = [...root.querySelectorAll(BUTTON)].slice(0, 30)
      return `${own} ${buttons.map((b) => textOf(b).slice(0, 100)).join(' ')}`
    }

    /** Which password field is which: told by the page, else by how many there are. */
    const passwordsOf = (all) => {
      const current = all.find((el) => purpose(el) === 'current-password')
      const fresh = all.filter((el) => purpose(el) === 'new-password')
      if (current || fresh.length > 0) {
        return { password: current, fresh: fresh[0], again: fresh[1] }
      }
      const visible = all.filter(shown)
      const [a, b, c] = visible.length > 0 ? visible : all
      if (!b) {
        return { password: a }
      }
      if (!c) {
        // Both the same: a new password and its repeat.
        return a.value && a.value === b.value ? { fresh: a, again: b } : { password: a, fresh: b }
      }
      if (b.value === c.value && (a.value !== b.value || !a.value)) {
        return { password: a, fresh: b, again: c }
      }
      return a.value === b.value && a.value !== c.value ? { fresh: a, again: b } : { password: a }
    }

    /** The sign-in form made of `fields`; null when it is something else. */
    const parse = (root, fields) => {
      const good = fields.filter(usable)
      const passwords = good.filter(isPassword)
      const texts = good.filter((el) => !isPassword(el) && !isSearch(el))
      const named = texts.find((el) => purpose(el) === 'username')
      if (passwords.length === 0) {
        const visible = texts.filter(shown)
        const only = visible.length === 1 ? visible[0] : null
        const text = about(root)
        if (NEWS.test(text) || fields.some((el) => NEWS.test(`${el.name} ${el.id}`))) {
          return null
        }
        const name = named ?? (only && (purpose(only) === 'email' || GO.test(text)) ? only : null)
        return name && { root, kind: 'name', username: name }
      }
      const roles = passwordsOf(passwords)
      const first = good.find((el) => Object.values(roles).includes(el))
      const before = texts.filter((el) => good.indexOf(el) < good.indexOf(first))
      const visible = before.filter(shown)
      const pool = visible.length > 0 ? visible : before
      const sounds = (el) =>
        [el.name, el.id, el.placeholder, el.getAttribute('aria-label') ?? ''].some((s) =>
          NAME.test(s)
        ) || [...(el.labels ?? [])].some((l) => NAME.test(l.textContent))
      return {
        root,
        kind: roles.fresh ? (roles.password ? 'change' : 'signup') : 'login',
        username: named ?? pool.findLast(sounds) ?? pool.at(-1),
        ...roles
      }
    }
    /** Every sign-in form of the page. */
    const read = () => {
      const groups = new Map()
      for (const el of inputs(document)) {
        const root = rootOf(el)
        groups.set(root, [...(groups.get(root) ?? []), el])
      }
      return [...groups].map(([root, fields]) => parse(root, fields)).filter(Boolean)
    }
    const nameOf = (el) => el?.name || el?.id || ''
    /** What tells a form from another, also on the next page. */
    const keyOf = (f) => `${nameOf(f.username)}|${nameOf(f.password ?? f.fresh)}`

    /** Notes what is typed in the form at `root`, which is being sent. */
    const send = (root) => {
      const f = read().find((form) => form.root === root)
      const name = f?.username?.value ?? ''
      const secretValue = (f?.fresh ?? f?.password)?.value ?? ''
      // A page may have emptied its fields already: what was noted a moment ago stands.
      if (f && (f.kind === 'name' ? name : secretValue)) {
        const fields = [f.username, f.password, f.fresh, f.again].filter(Boolean)
        const told = { form: keyOf(f), kind: f.kind, username: name, password: secretValue }
        sent = { told, fields, at: Date.now() }
      }
    }
    /** What hears the user send a form; what a script does by itself does not count. */
    const heard = {
      submit: (_, [form]) => send(rootOf(form)),
      keydown: (e, [el]) => {
        if (e.key === 'Enter' && !e.isComposing && el.localName === 'input') {
          send(rootOf(el))
        }
      },
      click: (_, path) => {
        const button = path.find((el) => el instanceof Element && el.matches(BUTTON))
        const root = button && rootOf(button)
        // Not "Cancel" or "Show password", which a form holds too.
        if (
          button &&
          (root === document || button.type === 'submit' || SEND.test(textOf(button)))
        ) {
          send(root)
        }
      }
    }
    const hear = (e) => e.isTrusted && heard[e.type](e, e.composedPath())

    const look = () => {
      // Each time: a page that writes itself anew loses them, and the same one is never added twice.
      for (const type of Object.keys(heard)) {
        addEventListener(type, hear, true)
      }
      const forms = read()
        .filter((f) => [f.password, f.fresh].some((el) => el && shown(el)))
        .map(keyOf)
      if (!sent) {
        return { forms, sent: null }
      }
      const { told, fields, at } = sent
      const gone = fields.every((el) => !el.isConnected || !shown(el))
      const refused = !gone && Date.now() - at > REFUSED_MS
      if (gone || refused || told.kind === 'name') {
        sent = null
      }
      return { forms, sent: refused ? null : { ...told, gone } }
    }

    /** Whether the user can see `el` and type into it, so nothing is filled behind their back. */
    const open = (el) => {
      if (!el?.isConnected || el.disabled || el.readOnly) {
        return false
      }
      el.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      const box = el.getBoundingClientRect()
      if (box.width < 10 || box.height < 10 || getComputedStyle(el).visibility === 'hidden') {
        return false
      }
      let opacity = 1
      for (let node = el; node; node = node.parentNode ?? node.host) {
        if (node instanceof Element) {
          opacity *= Number.parseFloat(getComputedStyle(node).opacity)
        }
      }
      const top = el.getRootNode().elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return (
        opacity >= 0.1 &&
        !!top &&
        (top === el || [...(el.labels ?? [])].some((label) => label.contains(top)))
      )
    }
    const write = (el, text) => {
      el.focus()
      // The browser's own setter: frameworks replace the element's and would not see a change.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, text)
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
    /** Types the login into the page's sign-in form; says how far it got. */
    const fillIn = (name, text) => {
      const forms = read()
      const form = forms.find((f) => open(f.password)) ?? forms.find((f) => open(f.username))
      if (!form) {
        return 'none'
      }
      const field = form.username
      if (field && name && !same(field.value, name)) {
        if (open(field)) {
          write(field, name)
        } else if (field.value.trim()) {
          // This password beside another account's name would mix the two up.
          return 'none'
        }
      }
      // Asked again: the page ran its own code when the name went in.
      if (!open(form.password)) {
        return field && name ? 'username' : 'none'
      }
      write(form.password, text)
      return 'all'
    }
    return { look, fillIn }
  }

  const steps = (window[KEY] ??= start())
  return step === 'fill' ? steps.fillIn(username, password) : steps.look()
}
