/** The "Send to an agent" dialog: who gets the message, and the message itself. Mounted in `App`. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { ClientBadge } from '../../components/ClientBadge'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '../../components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'
import { Textarea } from '../../components/ui/textarea'
import { accountsBeside, findSession, useApp } from '../../stores/app'
import { chatsIn, sendTo, sendToNew, useSend, type SendRequest } from './send'

/** Closes the dialog. */
const close = () => useSend.setState({ request: null })

/** The dialog, while something asks to be sent. */
export function SendDialog() {
  const request = useSend((s) => s.request)
  return (
    <Dialog open={request !== null} onOpenChange={(o) => !o && close()}>
      {request && (
        <DialogContent className="w-[600px]">
          <DialogTitle>{request.title}</DialogTitle>
          <DialogDescription>{request.hint}</DialogDescription>
          <Form request={request} />
        </DialogContent>
      )}
    </Dialog>
  )
}

/** The fields. A choice is `chat:<session>` or `new:<account>`. */
function Form({ request }: { request: SendRequest }) {
  const { t } = useTranslation()
  const sessions = useApp((s) => s.sessions)
  const { target } = request
  const own = useApp((s) =>
    'sessionId' in target ? findSession(s, target.sessionId)?.accountId : undefined
  )
  const accounts = useApp(useShallow((s) => accountsBeside(s, own)))
  const chats = chatsIn(sessions, request.target)
  const choices = [...chats.map((c) => `chat:${c.id}`), ...accounts.map((a) => `new:${a.id}`)]
  const [picked, setPicked] = useState<string | null>(null)
  const [text, setText] = useState(request.text)
  const [busy, setBusy] = useState(false)
  const id = useId()
  // A chat deleted meanwhile leaves the first choice.
  const choice = picked && choices.includes(picked) ? picked : choices[0]
  const chat = chats.find((c) => `chat:${c.id}` === choice)

  /** Sends; a failure keeps the dialog and the text. */
  async function submit() {
    setBusy(true)
    const ok = chat
      ? await sendTo(chat, text)
      : await sendToNew(choice.slice('new:'.length), request, text)
    setBusy(false)
    if (ok) {
      request.onSent?.()
      close()
    }
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      {choice ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-muted-foreground">{t('send.to')}</span>
          <Select value={choice} onValueChange={setPicked}>
            <SelectTrigger aria-label={t('send.to')} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {chats.map((c) => (
                <SelectItem key={c.id} value={`chat:${c.id}`}>
                  <ClientBadge client={c.client} size={14} />
                  <span className="truncate">{c.title}</span>
                </SelectItem>
              ))}
              {accounts.map((a) => (
                <SelectItem key={a.id} value={`new:${a.id}`}>
                  <ClientBadge client={a.client} size={14} />
                  {t('send.newChat', { name: a.name })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {chat?.status === 'running' && (
            <span className="text-[12.5px] text-muted-foreground">{t('send.waits')}</span>
          )}
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t('send.nobody')}</p>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-[12.5px] text-muted-foreground">
          {t('send.message')}
        </label>
        <Textarea
          id={id}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          className="max-h-[45vh] min-h-40 font-mono text-[12.5px]"
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={close}>
          {t('send.cancel')}
        </Button>
        <Button type="submit" disabled={busy || !choice || !text.trim()}>
          {t('send.send')}
        </Button>
      </DialogFooter>
    </form>
  )
}
