/** The files of the chat being drawn; null where none can be opened (the phone). */
import { createContext } from 'react'

/** `root`: the folder the chat works in; `open` takes a path counted from it. */
export const ChatFiles = createContext<{
  root: string
  open: (path: string, line?: number) => void
} | null>(null)
