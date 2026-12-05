import { readFileSync } from "node:fs";
import ts from "typescript";

function transpile(sourcePath: string): string {
  const result = ts.transpileModule(readFileSync(sourcePath, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2024,
      module: ts.ModuleKind.ESNext,
      sourceMap: false,
    },
    fileName: sourcePath,
  });
  return result.outputText.replace(/\nexport \{\};\s*$/u, "\n");
}

type MiddlewareResponse = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body: string): void;
};

type MiddlewareServer = {
  middlewares: {
    use(
      route: string,
      handler: (request: unknown, response: MiddlewareResponse) => void,
    ): void;
  };
};

type BundleContext = {
  emitFile(file: { type: "asset"; fileName: string; source: string }): unknown;
};

export function serviceWorkerOutput(sourcePath: string) {
  return {
    name: "service-worker-output",
    configureServer(server: MiddlewareServer) {
      server.middlewares.use("/service-worker.js", (_request, response) => {
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/javascript; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.end(transpile(sourcePath));
      });
    },
    generateBundle(this: BundleContext) {
      this.emitFile({
        type: "asset",
        fileName: "service-worker.js",
        source: transpile(sourcePath),
      });
    },
  };
}
