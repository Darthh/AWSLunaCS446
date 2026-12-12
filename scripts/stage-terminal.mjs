// Copies the terminal website into a fresh build folder for deploy.ps1
import { cp } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.argv[2]) throw new Error("Provide an empty build directory.");
const source = fileURLToPath(new URL("../terminal/", import.meta.url));
// Skip installed packages, old build output, local tool folders and any secret env files
const ignored = new Set(["node_modules", ".git", ".next", ".open-next", ".sst", ".claude", ".codex"]);
await cp(source, resolve(process.argv[2]), {
  recursive: true, force: false, errorOnExist: true,
  filter: (path) => {
    const name = basename(path);
    return !ignored.has(name) && !name.startsWith(".env") && !name.endsWith(".local.json");
  },
});
