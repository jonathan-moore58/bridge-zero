import { accountIdOf } from "./account.ts";
import { hexToBytes } from "../../lib/hex.ts";
const utf = (text: string) => new TextEncoder().encode(text);

export async function verifyRaw(address: string, text: string, signature: string) {
  const [{ ed25519 }, sr] = await Promise.all([import("@noble/curves/ed25519"), import("@scure/sr25519")]);
  const key = accountIdOf(address)?.id;
  if (!key) return false;
  const raw = hexToBytes(signature);
  if (raw.length !== 64 && raw.length !== 65) return false;
  const kind = raw.length === 65 ? raw[0] : undefined;
  const sig = raw.slice(-64);
  // Extension signRaw may use the common Substrate byte wrapper and MultiSignature tag.
  return [utf(text), utf("<Bytes>" + text + "</Bytes>")].some((payload) => {
    if (kind === undefined || kind === 0) {
      try {
        if (ed25519.verify(sig, payload, key, { zip215: false })) return true;
      } catch {}
    }
    if (kind === undefined || kind === 1) {
      try {
        if (sr.verify(payload, sig, key)) return true;
      } catch {}
    }
    return false;
  });
}
