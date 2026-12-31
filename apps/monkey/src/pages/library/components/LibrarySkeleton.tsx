import { Skeleton } from '@115master/ui'

export function HeroSkeleton() {
  return (
    <div class="hero-wrap" aria-hidden="true" inert>
      <section class="lib-hero lib-loading-hero">
        <Skeleton class="lib-hero__bg" />
        <div class="lib-hero__body">
          <div class="lib-hero__text">
            <div class="lib-hero__kicker"><Skeleton class="w-2/5" /></div>
            <h1><Skeleton class="w-4/5" /></h1>
            <div class="lib-hero__meta"><Skeleton class="w-3/5" /></div>
            <div class="lib-hero__syn">
              <Skeleton />
              <Skeleton class="w-2/3" />
            </div>
          </div>
          <div class="lib-hero__actions"><Skeleton class="lib-btn" /></div>
        </div>
        <div class="lib-hero__picks">
          {[0, 1, 2].map(slot => <span class={['lib-hero-pick', slot === 0 && 'is-on']} key={slot}><Skeleton class="lib-hero-pick__art" /></span>)}
        </div>
      </section>
    </div>
  )
}

export function PosterSkeletons({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, slot) => (
        <div class="lib-pcard lib-loading-card" key={slot} aria-hidden="true" inert>
          <span class="lib-pcard__media"><Skeleton class="lib-pcard__art" /></span>
          <span class="lib-pcard__info">
            <span class="lib-pcard__title"><Skeleton class="w-3/5" /></span>
            <span class="lib-pcard__details"><Skeleton class="w-4/5" /></span>
          </span>
        </div>
      ))}
    </>
  )
}

export function ShelfSkeleton() {
  return (
    <section class="lib-rail-sec" aria-hidden="true" inert>
      <div class="lib-sec-head">
        <div class="lib-sec-head__lead"><h2><Skeleton class="w-24" /></h2></div>
        <div class="lib-sec-head__tools"><span class="lib-sec-more"><Skeleton class="h-3 w-16" /></span></div>
      </div>
      <div class="lib-rail overflow-hidden"><PosterSkeletons count={8} /></div>
    </section>
  )
}

export function GridSkeleton({ history, back }: { history: boolean, back: boolean }) {
  return (
    <section class="lib-results" aria-hidden="true" inert>
      <div class={['lib-filters lib-list-filters', !back && 'lib-list-filters--collapsible']}>
        <div class="lib-result-head">
          {back && <Skeleton class="lib-list-back" shape="circle" />}
          <h2><Skeleton class="w-20" /></h2>
          <span class="lib-result-cnt"><Skeleton class="w-8" /></span>
          {!history && (
            <div class="lib-list-tools">
              <Skeleton class="h-5 w-14" />
              <Skeleton class="h-8 w-16" />
            </div>
          )}
        </div>
        {!history && (
          <div class="lib-list-genre-bar overflow-hidden">
            {Array.from({ length: 7 }, (_, i) => <Skeleton key={i} class="h-6 w-16 shrink-0" />)}
          </div>
        )}
      </div>
      <div class="lib-poster-grid"><PosterSkeletons count={16} /></div>
    </section>
  )
}
