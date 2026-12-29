import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  randomBytes,
} from "node:crypto";
import { message, verifyRelease } from "../src/updates/windows";
import { version } from "../package.json";

export function signingKey(seed: string) {
  const raw = Buffer.from(seed.trim(), "base64");
  if (raw.length !== 32) throw Error("Expected a 32-byte Ed25519 seed");
  const key = createPrivateKey({
    key: Buffer.concat([
      Buffer.from("302e020100300506032b657004220420", "hex"),
      raw,
    ]),
    format: "der",
    type: "pkcs8",
  });
  const pub = createPublicKey(key)
    .export({ type: "spki", format: "der" })
    .subarray(-32)
    .toString("base64");
  return { key, pub };
}
export async function signWindows(
  exe: string,
  output: string,
  seed: string,
  expected: string,
) {
  const { key, pub } = signingKey(seed);
  if (pub !== expected.trim()) throw Error("Signing key mismatch");
  const file = Bun.file(exe);
  const release = {
    tag: "v" + version,
    size: file.size,
    sha256: createHash("sha256")
      .update(await file.bytes())
      .digest("hex"),
  };
  const signed = {
    ...release,
    signature: sign(null, message(release), key).toString("base64"),
  };
  verifyRelease(signed, pub, "0.0.0");
  await Bun.write(output, JSON.stringify(signed) + "\n");
}
if (import.meta.main) {
  const [exe, output, fixture] = process.argv.slice(2);
  if (fixture) {
    const seed = randomBytes(32).toString("base64");
    const { pub } = signingKey(seed);
    await Bun.write(fixture, pub);
    await signWindows(exe, output, seed, pub);
  } else {
    await signWindows(
      exe,
      output,
      process.env.VEIL_UPDATE_KEY || "",
      await Bun.file("tools/update.pub").text(),
    );
  }
}
