import type { BusinessToolContext } from './definition.ts'
import { z } from 'zod'
import { create, defineTool, readOnly, remove, update } from './definition.ts'
import { bit, id, json, nonemptyText, nonnegativeInteger, pagination, positiveInteger, searchWindowCheck, sorting, withinSearchWindow } from './schemas.ts'

const label = z.strictObject({
  name: nonemptyText,
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional().describe('Hex color, or #000000 to use no color'),
})

export function tagTools(context: BusinessToolContext) {
  return [
    defineTool({
      name: 'labels_list',
      description: 'List labels defined on the context.drive.',
      ...readOnly,
      inputSchema: z.strictObject({
        ...pagination,
        sort: z.enum(['create_time', 'update_time', 'sort']).optional(),
        order: z.enum(['asc', 'desc']).optional(),
      }),
      run: input => context.drive.tag.getLabels(input),
    }),
    defineTool({
      name: 'labels_search',
      description: 'Search labels by name.',
      ...readOnly,
      inputSchema: z.strictObject({ ...pagination, keyword: nonemptyText }),
      run: input => context.drive.tag.searchLabels(input),
    }),
    defineTool({
      name: 'labels_create',
      description: 'Create one or more labels.',
      ...create,
      inputSchema: z.strictObject({ labels: z.array(label).nonempty() }),
      run: ({ labels }) => context.drive.tag.addLabels(labels),
    }),
    defineTool({
      name: 'labels_edit',
      description: 'Rename a label and optionally set its color.',
      ...update,
      inputSchema: label.extend({ id }),
      run: input => context.drive.tag.editLabel(input),
    }),
    defineTool({
      name: 'labels_delete',
      description: 'Delete a label by ID.',
      ...remove,
      inputSchema: z.strictObject({ id }),
      run: input => context.drive.tag.deleteLabel(input),
    }),
    defineTool({
      name: 'files_set_labels',
      description: 'Replace all labels on a file with the supplied labels. An empty list clears them.',
      ...update,
      destructive: true,
      inputSchema: z.strictObject({ fileId: id, labelIds: z.array(id) }),
      run: ({ fileId, labelIds }) => context.drive.tag.setFileLabels(fileId, labelIds),
    }),
    defineTool({
      name: 'files_clear_labels',
      description: 'Remove all labels from a file.',
      ...remove,
      idempotent: true,
      inputSchema: z.strictObject({ fileId: id }),
      run: ({ fileId }) => context.drive.tag.clearFileLabels(fileId),
    }),
    defineTool({
      name: 'labels_set_order',
      description: 'Save the listing order for the files under a label.',
      ...update,
      inputSchema: z.strictObject({ file_id: id.describe('Label ID'), user_order: nonemptyText, user_asc: bit, fc_mix: bit.optional() }),
      run: input => context.drive.tag.setLabelOrder(input),
    }),
    defineTool({
      name: 'labels_files',
      description: 'List files matching every selected label.',
      ...readOnly,
      inputSchema: z.strictObject({
        ...pagination,
        o: sorting.o,
        asc: sorting.asc,
        file_label: z.string().regex(/^\d+(?:,\d+)*$/).describe('Comma-separated label IDs, matched together'),
        cid: id.optional(),
        aid: positiveInteger.optional(),
        show_dir: bit.optional(),
        count_folders: bit.optional(),
        suffix: nonemptyText.optional(),
        type: nonnegativeInteger.optional(),
        source: z.string().optional(),
        format: json.optional(),
      }).refine(withinSearchWindow, searchWindowCheck),
      run: input => context.drive.tag.getFilesByLabel(input),
    }),
  ]
}
