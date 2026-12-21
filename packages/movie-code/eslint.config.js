import { baseConfig, MOVIE_CODE_ZERO_DEP_PATTERNS } from '@115master/eslint-config'

export default baseConfig.append({
  name: 'movie-code/zero-dependencies',
  files: ['src/**/*.?([cm])[jt]s?(x)'],
  ignores: [
    '**/*.test.*',
    '**/*.spec.*',
    '**/__tests__/**',
    '**/*.d.?([cm])ts',
  ],
  rules: {
    'no-restricted-imports': ['error', {
      patterns: MOVIE_CODE_ZERO_DEP_PATTERNS,
    }],
  },
})
