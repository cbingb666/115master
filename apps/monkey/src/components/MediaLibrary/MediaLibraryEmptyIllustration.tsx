import { defineComponent } from 'vue'

/**
 * 首次开启影库时的空态插图：三张胶片海报以玻璃展柜的形式错落悬浮，
 * 中央落日山景影片上方叠放玻璃播放徽章，底部以微光倒影收束。
 * 纯内联 SVG，无外部资源，随主题主色自适应。
 */
export const MediaLibraryEmptyIllustration = defineComponent({
  name: 'MediaLibraryEmptyIllustration',
  setup() {
    return () => (
      <div class="ml-empty-art" data-ml-empty-art="" aria-hidden="true">
        <svg viewBox="0 0 360 184" fill="none" xmlns="http://www.w3.org/2000/svg" focusable="false">
          <defs>
            <radialGradient id="mle-ambient" cx="0.5" cy="0.58" r="0.48">
              <stop offset="0" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0.34 }} />
              <stop offset="0.55" style={{ 'stop-color': '#7c5cff', 'stop-opacity': 0.13 }} />
              <stop offset="1" style={{ 'stop-color': '#7c5cff', 'stop-opacity': 0 }} />
            </radialGradient>
            <radialGradient id="mle-floor" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0.2 }} />
              <stop offset="0.62" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0.06 }} />
              <stop offset="1" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0 }} />
            </radialGradient>
            <linearGradient id="mle-stage" x1="48" y1="154" x2="312" y2="154" gradientUnits="userSpaceOnUse">
              <stop offset="0" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0 }} />
              <stop offset="0.28" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0.22 }} />
              <stop offset="0.5" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0.55 }} />
              <stop offset="0.72" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0.22 }} />
              <stop offset="1" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0 }} />
            </linearGradient>
            <linearGradient id="mle-rim" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0.66 }} />
              <stop offset="0.42" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0.16 }} />
              <stop offset="1" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0.34 }} />
            </linearGradient>
            <linearGradient id="mle-sheen" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0.2 }} />
              <stop offset="0.18" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0.05 }} />
              <stop offset="0.3" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0 }} />
              <stop offset="0.52" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0 }} />
              <stop offset="0.6" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0.07 }} />
              <stop offset="0.7" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0 }} />
              <stop offset="1" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0 }} />
            </linearGradient>
            <linearGradient id="mle-reflection" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#ff9f7c', 'stop-opacity': 0.28 }} />
              <stop offset="0.5" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0.16 }} />
              <stop offset="1" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0 }} />
            </linearGradient>

            <linearGradient id="mle-sky-center" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#0b1026' }} />
              <stop offset="0.36" style={{ 'stop-color': '#1b2559' }} />
              <stop offset="0.56" style={{ 'stop-color': '#4a3371' }} />
              <stop offset="0.74" style={{ 'stop-color': '#a65372' }} />
              <stop offset="0.86" style={{ 'stop-color': '#f09a6f' }} />
              <stop offset="1" style={{ 'stop-color': '#3a2550' }} />
            </linearGradient>
            <radialGradient id="mle-halo" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" style={{ 'stop-color': '#ffd2ac', 'stop-opacity': 0.72 }} />
              <stop offset="0.45" style={{ 'stop-color': '#ffb083', 'stop-opacity': 0.26 }} />
              <stop offset="1" style={{ 'stop-color': '#ff9f7c', 'stop-opacity': 0 }} />
            </radialGradient>
            <linearGradient id="mle-sun" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#fff3d6' }} />
              <stop offset="1" style={{ 'stop-color': '#ff9d78' }} />
            </linearGradient>
            <linearGradient id="mle-mtn-back" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#39306a' }} />
              <stop offset="1" style={{ 'stop-color': '#221f49' }} />
            </linearGradient>
            <linearGradient id="mle-mtn-front" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#141533' }} />
              <stop offset="1" style={{ 'stop-color': '#090b1c' }} />
            </linearGradient>

            <linearGradient id="mle-sky-left" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#1b102a' }} />
              <stop offset="0.4" style={{ 'stop-color': '#4c2546' }} />
              <stop offset="0.7" style={{ 'stop-color': '#9a4a4f' }} />
              <stop offset="0.88" style={{ 'stop-color': '#ef9f63' }} />
              <stop offset="1" style={{ 'stop-color': '#3d2030' }} />
            </linearGradient>
            <linearGradient id="mle-dune-back" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#452741' }} />
              <stop offset="1" style={{ 'stop-color': '#28182f' }} />
            </linearGradient>

            <linearGradient id="mle-sky-right" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#081a2b' }} />
              <stop offset="0.4" style={{ 'stop-color': '#0f3247' }} />
              <stop offset="0.68" style={{ 'stop-color': '#1b5a6b' }} />
              <stop offset="0.86" style={{ 'stop-color': '#5aa8a4' }} />
              <stop offset="1" style={{ 'stop-color': '#173849' }} />
            </linearGradient>
            <linearGradient id="mle-moon" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#edfff9' }} />
              <stop offset="1" style={{ 'stop-color': '#a6e2dc' }} />
            </linearGradient>

            <radialGradient id="mle-play-glow" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0.46 }} />
              <stop offset="0.6" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0.14 }} />
              <stop offset="1" style={{ 'stop-color': 'var(--color-primary)', 'stop-opacity': 0 }} />
            </radialGradient>
            <linearGradient id="mle-play-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" style={{ 'stop-color': '#ffffff', 'stop-opacity': 0.98 }} />
              <stop offset="1" style={{ 'stop-color': '#d9e6ff', 'stop-opacity': 0.9 }} />
            </linearGradient>
            <linearGradient id="mle-play-shadow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ 'stop-color': '#040714', 'stop-opacity': 0.42 }} />
              <stop offset="1" style={{ 'stop-color': '#040714', 'stop-opacity': 0 }} />
            </linearGradient>

            <clipPath id="mle-clip-left">
              <rect x="58" y="50" width="72" height="106" rx="11" />
            </clipPath>
            <clipPath id="mle-clip-right">
              <rect x="230" y="50" width="72" height="106" rx="11" />
            </clipPath>
            <clipPath id="mle-clip-center">
              <rect x="137" y="21" width="86" height="124" rx="12" />
            </clipPath>
          </defs>

          <rect width="360" height="184" fill="url(#mle-ambient)" />
          <ellipse cx="180" cy="154" rx="150" ry="25" fill="url(#mle-floor)" />
          <ellipse cx="180" cy="154" rx="126" ry="15" stroke="url(#mle-stage)" stroke-width="1.2" />

          {/* 左侧：暖色落日沙丘海报 */}
          <g transform="rotate(-8 94 103)">
            <g clip-path="url(#mle-clip-left)">
              <rect x="58" y="50" width="72" height="106" fill="url(#mle-sky-left)" />
              <circle cx="104" cy="99" r="26" fill="url(#mle-halo)" />
              <circle cx="104" cy="99" r="11" fill="url(#mle-sun)" />
              <circle cx="75" cy="63" r="0.9" fill="#fff" fill-opacity="0.55" />
              <circle cx="91" cy="57" r="0.7" fill="#fff" fill-opacity="0.4" />
              <circle cx="116" cy="67" r="0.8" fill="#fff" fill-opacity="0.45" />
              <path d="M58 118C72 104 86 106 98 112C108 117 119 110 130 114V156H58V118Z" fill="url(#mle-dune-back)" />
              <path d="M58 129C72 119 88 122 101 128C111 132 121 125 130 127V156H58V129Z" fill="#1c1125" />
              <path d="M58 139C74 132 92 135 108 140C116 142 124 138 130 139V156H58V139Z" fill="#120b19" />
              <rect x="58" y="50" width="72" height="106" fill="#071022" fill-opacity="0.3" />
              <rect x="58" y="50" width="72" height="106" fill="url(#mle-sheen)" />
            </g>
            <rect x="58.5" y="50.5" width="71" height="105" rx="10.5" stroke="url(#mle-rim)" stroke-width="1" />
          </g>

          {/* 右侧：冷色月夜海面海报 */}
          <g transform="rotate(8 266 103)">
            <g clip-path="url(#mle-clip-right)">
              <rect x="230" y="50" width="72" height="106" fill="url(#mle-sky-right)" />
              <circle cx="256" cy="88" r="24" fill="url(#mle-halo)" opacity="0.65" />
              <circle cx="256" cy="88" r="10" fill="url(#mle-moon)" />
              <circle cx="240" cy="64" r="0.9" fill="#fff" fill-opacity="0.6" />
              <circle cx="275" cy="59" r="0.7" fill="#fff" fill-opacity="0.45" />
              <circle cx="287" cy="73" r="0.8" fill="#fff" fill-opacity="0.4" />
              <circle cx="265" cy="76" r="0.6" fill="#fff" fill-opacity="0.5" />
              <path d="M230 117C244 112 255 115 265 117C278 120 290 115 302 117V156H230V117Z" fill="#123548" />
              <path d="M230 127C245 123 258 126 270 128C283 130 293 126 302 127V156H230V127Z" fill="#0a1f31" />
              <path d="M247 121H265" stroke="#b5ebe3" stroke-opacity="0.5" stroke-width="1.6" stroke-linecap="round" />
              <path d="M249 131H263" stroke="#b5ebe3" stroke-opacity="0.36" stroke-width="1.4" stroke-linecap="round" />
              <path d="M252 140H260" stroke="#b5ebe3" stroke-opacity="0.24" stroke-width="1.2" stroke-linecap="round" />
              <rect x="230" y="50" width="72" height="106" fill="#071022" fill-opacity="0.3" />
              <rect x="230" y="50" width="72" height="106" fill="url(#mle-sheen)" />
            </g>
            <rect x="230.5" y="50.5" width="71" height="105" rx="10.5" stroke="url(#mle-rim)" stroke-width="1" />
          </g>

          {/* 中央：暮色山景主海报 */}
          <g clip-path="url(#mle-clip-center)">
            <rect x="137" y="21" width="86" height="124" fill="url(#mle-sky-center)" />
            <circle cx="180" cy="86" r="42" fill="url(#mle-halo)" />
            <circle cx="180" cy="86" r="15" fill="url(#mle-sun)" />
            <circle cx="154" cy="40" r="1" fill="#fff" fill-opacity="0.7" />
            <circle cx="167" cy="32" r="0.7" fill="#fff" fill-opacity="0.5" />
            <circle cx="201" cy="38" r="0.9" fill="#fff" fill-opacity="0.6" />
            <circle cx="212" cy="52" r="0.7" fill="#fff" fill-opacity="0.45" />
            <circle cx="146" cy="57" r="0.6" fill="#fff" fill-opacity="0.45" />
            <path d="M137 108C148 102 156 94 165 99C175 105 183 91 192 95C201 98 211 106 223 102V145H137V108Z" fill="url(#mle-mtn-back)" />
            <path d="M137 122C150 114 163 118 176 122C190 126 205 114 223 118V145H137V122Z" fill="url(#mle-mtn-front)" />
            <path d="M151 86C154 83.5 157 83.5 160 86" stroke="#2a1d3e" stroke-opacity="0.72" stroke-width="1.2" stroke-linecap="round" />
            <path d="M198 74C200.4 72 202.8 72 205.2 74" stroke="#2a1d3e" stroke-opacity="0.58" stroke-width="1" stroke-linecap="round" />
            <rect x="137" y="21" width="86" height="124" fill="url(#mle-sheen)" />
          </g>
          <rect x="137.5" y="21.5" width="85" height="123" rx="11.5" stroke="url(#mle-rim)" stroke-width="1.2" />

          {/* 展台倒影 */}
          <rect x="137" y="146" width="86" height="26" rx="10" fill="url(#mle-reflection)" />

          {/* 播放徽章 */}
          <circle cx="180" cy="143" r="28" fill="url(#mle-play-glow)" />
          <ellipse cx="180" cy="158" rx="17" ry="8" fill="url(#mle-play-shadow)" />
          <circle cx="180" cy="143" r="15.5" fill="url(#mle-play-bg)" />
          <circle cx="180" cy="143" r="15.5" stroke="#ffffff" stroke-opacity="0.72" stroke-width="1" />
          <path
            d="M177 135.8 187.4 143 177 150.2Z"
            fill="var(--color-primary)"
            stroke="var(--color-primary)"
            stroke-width="2.4"
            stroke-linejoin="round"
          />

          {/* 微光尘埃 */}
          <path class="ml-empty-art__sparkle" d="M80 26.5 81.4 30.6 85.5 32 81.4 33.4 80 37.5 78.6 33.4 74.5 32 78.6 30.6Z" fill="#fff" fill-opacity="0.5" />
          <path class="ml-empty-art__sparkle ml-empty-art__sparkle--late" d="M287 35 288.1 38.4 291.5 39.5 288.1 40.6 287 44 285.9 40.6 282.5 39.5 285.9 38.4Z" fill="#fff" fill-opacity="0.34" />
          <circle cx="66" cy="69" r="1" fill="#fff" fill-opacity="0.3" />
          <circle cx="299" cy="77" r="0.9" fill="#fff" fill-opacity="0.26" />
          <circle cx="118" cy="22" r="0.8" fill="#fff" fill-opacity="0.28" />
          <circle cx="251" cy="18" r="0.9" fill="#fff" fill-opacity="0.24" />
        </svg>
      </div>
    )
  },
})

export default MediaLibraryEmptyIllustration
