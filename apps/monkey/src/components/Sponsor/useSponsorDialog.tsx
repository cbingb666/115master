import { h } from 'vue'
import PKG from '@/../package.json'
import { useAppModal } from '@/app/modal'
import SponsorContent from './SponsorContent'

export function useSponsorDialog() {
  const modal = useAppModal()

  return () => {
    void modal.confirm({
      title: '给 115Master 续一杯',
      content: () => h(SponsorContent),
      confirmText: '这杯我请 ☕',
      cancelText: '下次一定',
      closeOnBackdrop: true,
    }).then((confirmed) => {
      if (confirmed)
        window.open(PKG.funding, '_blank')
    }).catch(() => undefined)
  }
}
