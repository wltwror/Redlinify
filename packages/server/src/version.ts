import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_VERSION_FALLBACK = "0.0.0-dev";

/** Reads `version` from a `package.json`, defaulting to `@redlinify/server`'s package manifest. */
export function readPackageVersion(packageJsonPath?: string): string {
  try {
    const resolvedPath =
      packageJsonPath ??
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../package.json",
      );
    const parsed = JSON.parse(readFileSync(resolvedPath, "utf8")) as {
      version?: unknown;
    };
    return typeof parsed.version === "string" && parsed.version.trim().length > 0
      ? parsed.version.trim()
      : DEFAULT_VERSION_FALLBACK;
  } catch {
    return DEFAULT_VERSION_FALLBACK;
  }
}
