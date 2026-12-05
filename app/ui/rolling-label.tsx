import type { CSSProperties } from 'react'

export function RollingLabel({ children }: { children: string }) {
  const words = children.normalize('NFC').split(' ')
  const center = (Array.from(children).length - 1) / 2
  let offset = 0

  return (
    <span className="rolling-label">
      <span className="sr-only">{children}</span>
      <span aria-hidden="true">
        {words.map((word, wordIndex) => {
          const letters = Array.from(word)
          const start = offset
          offset += letters.length + 1

          return (
            <span key={wordIndex}>
              {wordIndex > 0 && ' '}
              <span className="rolling-label-word">
                {(['outgoing', 'incoming'] as const).map(row => (
                  <span className={`rolling-label-row rolling-label-${row}`} key={row}>
                    {letters.map((letter, index) => (
                      <span
                        key={index}
                        className="rolling-label-letter"
                        style={{ '--letter-delay': `${Math.min(Math.abs(start + index - center) * 35, 245)}ms` } as CSSProperties}
                      >
                        {letter}
                      </span>
                    ))}
                  </span>
                ))}
              </span>
            </span>
          )
        })}
      </span>
    </span>
  )
}
