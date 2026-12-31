import { Skeleton } from '@115master/ui'

export default function FilmDetailSkeleton({ episodic }: { episodic: boolean }) {
  return (
    <div class="lib-detail-skeleton" role="status" aria-label="正在载入影片资料">
      <section class="lib-dt-hero" aria-hidden="true">
        <div class="lib-dt-hero__content">
          <Skeleton class="lib-dt-poster" />
          <div class="lib-dt-info">
            <div class="lib-dt-kicker"><Skeleton class="w-2/5" /></div>
            <h1><Skeleton class="w-3/4" /></h1>
            <div class="lib-dt-meta">
              <Skeleton class="w-16" />
              <Skeleton class="w-14" />
              <Skeleton class="w-24" />
            </div>
            <div class="lib-dt-genres lib-dt-disclosure__item"><Skeleton class="h-3 w-36" /></div>
            <div class="lib-dt-plot">
              <Skeleton />
              <Skeleton />
              <Skeleton class="w-4/5" />
            </div>
            <dl class="lib-dt-credits">
              {['55%', '82%', '40%', '62%'].map(width => (
                <>
                  <dt><Skeleton class="h-3 w-7" /></dt>
                  <dd class="flex items-center self-stretch"><Skeleton class="h-3" style={{ width }} /></dd>
                </>
              ))}
            </dl>
            {episodic && <div class="lib-dt-episode"><Skeleton class="w-24" /></div>}
            <div class="lib-dt-actions">
              <Skeleton shape="line" class="lib-btn w-28 max-w-[44%]" />
              <Skeleton shape="line" class="lib-btn w-32 max-w-[48%]" />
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
                <Skeleton shape="circle" class="ver-play" />
                <div class="ver-main">
                  <div class="ver-name"><Skeleton class="w-4/5 max-w-sm" /></div>
                  <div class="ver-meta">
                    <Skeleton class="w-1/4" />
                    <Skeleton class="ver-meta__path w-2/5" />
                  </div>
                  <div class="ver-quality"><Skeleton class="h-5 w-24" /></div>
                </div>
                <div class="ver-actions"><Skeleton class="ver-act w-24" /></div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
