/** Jupyter notebooks in the file tab: reading, editing, and running them with a mocked kernel. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { openLogin } from './fixtures/panel'

const n = en.notebook
const code = (
  id: string,
  source: string[],
  count: number | null = null,
  outputs: unknown[] = []
) => ({
  cell_type: 'code',
  execution_count: count,
  id,
  metadata: {},
  outputs,
  source
})
const NOTEBOOK = `${JSON.stringify(
  {
    cells: [
      {
        cell_type: 'markdown',
        id: 'intro',
        metadata: {},
        source: ['## Logins by plan\n', '\n', 'Which plan signs in **most**?']
      },
      code('load', ['import pandas as pd\n', 'print("3 rows")'], 2, [
        { name: 'stdout', output_type: 'stream', text: ['old rows\n'] }
      ]),
      code('sum', ['users.groupby("plan")["logins"].sum()'])
    ],
    metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' } },
    nbformat: 4,
    nbformat_minor: 5
  },
  null,
  1
)}\n`

/** Opens the notebook. */
async function open(page: Page, text = NOTEBOOK) {
  await openLogin(page, { 'users.ipynb': text })
  await page
    .getByTestId('file-tree')
    .getByRole('button', { name: 'users.ipynb', exact: true })
    .click()
}
const saved = (page: Page) => page.evaluate(() => window.__files['users.ipynb'])
const cell = (page: Page, i: number) => page.getByRole('group', { name: `Cell ${i}`, exact: true })
/** Clicks what a cell's menu offers. */
async function choose(page: Page, i: number, item: string) {
  await cell(page, i).hover()
  await page.getByRole('button', { name: `Options of cell ${i}`, exact: true }).click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}

test('a notebook is read and edited, and only the edited cell changes', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await open(page)
  await expect(cell(page, 1).getByRole('heading', { name: 'Logins by plan' })).toBeVisible()
  await expect(cell(page, 2)).toContainText('old rows')
  await expect(cell(page, 2)).toContainText('[2]')

  // Click the code and type; Escape leaves the cell.
  await cell(page, 3).getByText('groupby').click()
  await expect(cell(page, 3).locator('.monaco-editor')).toBeVisible()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('.head()')
  await page.keyboard.press('Escape')
  await expect(cell(page, 3)).toBeFocused()
  await expect(cell(page, 3).locator('.monaco-editor')).toHaveCount(0)
  await expect.poll(() => saved(page)).toBe(NOTEBOOK.replace('.sum()', '.sum().head()'))

  // From cell to cell with the arrows, and into the Markdown with Enter.
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' Pro.')
  await page.keyboard.press('Control+Enter')
  await expect(cell(page, 1)).toContainText('most? Pro.')
  await expect(cell(page, 1).locator('.monaco-editor')).toHaveCount(0)

  // Moving, and deleting with a way back.
  await choose(page, 2, n.menu.down)
  await expect(cell(page, 3)).toContainText('old rows')
  await choose(page, 3, n.menu.delete)
  await expect(cell(page, 3)).toHaveCount(0)
  await page.getByRole('button', { name: en.rewind.undo }).click()
  await expect(cell(page, 3)).toContainText('old rows')

  await page.getByRole('radio', { name: en.csv.text }).click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('"cell_type"')
  expect(errors).toEqual([])
})

test('running asks for trust, then to install, and saves what the cells put out', async ({
  page
}) => {
  await open(page)
  const asked = (cmd: string) =>
    page.evaluate((c) => window.__ipc.filter((i) => i.cmd === c).length, cmd)
  await expect(page.getByRole('button', { name: n.python, exact: true })).toHaveText('.venv · 3.12')

  // Refused: nothing runs.
  await page.getByRole('button', { name: n.runAll }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(n.trustTitle)
  await dialog.getByRole('button', { name: en.common.cancel }).click()
  expect(await asked('notebook_start')).toBe(0)

  await page.getByRole('button', { name: n.runAll }).click()
  await dialog.getByRole('button', { name: n.trustRun }).click()
  await expect(dialog).toContainText('/tmp/demo-app/.venv/bin/python -m pip install ipykernel')
  expect(await asked('notebook_install')).toBe(0)
  await dialog.getByRole('button', { name: n.install, exact: true }).click()
  await expect(dialog).toHaveCount(0)

  const table = cell(page, 3).getByRole('table')
  await expect(table.getByRole('cell', { name: '61' })).toBeVisible()
  // Its HTML is cleaned: no scripts, handlers or styles.
  await table.click()
  expect(await page.evaluate(() => '__hacked' in window)).toBe(false)
  await expect(table.getByRole('cell', { name: '61' })).not.toHaveCSS('color', 'rgb(255, 0, 0)')
  await expect
    .poll(async () => JSON.parse(await saved(page)).cells[1].outputs)
    .toEqual([{ output_type: 'stream', name: 'stdout', text: ['3 rows\n'] }])

  // Shift+Enter on the last cell runs it and adds another, which can be stopped.
  await cell(page, 3).getByText('groupby').click()
  await page.keyboard.press('Shift+Enter')
  await expect(cell(page, 4).locator('.monaco-editor')).toBeVisible()
  await page.keyboard.type('while True: pass')
  await page.keyboard.press('Control+Enter')
  await expect(cell(page, 4)).toContainText('[*]')
  await expect(cell(page, 4)).toContainText('working')
  await page.getByRole('button', { name: n.interrupt }).click()
  await expect(cell(page, 4)).toContainText('KeyboardInterrupt')
  await expect(page.getByRole('button', { name: n.interrupt })).toBeDisabled()

  // Another Python closes this kernel.
  await page.getByRole('button', { name: n.python, exact: true }).click()
  await page.getByRole('menuitem', { name: /usr\/bin\/python3/ }).click()
  expect(await asked('notebook_stop')).toBe(1)
  await page.getByRole('button', { name: n.clearOutputs }).click()
  await expect(table).toHaveCount(0)
  await expect
    .poll(async () => JSON.parse(await saved(page)).cells[1])
    .toMatchObject({ outputs: [], execution_count: null })
})

test('a notebook in another language is only edited, and a broken one says so', async ({
  page
}) => {
  await open(page, NOTEBOOK.replaceAll('python', 'julia').replace('Python 3', 'Julia'))
  await expect(page.getByText(n.onlyPython)).toBeVisible()
  await expect(page.getByRole('button', { name: n.runAll })).toHaveCount(0)
  await expect(cell(page, 2).getByRole('button', { name: n.runCell })).toHaveCount(0)

  await open(page, '{"cells": 3')
  await expect(page.getByText(n.broken)).toBeVisible()
  await page.getByRole('radio', { name: en.csv.text }).click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('"cells": 3')
})
