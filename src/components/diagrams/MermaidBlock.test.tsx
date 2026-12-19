/** Tests for Mermaid diagrams drawn by pele: the SVG, errors with their source, the expand window. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import MermaidBlock from './MermaidBlock'

const FLOW = 'flowchart LR\n  A[Request] --> B{Cache hit}\n  B --> C[Reply]'

test('a flowchart is drawn as an SVG with its labels', async () => {
  const { container } = render(<MermaidBlock content={FLOW} />)
  expect(await screen.findByText('Request')).toBeInTheDocument()
  expect(container.querySelector('.mermaid-block svg.pele')).not.toBeNull()
})

test('bad syntax shows the error and the source instead of a diagram', async () => {
  const { container } = render(<MermaidBlock content={'flowchart LR\n  A -->'} />)
  expect(await screen.findByText(en.diagrams.error, { exact: false })).toBeInTheDocument()
  expect(container.querySelector('pre code')).toHaveTextContent('flowchart LR')
  expect(container.querySelector('svg.pele')).toBeNull()
})

test('Expand opens the diagram in a window of its own, with zoom controls', async () => {
  render(<MermaidBlock content={FLOW} expandable />)
  await screen.findByText('Request')
  await userEvent.click(screen.getByRole('button', { name: en.diagrams.expand }))
  const dialog = await screen.findByRole('dialog', { name: en.diagrams.title })
  expect(dialog.querySelector('img[src^="data:image/svg+xml"]')).not.toBeNull()
  expect(screen.getByRole('button', { name: en.diagrams.zoomIn })).toBeInTheDocument()
  expect(screen.getByText('100%')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.diagrams.zoomIn }))
  expect(screen.queryByText('100%')).toBeNull()
})
