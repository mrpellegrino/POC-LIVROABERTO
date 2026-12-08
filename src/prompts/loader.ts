import fs from 'node:fs'
import path from 'node:path'

const promptCache = new Map<string, string>()

export type PromptVariables = Record<string, string | number>

export function resolvePromptPath(relativePath: string, cwd = process.cwd()): string {
  const promptsRoot = path.resolve(cwd, 'prompts')
  const normalizedRelativePath = relativePath.replace(/^[/\\]+/, '')
  const resolved = path.resolve(promptsRoot, normalizedRelativePath)

  if (!resolved.startsWith(`${promptsRoot}${path.sep}`)) {
    throw new Error(`Caminho de prompt invalido: "${relativePath}".`)
  }

  return resolved
}

export function loadPromptFile(relativePath: string, cwd = process.cwd()): string {
  const resolvedPath = resolvePromptPath(relativePath, cwd)
  const shouldCache = process.env.NODE_ENV === 'production'

  if (shouldCache) {
    const cached = promptCache.get(resolvedPath)
    if (cached !== undefined) return cached
  }

  const rawContent = fs.readFileSync(resolvedPath, 'utf8')
  const normalized = rawContent.replace(/\r\n/g, '\n').trim()

  if (shouldCache) {
    promptCache.set(resolvedPath, normalized)
  }

  return normalized
}

export function renderPromptTemplate(template: string, variables: PromptVariables): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(variables, key)) {
      throw new Error(`Variavel de prompt ausente: "{{${key}}}".`)
    }
    return String(variables[key])
  })
}

export function loadAndRenderPrompt(
  relativePath: string,
  variables: PromptVariables,
  cwd = process.cwd(),
): string {
  const template = loadPromptFile(relativePath, cwd)
  return renderPromptTemplate(template, variables)
}

export function parseMarkdownSections(markdown: string): Record<string, string> {
  const sections: Record<string, string> = {}
  let currentKey: string | null = null
  let currentLines: string[] = []

  const flush = () => {
    if (!currentKey) return
    const body = currentLines.join('\n').trim()
    if (body) {
      sections[currentKey] = body
    }
  }

  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const headingMatch = line.match(/^##\s+(.+?)\s*$/)
    if (headingMatch) {
      flush()
      currentKey = headingMatch[1].trim()
      currentLines = []
      continue
    }

    if (currentKey !== null) {
      currentLines.push(line)
    }
  }

  flush()
  return sections
}

export function clearPromptCache(): void {
  promptCache.clear()
}
