import loading from 'daisyui/components/loading/object.js'
import plugin from 'tailwindcss/plugin'

function withMotionPreference(rules) {
  return Object.fromEntries(Object.entries(rules).map(([key, value]) => [
    key === '@media (prefers-reduced-motion: no-preference)' ? '@variant motion-safe' : key,
    value !== null && typeof value === 'object' ? withMotionPreference(value) : value,
  ]))
}

export default plugin(({ addComponents }) => {
  addComponents(withMotionPreference(loading))
})
