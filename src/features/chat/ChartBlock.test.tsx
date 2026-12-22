/** A chart in a reply: drawn once the reply is whole, code when it is not a chart. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { TooltipProvider } from '../../components/ui/tooltip'
import '../../i18n'
import { Markdown } from './Markdown'

const block = (json: string) => ['Here:', '```chart', json, '```'].join('\n')
const good = block(
  '{"type":"line","title":"Load","unit":"ms","x":["a","b"],"series":[{"name":"p50","data":[1,2]},{"name":"p99","data":[5,null]}]}'
)
const show = (text: string, live?: boolean) =>
  render(
    <TooltipProvider>
      <Markdown text={text} live={live} />
    </TooltipProvider>
  )

test('the chart is drawn with its title, and Expand shows its numbers', async () => {
  show(good)
  expect(screen.getByRole('img', { name: 'Load' })).toBeInTheDocument()
  expect(screen.getByText('p99')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Expand chart' }))
  expect(screen.getByRole('row', { name: /^b ?2 ms ?–$/ })).toBeInTheDocument()
})

test('a reply still being written, or a wrong block, shows the code', () => {
  show(good, true)
  show(block('{"type":"bar"}'))
  expect(screen.queryByRole('img')).toBeNull()
})
