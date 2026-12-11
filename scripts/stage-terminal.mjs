import { cp } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.argv[2]) throw new Error("Provide an empty build directory.");
const source = fileURLToPath(new URL("../terminal/", import.meta.url));
const ignored = new Set(["node_modules", ".git", ".next", ".open-next", ".sst", ".claude", ".codex"]);
await cp(source, resolve(process.argv[2]), {
  recursive: true, force: false, errorOnExist: true,
  filter: (path) => {
    const name = basename(path);
    return !ignored.has(name) && !name.startsWith(".env") && !name.endsWith(".local.json");
  },
});
