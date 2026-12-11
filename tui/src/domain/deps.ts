// Dependency and load order checks of the Mod Manager, same rules and
// messages as check_mod_dependencies / check_reverse_dependencies in lib/mods.sh.

type Rule = { dependent: string; required: string; requiredName: string }

const CF = "1559212036"
const DABS = "2411613529"
const EXPANSION_CORE = "2116151222"

// DEPENDENCY_RULES in lib/mods.sh
export const DEPENDENCY_RULES: Rule[] = [
  ...["1564026768", "1708571078", DABS, EXPANSION_CORE, "2275832136"]
    .map((dependent) => ({ dependent, required: CF, requiredName: "CF" })),
  ...[EXPANSION_CORE, "2275832136"]
    .map((dependent) => ({ dependent, required: DABS, requiredName: "Dabs Framework" })),
  ...["2116157322", "2116177301", "2116153160", "2116176696", "2116166431", "2116161408", "2116155694"]
    .map((dependent) => ({ dependent, required: EXPANSION_CORE, requiredName: "Expansion-Core" })),
]

/** "dependencies" of workshop_rules.json: mod ID -> IDs it needs above itself. */
export type RulesDependencies = Record<string, string[]>

export function parseRulesDependencies(json: string): RulesDependencies {
  try {
    const deps = JSON.parse(json)?.dependencies
    return deps && typeof deps === "object" ? deps : {}
  } catch {
    return {}
  }
}

/** Warning for one enabled mod, empty when fine. enabledIds is the load order. */
export function dependencyWarning(id: string, enabledIds: string[], rules: RulesDependencies = {}): string {
  const mine = enabledIds.indexOf(id)
  if (mine < 0) return ""
  for (const rule of DEPENDENCY_RULES) {
    if (rule.dependent !== id) continue
    const required = enabledIds.indexOf(rule.required)
    if (required < 0) return `Missing dependency: ${rule.requiredName} (${rule.required})`
    if (required > mine) return `Wrong Order! Must be below ${rule.requiredName}`
  }
  for (const dep of rules[id] ?? []) {
    // last occurrence, like the loop in check_mod_load_order
    const depIndex = enabledIds.lastIndexOf(dep)
    if (depIndex < 0) return `Missing: ${dep}`
    if (enabledIds.lastIndexOf(id) < depIndex) return `Order: ${dep} must be ABOVE`
  }
  return ""
}

/** ID of an enabled mod that needs `id`; null when removing it is safe. */
export function reverseDependency(id: string, enabledIds: string[]): string | null {
  for (const rule of DEPENDENCY_RULES) {
    if (rule.required === id && enabledIds.includes(rule.dependent)) return rule.dependent
  }
  return null
}
