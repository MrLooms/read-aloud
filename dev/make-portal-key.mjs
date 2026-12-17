// Makes portal-key.txt in the project folder: the secret the school login portal sends to reset a student's password.
// Usage: node dev/make-portal-key.mjs   (run it on the server computer)
import { existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "portal-key.txt");
if (existsSync(file)) {
  console.log("portal-key.txt already exists, leaving it as it is.");
} else {
  writeFileSync(file, randomBytes(32).toString("hex") + "\n");
  console.log("Made portal-key.txt.");
}
