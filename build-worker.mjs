import { readFileSync, unlinkSync, writeFileSync } from "node:fs";

const worker = new URL("./desearch.plug.js", import.meta.url);
const sourceMap = new URL("./desearch.plug.js.map", import.meta.url);
const projectLicense = new URL("./LICENSE", import.meta.url);
const sdkLicense = new URL("./node_modules/@silverbulletmd/silverbullet/LICENSE.md", import.meta.url);

const projectNotice = readFileSync(projectLicense, "utf8").trim();
const sdkNotice = readFileSync(sdkLicense, "utf8").trim();
const code = readFileSync(worker, "utf8").replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n");
writeFileSync(worker, `/*\n${projectNotice}\n*/\n/*\n${sdkNotice}\n*/\n${code}`);
unlinkSync(sourceMap);
