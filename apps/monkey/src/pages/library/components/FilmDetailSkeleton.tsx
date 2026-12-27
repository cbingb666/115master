import { Skeleton } from '@115master/ui'

export default function FilmDetailSkeleton() {
  return (
    <div class="lib-detail-skeleton" role="status" aria-label="正在载入影片资料">
      <section class="lib-dt-hero lib-loading-hero" aria-hidden="true">
        <div class="lib-dt-hero__content">
          <Skeleton class="lib-dt-poster" />
          <div class="lib-dt-info">
            <Skeleton shape="line" class="h-3 w-36 max-w-full" />
            <Skeleton class="lib-detail-skeleton__title" />
            <Skeleton shape="line" class="h-3 w-64 max-w-full" />
            <div class="lib-dt-plot">
              <Skeleton shape="line" class="h-3" />
              <Skeleton shape="line" class="mt-3 h-3 w-4/5" />
            </div>
            <div class="mt-6">
              <Skeleton shape="line" class="h-3 w-1/3" />
              <Skeleton shape="line" class="mt-3 h-3 w-3/5" />
            </div>
            <div class="lib-dt-actions">
              <Skeleton shape="line" class="h-10 w-24" />
              <Skeleton shape="line" class="h-10 w-28" />
            </div>
          </div>
        </div>
      </section>
      <div class="lib-detail-body" aria-hidden="true">
        <section class="lib-dt-files">
          <div class="lib-sec-head lib-dt-files-head">
            <div class="lib-sec-head__lead">
              <Skeleton class="h-5 w-28" />
              <Skeleton shape="line" class="h-5 w-6" />
            </div>
            <div class="lib-sec-head__tools">
              <Skeleton shape="line" class="h-[30px] w-28" />
            </div>
          </div>
          <div class="ver-list">
            {[1, 2, 3].map(row => (
              <div class="ver-row" key={row}>
                <Skeleton shape="circle" class="size-9 shrink-0" />
                <div class="min-w-0 flex-1">
                  <Skeleton shape="line" class="h-3 w-4/5 max-w-sm" />
                  <Skeleton shape="line" class="mt-2 h-3 w-3/5 max-w-xs" />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
