/** The formatted editor's toolbar: text marks, a link field, lists and tables. */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useEditorState, type Editor } from '@tiptap/react'
import {
  BetweenHorizontalStartIcon,
  BetweenVerticalStartIcon,
  BoldIcon,
  CodeIcon,
  FoldHorizontalIcon,
  FoldVerticalIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListTodoIcon,
  TableIcon,
  Trash2Icon,
  type LucideIcon
} from 'lucide-react'
import { cn } from '../../../lib/cn'

/** The toolbar for one editor. */
export function RichToolbar({ editor }: { editor: Editor }) {
  const { t } = useTranslation()
  // The link field's text while it shows.
  const [link, setLink] = useState<string | null>(null)
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      code: e.isActive('code'),
      link: e.isActive('link'),
      bullets: e.isActive('bulletList'),
      todo: e.isActive('taskList'),
      table: e.isActive('table')
    })
  })
  const chain = () => editor.chain().focus()
  const button = (key: string, Icon: LucideIcon, run: () => void, pressed?: boolean): ReactNode => (
    <button
      key={key}
      type="button"
      aria-label={t(`rich.${key}`)}
      title={t(`rich.${key}`)}
      aria-pressed={pressed}
      // The text keeps the caret and what is selected.
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
      className={cn(
        'grid size-6 flex-none place-items-center rounded-[5px] text-muted-foreground hover:bg-default hover:text-foreground',
        pressed && 'bg-default text-foreground'
      )}
    >
      <Icon aria-hidden className="size-3.5" />
    </button>
  )
  /** Gives the selection the typed address, or takes its link away when there is none. */
  const keepLink = () => {
    const href = link?.trim()
    const c = chain().extendMarkRange('link')
    if (!href) {
      c.unsetLink().run()
    } else if (editor.state.selection.empty && !on.link) {
      c.insertContent({
        type: 'text',
        text: href,
        marks: [{ type: 'link', attrs: { href } }]
      }).run()
    } else {
      c.setLink({ href }).run()
    }
    setLink(null)
  }
  const line = <span aria-hidden className="mx-1 h-4 w-px bg-border" />
  return (
    <div
      role="toolbar"
      aria-label={t('rich.toolbar')}
      className="flex flex-wrap items-center gap-0.5 border-b border-border px-2 py-1"
    >
      {button('bold', BoldIcon, () => chain().toggleBold().run(), on.bold)}
      {button('italic', ItalicIcon, () => chain().toggleItalic().run(), on.italic)}
      {button('code', CodeIcon, () => chain().toggleCode().run(), on.code)}
      {button(
        'link',
        LinkIcon,
        () => setLink(link === null ? String(editor.getAttributes('link').href ?? '') : null),
        on.link
      )}
      {link !== null && (
        <input
          autoFocus
          value={link}
          aria-label={t('rich.address')}
          placeholder={t('rich.address')}
          spellCheck={false}
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              keepLink()
            } else if (e.key === 'Escape') {
              setLink(null)
              editor.commands.focus()
            }
          }}
          className="h-6 w-[220px] rounded-[5px] border border-input bg-background px-1.5 text-[13px] outline-none focus:border-focus"
        />
      )}
      {line}
      {button('bullets', ListIcon, () => chain().toggleBulletList().run(), on.bullets)}
      {button('todo', ListTodoIcon, () => chain().toggleTaskList().run(), on.todo)}
      {!on.table &&
        button('table', TableIcon, () => chain().insertTable({ rows: 3, cols: 3 }).run())}
      {on.table && (
        <>
          {line}
          {button('rowAdd', BetweenHorizontalStartIcon, () => chain().addRowAfter().run())}
          {button('columnAdd', BetweenVerticalStartIcon, () => chain().addColumnAfter().run())}
          {button('rowDelete', FoldVerticalIcon, () => chain().deleteRow().run())}
          {button('columnDelete', FoldHorizontalIcon, () => chain().deleteColumn().run())}
          {button('tableDelete', Trash2Icon, () => chain().deleteTable().run())}
        </>
      )}
      <span className="ml-auto text-[12px] text-faint">{t('rich.hint')}</span>
    </div>
  )
}
