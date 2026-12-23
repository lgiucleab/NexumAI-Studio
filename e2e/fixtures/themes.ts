/** A mocked theme plugin (Phase 4 §6.7.4). */
import type { ThemePlugin } from '../../src/lib/api'

const solarized: ThemePlugin = {
  name: 'Solarized',
  author: 'ana',
  source: 'https://github.com/ana/solarized',
  themes: [
    {
      name: 'Solarized Dark',
      mode: 'dark',
      colors: {
        background: '#002b36',
        foreground: '#eee8d5',
        card: '#073642',
        // Not a hex color: the page draws it to know what it is.
        primary: 'oklch(0.62 0.14 245)',
        'muted-foreground': '#93a1a1'
      },
      code: [
        { scopes: ['comment'], color: '#93a1a1' },
        { scopes: ['keyword', 'storage'], color: '#859900' },
        { scopes: ['string'], color: '#2aa198' }
      ],
      terminal: { red: '#dc322f', green: '#859900', yellow: '#b58900', blue: '#268bd2' }
    }
  ]
}

/** What the backend answers. */
export const themeReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  theme_plugin_read: ({ source }) =>
    source === solarized.source
      ? solarized
      : Promise.reject({ code: 'themes.none', message: 'no theme there' })
}
