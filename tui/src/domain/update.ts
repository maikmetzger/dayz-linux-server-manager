// "Update manager": pull a newer manager image while the UI runs, then hand a
// restart to the launcher (exit code RESTART_EXIT_CODE). The launcher replaces
// its own files and prepares the server image from the new sources on that start.
import type { ProcessRunner } from "./process"

/** Exit code that asks the launcher to update itself and start the manager again. */
export const RESTART_EXIT_CODE = 75

/** The published image this manager runs from, null for a build from a git checkout. */
export function releaseImage(env: Record<string, string | undefined> = process.env): string | null {
  if (env.DAYZ_RELEASE !== "1") return null
  return env.DAYZ_MANAGER_IMAGE?.trim() || null
}

export interface UpdateResult {
  /** docker pull succeeded */
  ok: boolean
  /** the image id changed: a restart runs the new version */
  changed: boolean
}

export class ManagerUpdate {
  constructor(private runner: ProcessRunner, readonly image: string, private dockerBin = "docker") {}

  /** Local id of the image, empty when it is missing. */
  async imageId(): Promise<string> {
    const res = await this.runner.run([this.dockerBin, "image", "inspect", "-f", "{{.Id}}", this.image])
    return res.code === 0 ? res.stdout.trim() : ""
  }

  async pull(onLine: (line: string) => void): Promise<UpdateResult> {
    const before = await this.imageId()
    onLine(`$ docker pull ${this.image}`)
    const res = await this.runner.run([this.dockerBin, "pull", this.image], { onLine })
    if (res.code !== 0) return { ok: false, changed: false }
    const after = await this.imageId()
    return { ok: true, changed: after !== "" && after !== before }
  }
}
