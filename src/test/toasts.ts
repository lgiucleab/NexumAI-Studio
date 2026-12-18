/** Test helper: what the toaster holds, read from sonner's state without rendering it. */
import { toast } from 'sonner'

/** Codes of the error toasts on screen; `toastError` uses the error code as the toast id. */
export function errorToasts(): (string | number)[] {
  return toast
    .getToasts()
    .filter((t) => 'type' in t && t.type === 'error')
    .map((t) => t.id)
}

/** Titles of the success toasts on screen. */
export function successToasts(): unknown[] {
  return toast
    .getToasts()
    .filter((t) => 'type' in t && t.type === 'success')
    .map((t) => ('title' in t ? t.title : undefined))
}
