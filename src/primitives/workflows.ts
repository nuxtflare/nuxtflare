import { addServerImports, addTemplate } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, WorkflowsOptions } from "../types"
import { findWorkflowFiles } from "../utils/workflows"

export async function setupWorkflows(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const isEnabled = Boolean(options.workflows)

  // 1. Auto-discover workflow files if enabled or server/workflows/ exists
  const workflowsConfig = (
    typeof options.workflows === "object" ? options.workflows : {}
  ) as WorkflowsOptions
  const workflowsDir = workflowsConfig.dir || "server/workflows"

  const getWorkflowList = () =>
    findWorkflowFiles(
      nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }],
      workflowsDir,
    )

  const discovered = getWorkflowList()
  const shouldActivate = isEnabled || discovered.length > 0

  if (!shouldActivate) {
    return
  }

  // 2. Generate a Nitro plugin that imports all workflow definition files on boot
  if (discovered.length > 0) {
    const template = addTemplate({
      filename: "flare/workflows-registry.ts",
      write: true,
      getContents: () => {
        const files = getWorkflowList()
        const imports = files
          .map((wf, idx) => `import * as wf_${idx} from "${wf.importPath.replace(/\\/g, "/")}";`)
          .join("\n")
        const registrations = files
          .map((wf, idx) => `  (wf_${idx}.default || wf_${idx});`)
          .join("\n")

        return `${imports}\n\nexport default function () {\n${registrations}\n}\n`
      },
    })

    nuxt.options.alias["#flare/workflows-registry"] = template.dst
  }

  // 3. Register auto-imports
  addServerImports([
    {
      name: "defineWorkflow",
      from: resolver.resolve("./runtime/server/utils/workflows"),
    },
    {
      name: "useWorkflow",
      from: resolver.resolve("./runtime/server/utils/workflows"),
    },
    {
      name: "createWorkflowClient",
      from: resolver.resolve("./runtime/server/utils/workflows"),
    },
    {
      name: "getWorkflowBinding",
      from: resolver.resolve("./runtime/server/utils/workflows"),
    },
  ])

  logger.info(`[flare] Cloudflare Workflows enabled (${discovered.length} workflow(s) detected)`)
}
