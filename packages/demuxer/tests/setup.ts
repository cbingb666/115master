import { vi } from 'vitest'

// The 2.4.1 reference build reads the worker global at import time.
vi.stubGlobal('self', globalThis)
