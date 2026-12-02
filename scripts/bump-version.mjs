#!/usr/bin/env node
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const SEMVER_RE =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

async function writeJson(filePath, data) {
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

async function main() {
  const nextVersion = (process.argv[2] ?? "").replace(/^v/, "").trim();
  if (!SEMVER_RE.test(nextVersion)) {
    throw new Error(
      `Usage: node scripts/bump-version.mjs <semver> (got "${process.argv[2] ?? ""}")`,
    );
  }

  const manifestSpecs = [
    { relPath: "package.json", updateSharedDep: false },
    { relPath: "packages/shared/package.json", updateSharedDep: false },
    { relPath: "packages/server/package.json", updateSharedDep: true },
    { relPath: "packages/ui/package.json", updateSharedDep: true },
  ];

  const updated = [];
  for (const spec of manifestSpecs) {
    const fullPath = path.join(REPO_ROOT, spec.relPath);
    const pkg = await readJson(fullPath);
    pkg.version = nextVersion;
    if (
      spec.updateSharedDep &&
      pkg.dependencies &&
      "@redlinify/shared" in pkg.dependencies
    ) {
      pkg.dependencies["@redlinify/shared"] = nextVersion;
    }
    await writeJson(fullPath, pkg);
    updated.push(spec.relPath);
  }

  const lockRelPath = "package-lock.json";
  const lockPath = path.join(REPO_ROOT, lockRelPath);
  const lock = await readJson(lockPath);
  lock.version = nextVersion;
  if (!lock.packages || typeof lock.packages !== "object") {
    throw new Error("Unexpected package-lock.json structure: missing packages");
  }
  for (const wsKey of ["", "packages/shared", "packages/server", "packages/ui"]) {
    const entry = lock.packages[wsKey];
    if (!entry) {
      throw new Error(`Missing workspace "${wsKey}" in package-lock.json`);
    }
    entry.version = nextVersion;
    if (entry.dependencies && "@redlinify/shared" in entry.dependencies) {
      entry.dependencies["@redlinify/shared"] = nextVersion;
    }
  }
  await writeJson(lockPath, lock);
  updated.push(lockRelPath);

  const serverRelPath = "server.json";
  const serverPath = path.join(REPO_ROOT, serverRelPath);
  const serverManifest = await readJson(serverPath);
  serverManifest.version = nextVersion;
  if (Array.isArray(serverManifest.packages)) {
    for (const pkg of serverManifest.packages) {
      if (pkg.registryType === "npm" && pkg.identifier === "redlinify") {
        pkg.version = nextVersion;
      }
    }
  }
  await writeJson(serverPath, serverManifest);
  updated.push(serverRelPath);

  process.stdout.write(
    `Updated Redlinify version to ${nextVersion} across ${updated.length} files:\n${updated.map((p) => `- ${p}`).join("\n")}\n`,
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
