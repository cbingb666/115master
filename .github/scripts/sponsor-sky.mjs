const halos = { blue: '#94ceff', gold: '#ffbb65', violet: '#cfaffe' }

const landscape = `<defs>
  <linearGradient id="night" x2="0.25" y2="1">
    <stop stop-color="#070d24"/><stop offset=".56" stop-color="#102243"/><stop offset="1" stop-color="#365380"/>
  </linearGradient>
  <radialGradient id="dawn">
    <stop stop-color="#ffecb0"/><stop offset=".14" stop-color="#ffba85"/><stop offset=".34" stop-color="#e5857a" stop-opacity=".72"/>
    <stop offset=".6" stop-color="#ba7896" stop-opacity=".44"/><stop offset="1" stop-color="#ac78b4" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="nebula">
    <stop stop-color="#528dd3" stop-opacity=".45"/><stop offset="1" stop-color="#557aec" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="ridge" x2="0" y2="1">
    <stop stop-color="#223663"/><stop offset="1" stop-color="#9686ac"/>
  </linearGradient>
  <linearGradient id="fog" x2="0" y2="1">
    <stop stop-color="#122449"/><stop offset="1" stop-color="#53517d"/>
  </linearGradient>
  ${Object.entries(halos).map(([id, c]) => `<radialGradient id="${id}">
    <stop stop-color="#fff"/><stop offset=".1" stop-color="${c}" stop-opacity=".87"/>
    <stop offset=".32" stop-color="${c}" stop-opacity=".35"/><stop offset=".65" stop-color="${c}" stop-opacity=".1"/>
    <stop offset="1" stop-color="${c}" stop-opacity="0"/>
  </radialGradient>`).join('')}
  <linearGradient id="meteor"><stop stop-color="white"/><stop offset="1" stop-color="#98ceff" stop-opacity="0"/></linearGradient>
  <g id="trail" transform="rotate(-22)">
    <path d="M0 0L106 -1L0 1Z" fill="url(#meteor)"/><circle r="7" fill="url(#blue)"/><circle r="1.2" fill="white"/>
  </g>
  <g id="observatory">
    <path fill="#060f20" d="M-47 0V-11L-41 -15H-30V-23H-32V-26H-29A29 29 0 0 1 29 -26H32V-23H30V-11H51V6H-47Z"/>
    <path fill="#33415b" d="M-29 -26A29 29 0 0 1 5 -54Q-12 -50 -13 -26Z"/>
    <path fill="#121f38" d="M-25 -26Q-24 -50 -1 -54Q-16 -48 -16 -26Z"/>
    <path fill="#0a1426" d="M-14 -26Q-13 -51 3 -55Q-4 -48 -3 -26Z"/>
    <path fill="#304264" d="M-29 -23H-12V-2H-29Z"/>
    <path stroke="#ffc799" stroke-width="1" fill="none" d="M-29 -26A29 29 0 0 1 -2 -55M-32 -25H-10"/>
    <path stroke="#060f20" stroke-width="6" d="M-21 -45L-45 -64"/>
    <path stroke="#070e20" stroke-width="10" d="M-43 -63L-48 -67"/>
    <path stroke="#ffc484" stroke-width="3" d="M-23 -16v6M-16 -16v6M-8 -16v6M1 -16v6M11 -16v6M20 -16v6M35 -8v4M42 -8v4M-40 -9v4"/>
    <ellipse cx="-12" cy="-13" rx="43" ry="13" fill="url(#gold)" opacity=".63"/>
  </g>
</defs>`

/** 固定随机序列，同一份名单反复生成时，远星和树影保持不变。 */
export function nightSky(width, height, mobile) {
  let seed = 348756
  function random() {
    seed = seed * 16807 % 2147483647
    return seed / 2147483647
  }

  const flecks = [0.7, 1, 1.5, 2].map((size, i) => {
    const dust = Array.from({ length: width * height / 460 / (3 ** i) }, () => `M${Math.floor(random() * width)} ${Math.floor(random() * height)}h.1`).join('')
    return `<path${i === 2 ? ' class="distant"' : ''} stroke="#e4f4ff" stroke-width="${size}" opacity="${0.39 + 0.12 * i}" stroke-linecap="round" d="${dust}"/>`
  }).join('\n')

  const trees = Array.from({ length: width / 5 }, (_, i) => {
    const x = i * 5
    const side = Math.abs(x / width - 0.5) * 2
    const y = Math.round(9 + 34 * side ** 2 + Math.cos(x * 0.033) * 2 + (x > width * 0.68 ? 13 : 0))
    const h = (0.2 + random() ** 2 * 1.56) * side ** 1.4
    const tip = height - y - Math.round(h * 35)
    return `M${x} ${tip}l-2 ${Math.round(h * 16)}h1l-3 ${Math.round(h * 9)}h1L${x - 7} ${height}h14L${x + 3} ${tip + Math.round(h * 25)}h1l-3 -${Math.round(h * 9)}h1Z`
  }).join('')

  return `${landscape}
  <rect width="100%" height="100%" fill="url(#night)"/>
  <g transform="translate(${width * 0.48} ${height * 0.48}) rotate(${mobile ? -53 : -36})" fill="url(#nebula)">
    <ellipse rx="470" ry="132" opacity=".48"/>
    <ellipse cx="160" cy="22" rx="244" ry="40" opacity=".35"/>
    <ellipse cx="-150" cy="-18" rx="214" ry="55" opacity=".3"/>
    <ellipse cx="220" cy="-50" rx="239" ry="65" opacity=".49"/>
  </g>
  <ellipse cx="32%" cy="${height - 45}" rx="90%" ry="126" fill="url(#dawn)"/>
  ${flecks}
${mobile ? '' : '  <use href="#trail" transform="translate(475 65)"/>'}
  <use href="#trail" transform="translate(${width * 0.07} ${height - 122}) scale(.53)" opacity=".65"/>
  <g transform="translate(${width * 0.255} ${height - 93})">
    <circle r="48" fill="url(#gold)" opacity=".35"/>
    <path d="M-5 -14A15 15 0 0 0 16 2A16 16 0 1 1 -5 -14" fill="#fff4ce"/>
  </g>
  <svg y="${height - 120}" width="${width}" height="120" viewBox="0 0 840 120" preserveAspectRatio="none">
    <path fill="#575780" opacity=".47" d="M0 41L65 59L97 64L109 60L125 63L160 57L196 64L222 60L244 69L259 68L270 63L301 67L312 64L332 68L361 59L374 61L385 56L401 58L420 48L443 55L472 51L516 56L556 38L578 41L595 37L613 40L633 33L680 53L773 41L840 12V120H0Z"/>
    <path fill="url(#ridge)" d="M0 30L66 58L96 58L141 79L187 72L202 73L226 77L248 75L271 80L287 82L321 79L339 74L380 68L387 69L397 65L431 60L463 46L473 47L481 42L490 46L499 46L509 55L519 54L556 63L590 57L625 40L676 56L758 50L840 29V120H0Z"/>
    <path fill="url(#fog)" d="M0 36L50 59L85 62L106 70L130 73L184 85L217 84L264 94L351 84L389 87L442 75L486 79L514 72L561 67L578 57L589 59L631 50L696 60L773 43L840 22V120H0Z"/>
    <path fill="#101d38" d="M0 56Q78 65 108 79T249 102L339 104Q485 77 517 81T631 66L840 36V120H0Z"/>
    <path fill="#081126" d="M0 74Q98 87 158 100T397 101T553 83Q587 81 627 69T757 60L840 46V120H0Z"/>
  </svg>
  <path d="${trees}" fill="#060d20"/>
  <use href="#observatory" transform="translate(${width * 0.82} ${height - 49}) scale(${mobile ? 0.62 : 0.88})"/>
  <path fill="#060d20" d="M${Math.round(width * 0.68)} ${height - 21}L${Math.round(width * 0.76)} ${height - 49}h${Math.round(width * 0.14)}L${width} ${height - 42}V${height}H${Math.round(width * 0.68)}Z"/>`
}
