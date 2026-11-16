import { h } from 'vue'
import PKG from '@/../package.json'
import { useAppModal } from '@/app/modal'
import SponsorContent from './SponsorContent'

export function useSponsorDialog() {
  const modal = useAppModal()

  return () => {
    void modal.confirm({
      title: '赞助 115Master',
      content: () => h(SponsorContent),
      confirmText: '前往赞助',
      cancelText: '关闭',
      closeOnBackdrop: true,
    }).then((confirmed) => {
      if (confirmed)
        window.open(PKG.funding, '_blank')
    }).catch(() => undefined)
  }
}
