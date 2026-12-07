export function ArrowIcon({ direction = 'diagonal' }: { direction?: 'diagonal' | 'up' }) {
  return (
    <svg className={'brand-arrow brand-arrow-' + direction} width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path d="M3.75 16.25 16.25 3.75M3.75 3.75h12.5v12.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
