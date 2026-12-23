/** A link inside Markdown: clickable when it is a web address and the app is around it. */
import { useContext, type ReactNode } from 'react'
import { Tip } from '../../components/ui/tooltip'
import { FollowLink } from './follow'

const LOOK = 'text-link underline decoration-link/40'

/** The link `children`; its address shows on hover. */
export function WebLink({ href, children }: { href?: string; children?: ReactNode }) {
  const follow = useContext(FollowLink)
  if (!follow || !href || !/^https?:\/\//i.test(href)) {
    return (
      <Tip label={href}>
        <span className={LOOK}>{children}</span>
      </Tip>
    )
  }
  return (
    <Tip label={href}>
      {/* Not an <a>: nothing a chat says may navigate the app's own window. */}
      <span
        role="link"
        tabIndex={0}
        className={`${LOOK} cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50`}
        onClick={(e) => follow(e, href)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            const { left, bottom } = e.currentTarget.getBoundingClientRect()
            const { metaKey, ctrlKey, shiftKey, altKey } = e
            const keys = { metaKey, ctrlKey, shiftKey, altKey }
            follow(new MouseEvent('click', { clientX: left, clientY: bottom, ...keys }), href)
          }
        }}
      >
        {children}
      </span>
    </Tip>
  )
}
