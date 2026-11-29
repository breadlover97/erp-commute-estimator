import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";

// Download only the explicitly reviewed source versions. Advancing a source URL
// or verifiedOn requires reviewing LTA's release, PDF and calendar together.
const manifestUrl = new URL("../data/sources.json", import.meta.url);
const manifest = JSON.parse(await readFile(manifestUrl, "utf8"));
const rawSources = Object.entries(manifest.sources).filter(([, source]) => source.file);
const downloads = await Promise.all(rawSources.map(async ([key, source]) => {
  const response = await fetch(source.url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${key}: download failed (${response.status})`);
  const bytes = Buffer.alloc(source.bytes);
  let offset = 0;
  for await (const chunk of response.body) {
    if (chunk.length > bytes.length - offset) throw new Error(`${key}: download exceeds the reviewed size`);
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== bytes.length) throw new Error(`${key}: incomplete download, expected ${bytes.length} bytes`);
  const header = bytes.subarray(0, 120).toString();
  const expected = source.file.endsWith(".pdf") ? "%PDF-" : source.file.endsWith(".zip") ? "PK" : "<?xml";
  if (!header.startsWith(expected)) throw new Error(`${key}: expected ${expected} file, received unexpected content`);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== source.sha256) {
    throw new Error(`${key}: source changed since verification; review the new source before updating sources.json`);
  }
  return { source, bytes };
}));
for (const { source, bytes } of downloads) {
  await writeFile(new URL(`../data/${source.file}`, import.meta.url), bytes);
  console.log(`Verified and saved data/${source.file}`);
}
console.log("Run .venv-data/bin/python scripts/build-data.py and npm run validate:data.");
