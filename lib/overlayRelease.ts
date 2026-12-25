import { readFileSync } from "node:fs";
import { join } from "node:path";

let release: string | undefined;

export function getOverlayRelease() {
  if (process.env.NODE_ENV !== "production") return undefined;
  try {
    return release ??= readFileSync(join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    return undefined;
  }
}
