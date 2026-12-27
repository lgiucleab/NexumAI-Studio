/** The suggestions above the composer; a click sends one. */
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import type { Suggestion } from './suggestions'

/** One chip for each, in one row that scrolls when it is too long. */
export function SuggestionChips({
  items,
  onSend
}: {
  items: Suggestion[]
  onSend: (text: string) => void
}) {
  const { t } = useTranslation()
  return (
    <section
      aria-label={t('chat.suggest.label')}
      className="mx-auto mb-2 flex w-[calc(100%-36px)] max-w-(--chat-content-max-width) flex-none gap-1.5 overflow-x-auto p-0.5"
    >
      {items.map((key) => (
        <Button
          key={key}
          variant="outline"
          size="sm"
          className="flex-none"
          onClick={() => onSend(t(`chat.suggest.${key}`))}
        >
          {t(`chat.suggest.${key}`)}
        </Button>
      ))}
    </section>
  )
}
