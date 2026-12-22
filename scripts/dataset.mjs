import { unzipSync } from "fflate";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
const url =
  "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip";
const archive = process.argv[2]
  ? await readFile(process.argv[2])
  : await (async () => {
      const res = await fetch(url, { signal: AbortSignal.timeout(45000) });
      if (!res.ok) throw Error("Dataset download failed, HTTP " + res.status);
      return Buffer.from(await res.arrayBuffer());
    })();
if (
  createHash("sha256").update(archive).digest("hex") !==
  "c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f"
)
  throw Error(
    "Unrecognized competition archive. Verify the source before updating the checksum.",
  );
const entries = unzipSync(archive);
const dir = process.env.TWIGGY_DATA || "twiggy_genie_v1";
await mkdir(dir, { recursive: true });
for (const file of ["restaurants.json", "dishes.json", "intents.json"]) {
  const data = entries["twiggy_genie_v1/" + file];
  const path = join(dir, file);
  try {
    await writeFile(path, data, { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST" || !(await readFile(path)).equals(data)) throw e;
  }
}
console.log("Verified official catalogue and intents.");
