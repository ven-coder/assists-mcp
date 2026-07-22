/**
 * 节点字段常量与递归字段过滤（对齐 ais-node-view export-nodes）
 */

/** 可筛选的节点字段（与 node-view EXPORT_FIELDS / AssistsCore.NodeTree 一致） */
export const NODE_FIELD_KEYS = [
  'className',
  'packageName',
  'viewId',
  'text',
  'des',
  'hintText',
  'drawingOrder',
  'isClickable',
  'isLongClickable',
  'isFocusable',
  'isFocused',
  'isScrollable',
  'isCheckable',
  'isChecked',
  'isSelected',
  'isEnabled',
  'isPassword',
  'isVisibleToUser',
  'boundsInScreen',
  'children',
] as const

export type NodeFieldKey = (typeof NODE_FIELD_KEYS)[number]

export type NodeTree = {
  [key: string]: unknown
  children?: NodeTree[]
}

/**
 * 按所选字段过滤单个节点（不含 children）
 */
export function pickNodeFields(
  node: NodeTree,
  selectedFields: ReadonlySet<string> | readonly string[],
): Record<string, unknown> {
  const fieldSet =
    selectedFields instanceof Set ? selectedFields : new Set(selectedFields)
  const out: Record<string, unknown> = {}
  for (const key of fieldSet) {
    if (key === 'children') continue
    if (Object.prototype.hasOwnProperty.call(node, key)) {
      out[key] = node[key]
    }
  }
  return out
}

/**
 * 递归按字段裁剪整棵节点树。
 * - 未传 fields：原样返回
 * - 含 children：保留嵌套并递归过滤子节点
 * - 不含 children：仅返回过滤后的根节点，不含后代
 */
export function filterNodeTree(
  root: NodeTree | null | undefined,
  fields?: readonly string[] | null,
): NodeTree | null {
  if (root == null) return null
  if (!fields || fields.length === 0) {
    return root
  }

  const fieldSet = new Set(fields)
  const includeChildren = fieldSet.has('children')

  const walk = (node: NodeTree): NodeTree => {
    const out = pickNodeFields(node, fieldSet) as NodeTree
    if (includeChildren) {
      const kids = Array.isArray(node.children) ? node.children : []
      out.children = kids.map(walk)
    }
    return out
  }

  return walk(root)
}
