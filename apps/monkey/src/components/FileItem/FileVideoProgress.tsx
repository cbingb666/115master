export default function FileVideoProgress({ seconds, duration }: { seconds?: number, duration?: number }) {
  if (!seconds || !duration || seconds <= 0 || duration <= 0)
    return null
  const percent = seconds / duration * 100
  if (!Number.isFinite(percent))
    return null
  return (
    <span
      aria-hidden="true"
      data-video-progress=""
      class="bg-primary pointer-events-none absolute bottom-0 left-0 h-[3px]"
      style={{ width: `${Math.min(percent, 100)}%` }}
    />
  )
}
