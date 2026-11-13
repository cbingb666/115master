declare module 'daisyui/components/loading/object.js' {
  interface LoadingRule {
    'mask-image'?: string
    '@media (prefers-reduced-motion: no-preference)'?: {
      'mask-image': string
    }
  }

  const loading: Readonly<Record<string, Readonly<Record<string, LoadingRule>>>>
  export default loading
}
