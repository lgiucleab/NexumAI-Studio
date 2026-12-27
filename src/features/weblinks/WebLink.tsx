/** A link inside Markdown: clickable when it is a web address and the app is around it. */
import { useContext, type ReactNode } from 'react'
import { Tip } from '../../components/ui/tooltip'
import { FollowLink } from './follow'

const LOOK = 'text-link underline decoration-link/40'
/** A web page named in the text: a small chip, so it reads as where something comes from. */
const CHIP = 'rounded-[6px] bg-default box-decoration-clone px-1.5 py-px text-[0.875em]'

/** What a chip says: the agent's own words, or the site when they only repeat the address. */
function nameOf(href: string, children: ReactNode): ReactNode {
  return typeof children === 'string' && /^(?:https?:\/\/|www\.)/.test(children)
    ? new URL(href).host.replace(/^www\./, '')
    : children
}

/** The link `children`; its address shows on hover. */
export function WebLink({ href, children }: { href?: string; children?: ReactNode }) {
  const follow = useContext(FollowLink)
  if (!href || !URL.canParse(href) || !/^https?:\/\//i.test(href)) {
    return (
      <Tip label={href}>
        <span className={LOOK}>{children}</span>
      </Tip>
    )
  }
  const name = nameOf(href, children)
  if (!follow) {
    return (
      <Tip label={href}>
        <span className={CHIP}>{name}</span>
      </Tip>
    )
  }
  return (
    <Tip label={href}>
      {/* Not an <a>: nothing a chat says may navigate the app's own window. */}
      <span
        role="link"
        tabIndex={0}
        className={`${CHIP} cursor-pointer outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50`}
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
        {name}
      </span>
    </Tip>
  )
}
