/** Asks the Files tab for its text search, from elsewhere (the Jump palette): the tab may not be open yet. */
import { create } from 'zustand'

/** `asked` until a Files tab opened its search. */
export const useFindFiles = create<{ asked: boolean }>()(() => ({ asked: false }))
