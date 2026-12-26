/**
 * What a file's text declares and where a name is used, read from its syntax tree
 * (Phase 4 §6.5.2). It knows structure, not types: two things with one name look the same.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { Node, Tree } from '@vscode/tree-sitter-wasm'
import type { TreeSitterGrammarId } from './grammars'
import {
  classifySymbol,
  isClassFieldDeclarator,
  resolveDeclarationNode,
  type SymbolKind
} from './kinds'
import {
  collectSymbolCaptures,
  isOverloadSignature,
  nodeToSite,
  withParsedTree,
  type LoadedGrammar,
  type SymbolDefinitionSite
} from './runtime'

/** A place in a file, as 1-based lines and columns. */
export type Site = SymbolDefinitionSite

/** One line of a file's outline: a name, what it is, and its whole declaration. */
export type OutlineItem = Site & { name: string; kind: SymbolKind; range: Site }

const MAX_SYMBOLS = 500
const MAX_REFERENCES_PER_FILE = 200

const COMMENT_OR_STRING_NODE =
  /(?:^|_)(?:comment|string|string_fragment|string_content|template_string|raw_string|interpreted_string|char_literal|character_literal|text_block|heredoc|regex|encapsed_string)/i
const INTERPOLATION_NODE =
  /interpolation|template_substitution|embedded|simple_expansion|^expansion$|^variable_name$/i
const IDENTIFIER_NODE_PATTERN = /(?:^|_)(?:identifier|name|constant|word|label|self|super)$/i
const NON_SYMBOL_LITERAL_TYPES = new Set(
  'true false null undefined none nil this self super predefined_type primitive_type builtin_type'.split(
    ' '
  )
)

/** The names a file declares, for Go to Symbol. */
export function outline(grammarId: TreeSitterGrammarId, text: string): Promise<OutlineItem[]> {
  return withParsedTree(grammarId, text, outlineOf, [])
}

/** The outline of a parsed file. Fields only fill the room other names leave. */
function outlineOf(tree: Tree, grammar: LoadedGrammar): OutlineItem[] {
  const seen = new Set<number>()
  const items: OutlineItem[] = []
  const fields: OutlineItem[] = []
  for (const { name: capture, node } of grammar.query.captures(tree.rootNode)) {
    if ((capture !== 'name' && capture !== 'outline_name') || seen.has(node.startIndex)) {
      continue
    }
    const decl = resolveDeclarationNode(node)
    const field = isClassFieldDeclarator(decl)
    const minor = field || decl.type === 'variable_assignment'
    if (!node.text || (!minor && !inOutline(decl))) {
      continue
    }
    seen.add(node.startIndex)
    ;(minor ? fields : items).push({
      ...nodeToSite(node),
      name: node.text,
      kind: field ? 'property' : classifySymbol(decl),
      range: nodeToSite(decl)
    })
  }
  return [
    ...items.slice(0, MAX_SYMBOLS),
    ...fields.slice(0, Math.max(0, MAX_SYMBOLS - items.length))
  ].sort((a, b) => a.line - b.line || a.column - b.column)
}

/** Where a name could be defined, seen from one place in a file. */
export type LocalDefinitions = {
  /** Definitions the place can see: the innermost scope's, else the file's own. */
  near: Site[]
  /** Those inside functions the place is not in. */
  far: Site[]
  /** The import statements that name it, as written. */
  imports: string[]
  /** Whether the place itself is in an import statement. */
  onImport: boolean
}

const NOTHING: LocalDefinitions = { near: [], far: [], imports: [], onImport: false }

/** The definitions of `name` in a file, as seen from a 1-based `line`. */
export function localDefinitions(
  grammarId: TreeSitterGrammarId,
  text: string,
  name: string,
  line: number
): Promise<LocalDefinitions> {
  return withParsedTree(
    grammarId,
    text,
    (tree, grammar) => {
      const found = collectSymbolCaptures(tree, grammar, name)
      if (!found) {
        return NOTHING
      }
      const holds = (n: Node) => n.startPosition.row < line && n.endPosition.row >= line - 1
      let near: Site[] = []
      const far: Site[] = []
      let size = Infinity
      for (const node of found.definitionNodes) {
        const scope = functionAround(resolveDeclarationNode(node))
        if (scope && !holds(scope)) {
          far.push(nodeToSite(node))
          continue
        }
        // The smallest function around the place wins, as an inner name hides an outer one.
        const width = scope ? scope.endIndex - scope.startIndex : Number.MAX_SAFE_INTEGER
        if (width < size) {
          near = []
          size = width
        }
        if (width === size) {
          near.push(nodeToSite(node))
        }
      }
      const word = new RegExp(`(?<![$\\w])${name.replace(/[$]/g, '\\$&')}(?![$\\w])`)
      return {
        near,
        far,
        imports: found.importNodes.map((n) => n.text).filter((t) => word.test(t)),
        onImport: found.importNodes.some(holds)
      }
    },
    NOTHING
  )
}

/** The function a declaration is inside, or null at a file's or class's level. */
function functionAround(decl: Node): Node | null {
  for (let n = decl.parent; n; n = n.parent) {
    if (
      /function|method|arrow|lambda|closure|constructor/.test(n.type) &&
      !/signature/.test(n.type)
    ) {
      return n
    }
  }
  return null
}

/** Where `name` is written in code, comments and strings left out. */
export async function occurrences(
  grammarId: TreeSitterGrammarId,
  text: string,
  name: string
): Promise<Site[]> {
  if (!name || !text.includes(name)) {
    return []
  }
  return withParsedTree(
    grammarId,
    text,
    (tree) => collectIdentifierOccurrencesInTree(tree.rootNode, grammarId, text, name),
    []
  )
}

/** Scans an already-parsed tree-sitter root for whole-word code identifier occurrences of `symbolName`. */
function collectIdentifierOccurrencesInTree(
  rootNode: Node,
  grammarId: TreeSitterGrammarId,
  sourceText: string,
  symbolName: string
): SymbolDefinitionSite[] {
  const escaped = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const wordPattern =
    (grammarId === 'php' || grammarId === 'bash') && !symbolName.startsWith('$')
      ? new RegExp(`(?:(?<![$\\w])|(?<=\\$))${escaped}(?![$\\w])`, 'g')
      : new RegExp(`(?<![$\\w])${escaped}(?![$\\w])`, 'g')
  const lines = sourceText.split(/\r?\n/)
  const hits: SymbolDefinitionSite[] = []
  for (let row = 0; row < lines.length; row += 1) {
    const lineText = lines[row]!
    if (!lineText.includes(symbolName)) {
      continue
    }
    for (const match of lineText.matchAll(wordPattern)) {
      const col = match.index ?? 0
      const probeCol = grammarId === 'php' && symbolName.startsWith('$') ? col + 1 : col
      const node = unwrapIdentifierToken(rootNode.descendantForPosition({ row, column: probeCol }))
      if (!node || !isReferenceIdentifierNode(node)) {
        continue
      }
      hits.push({
        line: row + 1,
        column: col + 1,
        endLine: row + 1,
        endColumn: col + symbolName.length + 1
      })
      if (hits.length >= MAX_REFERENCES_PER_FILE) {
        return hits
      }
    }
  }
  return hits
}

/** Maps PHP's unnamed `$` sigil token to its parent `variable_name` node so `$foo` is treated as an identifier. */
function unwrapIdentifierToken(node: Node | null): Node | null {
  if (node && !node.isNamed && node.type === '$' && node.parent?.type === 'variable_name') {
    return node.parent
  }
  return node
}

/** Whether a node is a name in code, not a keyword, comment or string. */
function isReferenceIdentifierNode(node: Node): boolean {
  if (!node.isNamed || NON_SYMBOL_LITERAL_TYPES.has(node.type)) {
    return false
  }
  if (!IDENTIFIER_NODE_PATTERN.test(node.type)) {
    return false
  }
  return !isInsideCommentOrString(node)
}

/** Whether a node is in a comment or string, but not in code embedded in one. */
function isInsideCommentOrString(node: Node): boolean {
  let cursor: Node | null = node
  while (cursor) {
    if (INTERPOLATION_NODE.test(cursor.type)) {
      return false
    }
    if (COMMENT_OR_STRING_NODE.test(cursor.type)) {
      return true
    }
    cursor = cursor.parent
  }
  return false
}

/** Excludes function-local `const`/`let` bindings and non-ambient overload signatures from outline while keeping module-level & function bindings. */
function inOutline(decl: Node): boolean {
  if (decl.type !== 'variable_declarator') {
    return !isOverloadSignature(decl)
  }
  const valueType = decl.childForFieldName('value')?.type ?? ''
  if (/function|arrow|class/.test(valueType)) {
    return true
  }
  const statement = decl.parent
  const scopeParent = statement?.parent
  if (!scopeParent) {
    return true
  }
  return (
    scopeParent.type === 'program' ||
    scopeParent.type === 'export_statement' ||
    scopeParent.type === 'module' ||
    scopeParent.type === 'ambient_declaration' ||
    (scopeParent.type === 'statement_block' &&
      (scopeParent.parent?.type === 'internal_module' ||
        scopeParent.parent?.type === 'module' ||
        scopeParent.parent?.type === 'ambient_declaration'))
  )
}
