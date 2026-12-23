/** What a click on a web link does; the app provides it (`Links`), the phone page does not. */
import { createContext } from 'react'

/** Opens a clicked link where Settings → Browser and the keys held say, or asks. */
export type Follow = (e: React.MouseEvent | MouseEvent, uri: string) => void

/** The app's `Follow`; null where links are only text. */
export const FollowLink = createContext<Follow | null>(null)
