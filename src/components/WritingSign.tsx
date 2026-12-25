/**
 * The line over a chat's message box while someone writes in it on the other screen. It lies in
 * the empty space under the last message, so nothing moves when it comes and goes.
 */

/** Shows `text` while it is set; always there, so screen readers announce it. */
export function WritingSign({ text }: { text: string | false }) {
  return (
    <div
      role="status"
      className="pointer-events-none relative mx-auto w-[calc(100%-36px)] max-w-(--chat-content-max-width)"
    >
      {text && (
        <span className="absolute bottom-0 left-0 flex max-w-full items-center gap-2 bg-background pr-2 text-[12px] leading-[18px] text-faint">
          <span aria-hidden className="flex flex-none gap-[3px]">
            {[0, 150, 300].map((delay) => (
              <span
                key={delay}
                className="size-[5px] rounded-full bg-muted-foreground motion-safe:animate-pulse"
                style={{ animationDelay: `${delay}ms` }}
              />
            ))}
          </span>
          <span className="truncate">{text}</span>
        </span>
      )}
    </div>
  )
}
