export default function FilmDetailSkeleton() {
  return (
    <div class="lib-detail-skeleton" role="status" aria-label="正在载入影片资料">
      <section class="lib-dt-hero" aria-hidden="true">
        <div class="lib-dt-hero__bg" />
        <div class="lib-dt-hero__content">
          <div class="lib-dt-poster" />
          <div class="lib-dt-info">
            <span class="lib-detail-skeleton__block w-36" />
            <span class="lib-detail-skeleton__title lib-detail-skeleton__block" />
            <div class="lib-dt-meta">
              <span class="lib-detail-skeleton__block w-12" />
              <span class="lib-detail-skeleton__block w-16" />
              <span class="lib-detail-skeleton__block w-28" />
            </div>
            <div class="lib-dt-plot">
              <span class="lib-detail-skeleton__block" />
              <span class="lib-detail-skeleton__block w-4/5" />
            </div>
            <div class="lib-dt-actions">
              <span class="lib-detail-skeleton__block h-10 w-24 rounded-full" />
              <span class="lib-detail-skeleton__block h-10 w-28 rounded-full" />
            </div>
          </div>
        </div>
      </section>
      <div class="lib-detail-body" aria-hidden="true">
        <section class="lib-dt-files">
          <div class="lib-sec-head lib-dt-files-head">
            <div class="lib-sec-head__lead">
              <span class="lib-detail-skeleton__block h-5 w-28" />
              <span class="lib-detail-skeleton__block h-5 w-6 rounded-full" />
            </div>
            <div class="lib-sec-head__tools">
              <span class="lib-detail-skeleton__block h-[30px] w-28 rounded-full" />
            </div>
          </div>
          <div class="ver-list">
            {[1, 2, 3].map(row => (
              <div class="ver-row" key={row}>
                <span class="lib-detail-skeleton__block size-9 shrink-0 rounded-full" />
                <div class="min-w-0 flex-1">
                  <span class="lib-detail-skeleton__block w-4/5 max-w-sm" />
                  <span class="lib-detail-skeleton__block mt-2 w-3/5 max-w-xs" />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
