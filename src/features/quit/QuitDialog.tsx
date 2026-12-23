/** What the app asks when the user leaves, or stops what runs in the background. */
import { useTranslation } from 'react-i18next'
import { ConfirmDialog, type Confirm } from '../scm/ConfirmDialog'
import { useCountText } from './useCountText'
import { askQuitAll, confirmed, quitTold, useQuit } from './store'

/** The open question of `useQuit`, if any. */
export function QuitDialog() {
  const { t } = useTranslation()
  const asked = useQuit((s) => s.asked)
  const counted = useCountText()
  let confirm: Confirm | null = null
  if (asked?.what === 'first') {
    confirm = {
      title: t('quit.first.title', { count: asked.count.agents }),
      text: t('quit.first.text'),
      confirm: t('quit.first.ok'),
      cancel: t('quit.completely'),
      onCancel: () => void askQuitAll(),
      run: () => void quitTold()
    }
  } else if (asked) {
    const { what } = asked
    confirm = {
      title: t(`quit.${what}.title`),
      text: t('quit.all.text'),
      detail: counted(asked.count),
      confirm: t(`quit.${what}.confirm`),
      cancel: t('quit.cancel'),
      danger: true,
      careful: true,
      run: () => void confirmed(what)
    }
  }
  return <ConfirmDialog confirm={confirm} onClose={() => useQuit.setState({ asked: null })} />
}
