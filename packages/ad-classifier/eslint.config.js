import { baseConfig } from '@115master/eslint-config'

export default baseConfig.append({ ignores: ['.local/**', '.venv/**'] })
