import type { Plugin } from "vite";
import { assertProductionInput } from "./production-boundary.ts";

export function productionInputs(): Plugin {
  let root: string | null = null;
  return {
    name: "production-inputs",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    moduleParsed(info) {
      assertProductionInput(info.id, root);
    },
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk") {
          for (const input of Object.keys(output.modules))
            assertProductionInput(input, root);
        }
      }
    },
  };
}
