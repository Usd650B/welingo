import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const ext = path.extname(specifier);
      if (!ext) {
        const candidate = path.resolve(parentDir, `${specifier}.ts`);
        if (existsSync(candidate)) {
          return nextResolve(pathToFileURL(candidate).href, context);
        }
      } else if (ext === ".js") {
        const jsPath = path.resolve(parentDir, specifier);
        const tsCandidate = path.resolve(
          parentDir,
          `${specifier.slice(0, -3)}.ts`
        );
        if (!existsSync(jsPath) && existsSync(tsCandidate)) {
          return nextResolve(pathToFileURL(tsCandidate).href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
