import typescript from '@rollup/plugin-typescript'

export function inlineConstEnums(): ReturnType<typeof typescript> {
  return typescript({
    tsconfig: './tsconfig.app.json',
    // 这两个入口使用第三方声明中的 const enum，需要 TypeScript 内联。
    include: [
      'src/components/XPlayer/hooks/playerCore/useAvPlayerCore.ts',
      'src/utils/clipper/demuxerTsNew.ts',
      '**/*.d.ts',
    ],
  })
}
