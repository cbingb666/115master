const labels = {
  checking: '检测中',
  connected: '已连接',
  disconnected: '未连接',
}

export function SourceConnectionStatus({ status }: { status: keyof typeof labels }) {
  return (
    <span role="status" class="ui-text-muted inline-flex items-center gap-1.5 text-xs">
      <span aria-hidden="true" class={['size-1.5 rounded-full', status === 'connected' ? 'bg-success' : 'bg-base-content/40']} />
      {labels[status]}
    </span>
  )
}
