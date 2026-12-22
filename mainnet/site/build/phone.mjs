import { rolldown } from "rolldown";
import { createHash } from "node:crypto";

export async function phoneBundle() {
  const bundle = await rolldown({ input: "build/ibridge/phone.ts", platform: "node", treeshake: true });
  try {
    const { output } = await bundle.generate({ format: "esm", codeSplitting: false });
    if (output.length !== 1 || output[0].type !== "chunk") throw Error("Expected a self-contained phone helper");
    const source = output[0].code;
    const digest = createHash("sha256").update(source).digest("hex");
    return { source, digest, fileName: "unpaid/phone-" + digest.slice(0, 12) + ".mjs" };
  } finally {
    await bundle.close();
  }
}
