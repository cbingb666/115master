import type { BusinessTool, BusinessToolContext } from './definition.ts'
import { z } from 'zod'
import { create, defineTool, readOnly } from './definition.ts'
import { fileTools } from './files.ts'
import { mediaTools } from './media.ts'
import { offlineTools } from './offline.ts'
import { empty, id, nonemptyText } from './schemas.ts'
import { tagTools } from './tags.ts'

export type { BusinessTool, BusinessToolContext, UploadInput } from './definition.ts'

export function createBusinessTools(context: BusinessToolContext): BusinessTool[] {
  return [
    ...fileTools(context),
    ...mediaTools(context),
    ...offlineTools(context),
    ...tagTools(context),
    defineTool({
      name: 'user_info',
      description: 'Get profile and membership information for the current 115 account.',
      ...readOnly,
      inputSchema: empty,
      run: () => context.drive.user.getUserAq(),
    }),
    defineTool({
      name: 'user_security_key_status',
      description: 'Check whether a security key is set and which version is active.',
      ...readOnly,
      inputSchema: empty,
      run: () => context.drive.user.getSecurityKeyStatus(),
    }),
    defineTool({
      name: 'files_upload',
      description: 'Upload a local file to the drive. Supply a resumeId from an interrupted upload to continue it.',
      ...create,
      inputSchema: z.strictObject({
        path: nonemptyText.describe('Local file path on the machine running the MCP server'),
        cid: id.default('0').describe('Destination directory ID, or 0 for the root'),
        resumeId: nonemptyText.optional().describe('Resume identifier issued by the MCP server'),
      }),
      run: (input, signal) => context.upload(input, signal),
    }),
  ]
}
