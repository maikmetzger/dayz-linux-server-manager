// A small instance with a mission: serverDZ.cfg, db/types.xml and a few economy files.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

export const MISSION = "dayzOffline.chernarusplus"

const type = (name: string, nominal: number, min: number, cat: string, usages: string[], tiers: string[], flags = "1") => `
    <type name="${name}">
        <nominal>${nominal}</nominal>
        <lifetime>14400</lifetime>
        <restock>0</restock>
        <min>${min}</min>
        <quantmin>-1</quantmin>
        <quantmax>-1</quantmax>
        <cost>100</cost>
        <flags count_in_cargo="0" count_in_hoarder="0" count_in_map="${flags}" count_in_player="0" crafted="0" deloot="0"/>
        <category name="${cat}"/>
${usages.map((u) => `        <usage name="${u}"/>`).join("\n")}
${tiers.map((t) => `        <value name="${t}"/>`).join("\n")}
    </type>`

export const TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<types>${[
  type("AKM", 10, 5, "weapons", ["Military"], ["Tier3", "Tier4"]),
  type("Apple", 80, 40, "food", ["Farm", "Village"], ["Tier1", "Tier2"]),
  type("BakedBeansCan", 120, 60, "food", ["Town", "Village"], ["Tier1"]),
  type("M4A1", 4, 2, "weapons", ["Military"], ["Tier4"]),
  type("Rag", 50, 20, "tools", ["Medic", "Town"], ["Tier1", "Tier2"], "0"),
].join("")}
</types>
`

export async function lootInstance(): Promise<{ dir: string; mission: string; types: string }> {
  const dir = await mkdtemp(join(tmpdir(), "loot-"))
  const mission = join(dir, "data", "serverfiles", "mpmissions", MISSION)
  await mkdir(join(dir, "data", "config"), { recursive: true })
  await mkdir(join(mission, "db"), { recursive: true })
  await writeFile(join(dir, "data", "config", "serverDZ.cfg"),
    `hostname = "x";\nclass Missions\n{\n    class DayZ\n    {\n        template = "${MISSION}";\n    };\n};\n`)
  const types = join(mission, "db", "types.xml")
  await writeFile(types, TYPES_XML)
  await writeFile(join(mission, "db", "globals.xml"), "<variables/>\n")
  await writeFile(join(mission, "db", "events.xml"), "<events/>\n")
  await writeFile(join(mission, "cfgeconomycore.xml"), "<economycore/>\n")
  await writeFile(join(mission, "cfggameplay.json"), "{}\n")
  return { dir, mission, types }
}
