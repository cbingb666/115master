import process from 'node:process'
import { RequestControl } from '../requestControl.ts'

async function main() {
  const control = new RequestControl(process.argv[2])
  process.send?.('waiting')
  const permit = await control.acquire({ lane: 'business', write: false })
  process.send?.('acquired')
  const command = await new Promise<unknown>(resolve => process.once('message', resolve))
  await permit.complete({ kind: command === 'rate' ? 'rate' : 'success' })
  process.disconnect?.()
}

void main()
