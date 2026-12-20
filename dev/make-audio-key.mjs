// Makes audio-key.txt in the project folder: the secret PocketBase uses to talk to the audiobook listener (audio/server.mjs).
// Usage: node dev/make-ocr-key.mjs   (run it on the server computer, once)
import { existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "audio-key.txt");
if (existsSync(file)) {
  console.log("audio-key.txt already exists, leaving it as it is.");
} else {
  writeFileSync(file, randomBytes(32).toString("hex") + "\n");
  console.log("Made audio-key.txt.");
}
