import { h } from 'vue'
import PKG from '@/../package.json'
import { useAppModal } from '@/app/modal'
import SponsorContent from './SponsorContent'

export function useSponsorDialog() {
  const modal = useAppModal()

  return () => {
    void modal.confirm({
      title: '支持 115Master',
      content: () => h(SponsorContent),
      confirmText: '请我喝杯 Coffee',
      cancelText: '狠心离开',
      closeOnBackdrop: true,
    }).then((confirmed) => {
      if (confirmed)
        window.open(PKG.funding, '_blank')
    }).catch(() => undefined)
  }
}
