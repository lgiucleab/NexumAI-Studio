/// <reference types="node" />
/**
 * Step 2.1 contract: the UI is built on shadcn/ui new-york-v4 (Orca's ports on
 * the radix-ui package) and nothing imports HeroUI any more.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { Button } from './button'
import { Switch } from './switch'

/** Every source file under `dir`. */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

/** HeroUI's package scope, split so this file does not list itself. */
const HEROUI = ['@', 'heroui'].join('')

test('no source file, stylesheet or dependency uses HeroUI', () => {
  const users = files('src').filter((f) => readFileSync(f, 'utf8').includes(HEROUI))
  expect(users).toEqual([])
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
    dependencies: Record<string, string>
  }
  expect(Object.keys(pkg.dependencies).filter((d) => d.startsWith(HEROUI))).toEqual([])
})

test('components.json pins shadcn new-york-v4 on a neutral base', () => {
  const config = JSON.parse(readFileSync('components.json', 'utf8')) as {
    style: string
    tailwind: { baseColor: string; cssVariables: boolean }
    aliases: { ui: string }
  }
  expect(config.style).toBe('new-york-v4')
  expect(config.tailwind.baseColor).toBe('neutral')
  expect(config.tailwind.cssVariables).toBe(true)
  expect(config.aliases.ui).toBe('@/components/ui')
})

// Owner decision (2.1 mockup): Orca's monochrome switch, white when on.
test('the switch is a Radix switch that turns the foreground colour when on', () => {
  render(<Switch checked aria-label="Wrap lines" />)
  const sw = screen.getByRole('switch', { name: 'Wrap lines' })
  expect(sw).toHaveAttribute('data-state', 'checked')
  expect(sw.className).toContain('data-[state=checked]:bg-foreground')
})

// Every control shows Orca's 3 px ring on keyboard focus (a11y audit, don't regress).
test('buttons carry the keyboard focus ring', () => {
  render(<Button>Save</Button>)
  expect(screen.getByRole('button', { name: 'Save' }).className).toContain(
    'focus-visible:ring-[3px]'
  )
})
