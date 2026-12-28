/**
 * What an agent asks (Phase 4 §6.2.8): the question with its numbered answers, one question at a
 * time. A click or the number key picks one; a single question is answered at once. Every question
 * also takes an answer in the user's own words. Answered, it shrinks to one line per question.
 * Behaviour ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Check, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { cn } from '../../lib/cn'
import type { Question } from './questions'
import type { Item } from './transcript'

/** Props: the request, its questions, and what answering (or skipping, with null) calls. */
type Props = {
  item: Extract<Item, { kind: 'permission' }>
  questions: Question[]
  onAnswer: (answers: string[][] | null) => void
}

/** The chat a card belongs to: the main one, the side chat or the phone's page. */
const chatOf = (el: Element | null) =>
  el?.closest('[data-side-chat], [data-chat-root]') ?? document.body

/** Whether `el` takes typing, other than this chat's composer while it is empty. */
function typing(el: Element | null, card: Element): boolean {
  const field = el?.closest<HTMLTextAreaElement>(
    'input, textarea, select, [contenteditable="true"]'
  )
  return (
    !!field && !(field.matches('[data-composer]') && !field.value && chatOf(field) === chatOf(card))
  )
}

/** The open card, or what was answered. */
export function QuestionCard({ item, questions, onAnswer }: Props) {
  const { t } = useTranslation()
  if (item.state === 'expired') {
    return <div className="text-[13px] text-faint">{t('chat.question.expired')}</div>
  }
  if (item.state === 'open') {
    return <OpenCard questions={questions} onAnswer={onAnswer} />
  }
  return (
    <div className="flex flex-col gap-1 text-[13px] text-muted-foreground">
      {questions.map((q, i) => {
        const answer = item.answers[i]?.join(', ')
        return (
          <div key={i} className="flex items-baseline gap-2">
            {answer ? (
              <Check aria-hidden className="size-3 flex-none self-center text-green" />
            ) : (
              <X aria-hidden className="size-3 flex-none self-center" />
            )}
            <span className="min-w-0">
              {q.question}{' '}
              <span className="text-foreground">{answer || t('chat.question.skipped')}</span>
            </span>
          </div>
        )
      })}
    </div>
  )
}

/** The question being asked, with its answers. */
function OpenCard({ questions, onAnswer }: Pick<Props, 'questions' | 'onAnswer'>) {
  const { t } = useTranslation()
  const card = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(0)
  // Per question: the labels picked, and the user's own words.
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []))
  const [own, setOwn] = useState<string[]>(() => questions.map(() => ''))
  const sent = useRef(false)
  const q = questions[at]
  const lastOne = at === questions.length - 1

  /** The answers: the user's own words join several picks, and replace a single one. */
  const answersOf = (picks: string[][]) =>
    questions.map((x, i) => {
      const words = own[i].trim()
      return x.multi || !words ? [...picks[i], ...(words ? [words] : [])] : [words]
    })
  const ready = answersOf(picked).some((a) => a.length > 0)

  /** Sends the answers, or null to skip; once only. */
  function send(answers: string[][] | null) {
    if (!sent.current) {
      sent.current = true
      onAnswer(answers)
      // Refused (the chat is gone, or the phone answered): the card can be used again.
      setTimeout(() => (sent.current = false), 1000)
    }
  }

  /** Picks an answer: a single question is answered, one of several moves on. */
  function pick(label: string) {
    const had = picked[at].includes(label)
    const next = q.multi
      ? had
        ? picked[at].filter((l) => l !== label)
        : [...picked[at], label]
      : [label]
    const all = picked.map((p, i) => (i === at ? next : p))
    setPicked(all)
    if (q.multi) {
      return
    }
    setOwn((o) => o.map((w, i) => (i === at ? '' : w)))
    if (questions.length === 1) {
      send([[label]])
    } else if (!lastOne) {
      setAt(at + 1)
    }
  }

  /** The next question, or all the answers. */
  const go = () => (lastOne ? ready && send(answersOf(picked)) : setAt(at + 1))

  // The card takes the keyboard when it appears, unless the user is typing somewhere.
  useEffect(() => {
    const el = card.current
    const now = document.activeElement
    if (el && (now === document.body || (now?.matches('[data-composer]') && !typing(now, el)))) {
      el.focus({ preventScroll: true })
    }
  }, [])

  // Number keys work from anywhere in this chat where they would not type something.
  const pickRef = useRef(pick)
  pickRef.current = pick
  const options = q.options
  useEffect(() => {
    /** Answers with the option of that number. */
    const onKey = (e: KeyboardEvent) => {
      const el = card.current
      const target = e.target instanceof Element ? e.target : null
      const option = /^[1-9]$/.test(e.key) ? options[Number(e.key) - 1] : undefined
      if (
        !el ||
        !option ||
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        typing(target, el) ||
        // Focus elsewhere in the app, or nowhere: the digit is not for this card.
        !target ||
        target === document.body ||
        !chatOf(el).contains(target) ||
        document.querySelector('[role="menu"],[role="dialog"]')
      ) {
        return
      }
      e.preventDefault()
      pickRef.current(option.label)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [options])

  return (
    <div
      ref={card}
      tabIndex={-1}
      role="group"
      aria-label={q.question}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) {
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          send(null)
        } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          go()
        }
      }}
      className="max-w-[520px] rounded-[14px] border border-border bg-surface px-4 py-3.5 outline-none focus-within:border-attention/60 focus:border-attention/60"
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-[14px] leading-[1.5] text-foreground select-text">
          {q.question}
        </p>
        {questions.length > 1 && (
          <span className="flex-none pt-0.5 text-[13px] text-faint tabular-nums">
            {t('chat.question.step', { n: at + 1, total: questions.length })}
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-col gap-1.5">
        {q.options.map((o, i) => {
          const on = picked[at].includes(o.label)
          return (
            <button
              key={i}
              type="button"
              aria-pressed={on}
              onClick={() => pick(o.label)}
              className={cn(
                'flex items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left outline-none hover:bg-default focus-visible:ring-2 focus-visible:ring-ring',
                on ? 'border-primary bg-primary-soft' : 'border-input'
              )}
            >
              <kbd className="grid size-5 flex-none place-items-center rounded border border-input bg-default font-mono text-[12px] text-muted-foreground">
                {i + 1}
              </kbd>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] text-foreground">{o.label}</span>
                {o.description && (
                  <span className="block text-[13px] text-muted-foreground">{o.description}</span>
                )}
              </span>
              {on && <Check aria-hidden className="mt-1 size-3.5 flex-none text-primary" />}
            </button>
          )
        })}
        {!q.fixed && (
          <input
            value={own[at]}
            onChange={(e) => setOwn(own.map((w, i) => (i === at ? e.target.value : w)))}
            placeholder={t('chat.question.own')}
            aria-label={t('chat.question.own')}
            className="h-9 rounded-lg border border-input bg-transparent px-2.5 text-[14px] outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ring"
          />
        )}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" disabled={lastOne ? !ready : false} onClick={go}>
          {lastOne ? t('chat.question.send') : t('chat.question.next')}
        </Button>
        {at > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setAt(at - 1)}>
            {t('chat.question.back')}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => send(null)}>
          {t('chat.question.skip')}
        </Button>
      </div>
    </div>
  )
}
