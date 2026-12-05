import type { Plugin } from "vite";
import { assertProductionInput } from "./production-boundary.ts";

export function productionInputs(): Plugin {
  return {
    name: "production-inputs",
    apply: "build",
    moduleParsed(info) {
      assertProductionInput(info.id);
    },
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk") {
          for (const input of Object.keys(output.modules))
            assertProductionInput(input);
        }
      }
    },
  };
}
