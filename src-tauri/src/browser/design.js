// Design Mode inside a page: outlines the element under the pointer, picks the one that is
// clicked (the page never gets that click) and describes it: selector, text, HTML, styles and,
// on a dev server, its source line. Runs only while Design Mode is on; `stop` removes it all.
// What it returns comes from the page and is checked again by the backend.
// shortcut: a frame is picked as a whole, not what is inside it; add that if users miss it.
//
// Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
// oxlint-disable-next-line no-unused-vars -- the backend wraps it and calls it with its arguments
function design(command, seen, pins) {
  const KEY = Symbol.for('nexum.design')
  /** Installs Design Mode in the page. */
  const start = () => {
    const SECRET =
      /access_?token|auth_?token|api_?key|client_?secret|oauth_state|x-amz-|session_?id|csrf|secret|passw(or)?d|^nonce$/i
    const STYLES =
      'display position width height margin padding color background-color border border-radius font-family font-size font-weight line-height text-align z-index'
    const MOST_PICKED = 10
    /** Values that say nothing. */
    const DULL = /^(auto|normal|static|inline|rgba\(0, 0, 0, 0\)|0px none .*|0px)$/

    const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text)
    /** The element's text as one line, without reading a huge one whole. */
    const textOf = (el, max) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let text = ''
      for (let n = 0; n < 80 && text.length < max && walker.nextNode(); n++) {
        if (!/^(script|style|noscript)$/.test(walker.currentNode.parentNode?.localName ?? '')) {
          text += ` ${walker.currentNode.data.slice(0, max)}`
        }
      }
      return cut(text.replace(/\s+/g, ' ').trim(), max)
    }
    /** An address without what may hold a token. */
    const plainUrl = (value) => {
      if (/^data:/i.test(value)) {
        return 'data:…'
      }
      return value.replace(/[?#].*$/, '')
    }
    /** The element's HTML: a bounded copy without scripts, typed values and secrets. */
    const htmlOf = (el) => {
      const inert = document.implementation.createHTMLDocument('')
      let left = 80
      const copy = (node, depth) => {
        if (node.nodeType === Node.TEXT_NODE) {
          return inert.createTextNode(cut(node.data, 200))
        }
        const skipped = /^(script|style|noscript|template)$/.test(node.localName ?? '')
        if (node.nodeType !== Node.ELEMENT_NODE || skipped || left-- <= 0) {
          return null
        }
        const made = inert.createElementNS(node.namespaceURI, node.localName)
        for (const { name, value } of [...node.attributes].slice(0, 30)) {
          if (name === 'value' || /^on/i.test(name)) {
            continue
          }
          const secret = SECRET.test(name) || (name !== 'class' && SECRET.test(plainUrl(value)))
          const shown = /^(href|src|action|poster|srcset|xlink:href)$/.test(name)
            ? plainUrl(value)
            : value
          try {
            made.setAttribute(name, secret ? '[redacted]' : cut(shown, 300))
          } catch {
            // A name only a framework's compiler accepts.
          }
        }
        // A drawing's paths tell an agent nothing.
        if (depth < 6 && node.localName !== 'svg') {
          for (let child = node.firstChild; child && left > 0; child = child.nextSibling) {
            const part = copy(child, depth + 1)
            if (part) {
              made.append(part)
            }
          }
        }
        return made
      }
      return cut(copy(el, 0)?.outerHTML ?? '', 4096)
    }

    /** Classes a person wrote, not ones a build made up. */
    const classesOf = (el, most) =>
      [...el.classList]
        .filter(
          (c) =>
            c.length <= 60 &&
            !SECRET.test(c) &&
            !/^css-[a-z0-9]+$/i.test(c) &&
            !(/^[\w-]{12,}$/.test(c) && /\d/.test(c) && /[A-Z]/.test(c))
        )
        .slice(0, most)
    /** `tag#id`, `tag.class.class` or `tag`. */
    const partOf = (el) => {
      const tag = CSS.escape(el.localName)
      if (el.id && !SECRET.test(el.id)) {
        return `${tag}#${CSS.escape(el.id)}`
      }
      return (
        tag +
        classesOf(el, 2)
          .map((c) => `.${CSS.escape(c)}`)
          .join('')
      )
    }
    /** The shortest selector, from the element up, that finds only it. */
    const selectorIn = (el, root) => {
      const parts = []
      for (let at = el; at && at !== document.body && parts.length < 10; at = at.parentElement) {
        const only = (s) => root.querySelectorAll(s).length === 1
        let part = partOf(at)
        if (!only([part, ...parts].join(' > '))) {
          const alike = [...(at.parentElement ?? root).children].filter(
            (c) => c.localName === at.localName
          )
          if (alike.length > 1) {
            part += `:nth-of-type(${alike.indexOf(at) + 1})`
          }
        }
        parts.unshift(part)
        if (only(parts.join(' > '))) {
          break
        }
      }
      return parts.join(' > ') || el.localName
    }
    /** The same through web components, whose insides start after ">>>". */
    const selectorOf = (el) => {
      const root = el.getRootNode()
      const own = selectorIn(el, root)
      return root instanceof ShadowRoot ? `${selectorOf(root.host)} >>> ${own}` : own
    }
    /** The element a selector of ours stands for, or null. */
    const find = (selector) => {
      try {
        return selector
          .split(' >>> ')
          .reduce((root, part) => (root.shadowRoot ?? root).querySelector(part), document)
      } catch {
        return null
      }
    }

    /** What a screen reader would call it. */
    const nameOf = (el) => {
      const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).slice(0, 5)
      const labels = by.flatMap((id) => (id && document.getElementById(id)) || [])
      return cut(
        el.getAttribute('aria-label') ||
          labels.map((l) => textOf(l, 100)).join(' ') ||
          (/^(button|a|label|h[1-6])$/.test(el.localName) && textOf(el, 100)) ||
          el.getAttribute('alt') ||
          el.getAttribute('title') ||
          '',
        200
      )
    }
    /** The elements beside it, for an agent to find its place. */
    const nearbyOf = (el) =>
      [el.previousElementSibling, el.nextElementSibling]
        .filter((e) => e && !/^(script|style|link|meta)$/.test(e.localName))
        .map((e) => `${partOf(e)} "${textOf(e, 50)}"`)

    /** The React fiber an element was made from. */
    const fiberOf = (el) => {
      const key = Object.keys(el).find((k) => /^__react(Fiber|InternalInstance)\$/.test(k))
      return key ? el[key] : null
    }
    /** The React components around it, outermost first. */
    const componentsOf = (el) => {
      const names = []
      let fiber = fiberOf(el)
      for (let n = 0; fiber && n < 35 && names.length < 6; n++, fiber = fiber.return) {
        const type = fiber.type?.render ?? fiber.type?.type ?? fiber.type
        const name = typeof type === 'string' ? '' : type?.displayName || type?.name || ''
        const plumbing =
          /(Boundary|Router|Provider|Consumer|Context|Wrapper)$|^(Fragment|Root|Outlet|Suspense|Inner|Outer)/
        if (
          typeof name === 'string' &&
          name.length > 2 &&
          !plumbing.test(name) &&
          !names.includes(name)
        ) {
          names.unshift(name)
        }
      }
      return names.map((n) => `<${n}>`).join(' ')
    }
    /** A path as the project has it, not as a bundler or a server names it. */
    const plainPath = (path) =>
      path
        .replace(/[?#].*$/, '')
        .replace(
          /^(webpack-internal|webpack|turbopack|https?):\/\/[^/]*\/(\[project\]\/|\(.*?\)\/)?(\.\/)?/,
          ''
        )
        .replace(/^file:\/\//, '')
    /** The line of the source that `line`:`column` of a file with this source map comes from. */
    const mapped = (map, line, column) => {
      const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
      let original = 0
      let found = null
      map.mappings.split(';', line).forEach((row, at) => {
        let made = 0
        for (const segment of row.split(',')) {
          const numbers = []
          let [value, shift] = [0, 0]
          for (const c of segment) {
            const digit = DIGITS.indexOf(c)
            value |= (digit & 31) << shift
            shift += 5
            if (!(digit & 32)) {
              numbers.push(value & 1 ? -(value >> 1) : value >> 1)
              value = shift = 0
            }
          }
          made += numbers[0] ?? 0
          original += numbers[2] ?? 0
          if (at === line - 1 && numbers.length > 3 && made < column) {
            found = original + 1
          }
        }
      })
      return found
    }
    /** Where React 19 says the element was written: the file is served by the dev server, with its map. */
    const servedSource = async (stack) => {
      const places = [...String(stack).matchAll(/(https?:\/\/[^\s()]+?):(\d+):(\d+)/g)]
      const place = places.find(
        ([, url]) =>
          url.startsWith(`${location.origin}/`) &&
          !/node_modules|\/\.vite\/|\/@|chunk|\/_next\//.test(url)
      )
      if (!place) {
        return ''
      }
      const file = plainPath(place[1])
      try {
        const response = await fetch(place[1], { signal: AbortSignal.timeout(1500) })
        const code = await response.text()
        const base = code.lastIndexOf('sourceMappingURL=data:application/json')
        const map = JSON.parse(atob(code.slice(code.indexOf('base64,', base) + 7).trim()))
        const line = base > 0 && mapped(map, Number(place[2]), Number(place[3]))
        return line ? `${file}:${line}` : file
      } catch {
        // No map: the line in the served file would be the wrong one, so only the file.
        return file
      }
    }
    /** The element's file and line, as its framework's development build tells it. */
    const sourceOf = async (el) => {
      try {
        for (let at = el, n = 0; at && n < 5; at = at.parentElement, n++) {
          const fiber = fiberOf(at)
          const old = fiber?._debugSource
          const svelte = at.__svelte_meta?.loc
          const vue = at.__vueParentComponent?.type?.__file
          if (old?.fileName) {
            return `${plainPath(old.fileName)}:${old.lineNumber}`
          }
          if (svelte?.file) {
            return `${plainPath(svelte.file)}:${svelte.line}`
          }
          const served = fiber?._debugStack && (await servedSource(fiber._debugStack.stack))
          if (served || vue) {
            return served || plainPath(vue)
          }
        }
      } catch {
        // The framework keeps it elsewhere.
      }
      return ''
    }

    /** Everything about the element but where it is. */
    const describe = (el) => {
      const computed = getComputedStyle(el)
      const about = {
        tag: el.localName,
        selector: selectorOf(el),
        name: nameOf(el),
        text: textOf(el, 200),
        html: htmlOf(el),
        components: componentsOf(el),
        source: '',
        styles: STYLES.split(' ')
          .map((name) => [name, cut(computed.getPropertyValue(name), 200)])
          .filter(([, value]) => value && !DULL.test(value)),
        nearby: nearbyOf(el)
      }
      void sourceOf(el).then((source) => {
        if (source) {
          about.source = source
          seq++
        }
      })
      return about
    }

    // The outlines live in a closed shadow root, so neither side's styles reach the other.
    const host = document.createElement('nexum-design')
    host.style.cssText =
      'all:initial;position:fixed;inset:0;width:100vw;height:100vh;border:0;margin:0;background:none;pointer-events:none;z-index:2147483647'
    const layer = host.attachShadow({ mode: 'closed' })
    document.documentElement.append(host)
    try {
      // Above the page's own dialogs too.
      host.popover = 'manual'
      host.showPopover()
    } catch {
      // An older web view: the highest z-index has to do.
    }

    let seq = 0
    let escaped = false
    let over = null
    let more = false
    let picked = []
    let trail = []
    let marks = []
    let frame = 0

    /** Draws the outlines where their elements are now. */
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const boxes = [
        ...marks.map((selector, n) => [find(selector), 'pin', String(n + 1)]),
        ...picked.map((p) => [p.el, 'picked', '']),
        ...(over ? [[over, 'over', partOf(over)]] : [])
      ].filter(([el]) => el?.isConnected)
      while (layer.childElementCount > boxes.length) {
        layer.lastElementChild.remove()
      }
      boxes.forEach(([el, kind, label], n) => {
        const box = layer.children[n] ?? layer.appendChild(document.createElement('div'))
        const r = el.getBoundingClientRect()
        const line = kind === 'pin' ? 'none' : `2px ${kind === 'over' ? 'dashed' : 'solid'} #3b82f6`
        box.style.cssText = `position:fixed;box-sizing:border-box;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border:${line};border-radius:3px;background:${kind === 'over' ? 'rgba(59,130,246,.12)' : 'none'}`
        const tag = box.firstChild ?? box.appendChild(document.createElement('span'))
        const top = kind === 'pin' ? '-9px' : r.top > 22 ? '-22px' : '100%'
        tag.style.cssText = `position:absolute;left:${kind === 'pin' ? '-9px' : '-2px'};top:${top};display:${label ? 'block' : 'none'};padding:0 6px;border-radius:9px;background:#3b82f6;color:#fff;font:600 11px/18px system-ui,sans-serif;white-space:nowrap`
        tag.textContent = cut(label, 60)
      })
    }
    draw()

    /** What an event is on, inside web components too; null for the page as a whole. */
    const target = (e) => {
      const el = e.composedPath()[0]
      return el instanceof Element && el !== document.body && el !== document.documentElement
        ? el
        : null
    }
    /** Chooses `els` instead of what was chosen. */
    const pick = (els) => {
      picked = els.map((el) => picked.find((p) => p.el === el) ?? { el, about: describe(el) })
      seq++
    }
    const listeners = new AbortController()
    const on = (names, listener) =>
      names.split(' ').forEach((name) =>
        window.addEventListener(name, listener, {
          capture: true,
          passive: false,
          signal: listeners.signal
        })
      )
    on('pointermove', (e) => {
      over = target(e)
    })
    on('pointerout', (e) => {
      over = e.relatedTarget ? over : null
    })
    on(
      'pointerdown pointerup mousedown mouseup click auxclick dblclick contextmenu touchstart touchend',
      (e) => {
        // A page can't pick by itself: only the user's own events count.
        if (!e.isTrusted) {
          return
        }
        e.preventDefault()
        e.stopImmediatePropagation()
        const el = e.type === 'click' ? target(e) : null
        if (el) {
          const others = more || e.shiftKey ? picked.map((p) => p.el).filter((p) => p !== el) : []
          more = false
          trail = []
          pick([...others, el].slice(-MOST_PICKED))
        }
      }
    )
    on('keydown', (e) => {
      if (e.isTrusted && e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        escaped = true
      }
    })

    /** Moves the last chosen element to its parent, or back down. */
    const move = (up) => {
      const at = picked.at(-1)?.el
      const isShown = (el) => el.getClientRects().length > 0
      const root = at?.getRootNode()
      const next = up
        ? (at?.parentElement ?? (root instanceof ShadowRoot ? root.host : null))
        : at && (trail.pop() ?? [...(at.shadowRoot ?? at).children].find(isShown))
      if (!next || next === document.body || next === document.documentElement) {
        return
      }
      if (up) {
        trail.push(at)
      }
      pick([...picked.slice(0, -1).map((p) => p.el), next])
    }

    return (step, known, selectors) => {
      if (Array.isArray(selectors)) {
        marks = selectors
      }
      switch (step) {
        case 'parent':
        case 'child':
          move(step === 'parent')
          break
        case 'more':
          more = true
          break
        case 'clear':
          trail = []
          more = false
          pick([])
          break
        case 'hide':
        case 'show':
          host.style.visibility = step === 'hide' ? 'hidden' : 'visible'
          break
        case 'stop':
          cancelAnimationFrame(frame)
          listeners.abort()
          host.remove()
          delete window[KEY]
          break
      }
      const told = escaped
      escaped = false
      return {
        seq,
        escaped: told,
        width: innerWidth,
        height: innerHeight,
        elements:
          known === seq
            ? null
            : picked.map(({ el, about }) => {
                const { x, y, width, height } = el.getBoundingClientRect()
                return { ...about, rect: { x, y, width, height } }
              })
      }
    }
  }
  if (!window[KEY]) {
    if (/^(stop|hide|show)$/.test(command)) {
      return null
    }
    // Not listed with the page's own names.
    Object.defineProperty(window, KEY, { value: start(), configurable: true })
  }
  return window[KEY](command, seen, pins)
}
