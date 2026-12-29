import { catalog, type Device } from "./catalog";
export const androidVersions: Record<string, string> = {
  pixel5: "Android 11; Pixel 5",
  pixel10: "Android 16; Pixel 10",
  pixel9: "Android 15; Pixel 9",
  s25: "Android 15; Galaxy S25",
  pixel7: "Android 14; Pixel 7",
  pixel8: "Android 14; Pixel 8",
  s24: "Android 14; SM-S921U",
  a55: "Android 14; SM-A556B",
  s23: "Android 13; SM-S911B",
  mi13: "Android 13; 2211133G",
  mi14: "Android 14; 23127PN0CG",
  op12: "Android 14; CPH2581",
  op11: "Android 13; CPH2449",
  mi1: "Android 4.1; MI-ONE Plus",
  mi10: "Android 11; Mi 10",
  mi11: "Android 12; Mi 11",
  mi12: "Android 13; Xiaomi 12",
  mi14u: "Android 14; Xiaomi 14 Ultra",
  mi15: "Android 15; Xiaomi 15",
  mi15p: "Android 15; Xiaomi 15 Pro",
  mi17: "Android 16; Xiaomi 17",
  rn11: "Android 12; Redmi Note 11",
  rn12p: "Android 13; Redmi Note 12 Pro 5G",
  rn13p: "Android 14; Redmi Note 13 Pro 5G",
  rn14p: "Android 14; Redmi Note 14 Pro 5G",
  rn15p: "Android 15; Redmi Note 15 Pro 5G",
  "redmi16-example": "Android 16; Redmi 16 Pro",
  rn17p: "Android 16; Redmi Note 17 Pro 5G",
  rk70: "Android 14; Redmi K70",
  rk80: "Android 15; Redmi K80",
  op6: "Android 11; ONEPLUS A6003",
  op7p: "Android 12; GM1913",
  op9: "Android 13; LE2113",
  op13: "Android 15; OnePlus 13",
  reno10: "Android 13; CPH2531",
  reno11: "Android 14; CPH2599",
  reno12p: "Android 14; CPH2629",
  reno13: "Android 15; OPPO Reno13",
  findx6p: "Android 13; PGEM10",
  findx7u: "Android 14; PHY110",
  findx8: "Android 15; OPPO Find X8",
  v30: "Android 14; vivo V30",
  v40: "Android 14; vivo V40",
  vx90: "Android 13; vivo X90",
  vx100: "Android 14; vivo X100 Pro",
  vx200: "Android 15; vivo X200 Pro",
  vy36: "Android 13; vivo Y36",
  p30p: "Android 10; VOG-L29",
  p40p: "Android 10; ELS-NX9",
  p50p: "Android 11; JAD-LX9",
  p60p: "Android 12; MNA-LX9",
  mate40p: "Android 10; NOH-NX9",
  mate50p: "Android 12; DCO-LX9",
  honor70: "Android 12; FNE-NX9",
  honor90: "Android 13; REA-NX9",
  honor200: "Android 14; HONOR 200",
  magic5p: "Android 13; PGT-N19",
  magic6p: "Android 14; BVL-N49",
  magic7p: "Android 15; HONOR Magic7 Pro",
};
export const iosVersions: Record<string, string> = {
  ip6: "12.4",
  ip6plus: "12.4",
  ip6s: "15.7",
  ip6splus: "15.7",
  ipse1: "15.7",
  ip7: "15.7",
  ip7plus: "15.7",
  ip8: "16.6",
  ip8plus: "16.6",
  ipx: "16.6",
  ipxr: "18.5",
  ipxs: "18.5",
  ipxsm: "18.5",
  ip11: "18.5",
  ip11p: "18.5",
  ip11pm: "18.5",
  ipse2: "17.5",
  ip12mini: "17.5",
  ip12: "17.5",
  ip12p: "17.5",
  ip12pm: "17.5",
  ip13mini: "17.5",
  ip13: "17.5",
  ip13p: "17.5",
  ip13pm: "17.5",
  ipse3: "16.6",
  ip14: "17.5",
  ip14plus: "17.5",
  ip14p: "17.5",
  ip14pm: "18.1",
  ip15: "17.5",
  ip15plus: "17.5",
  ip15p: "18.1",
  ip15pm: "18.1",
  ip16: "18.5",
  ip16plus: "18.5",
  ip16p: "18.5",
  ip16pm: "18.5",
  ip16e: "18.5",
  ip17: "26.0",
  ipair: "26.0",
  ip17p: "26.0",
  ip17pm: "26.0",
  ip17e: "26.4",
  ip18p: "27.0",
  ip18pm: "27.0",
  ipduo: "27.0",
};
// Only used to recognize exact auto-generated strings in unversioned profiles.
export function isLegacyAgent(device: Device, id: string, ua: string) {
  if (device === "Tablet") return false;
  const model = catalog[device]?.find((m) => m.id === id);
  if (!model || model.desktop || (device === "iPhone" && !iosVersions[id]))
    return false;
  const desktop =
    device === "Windows"
      ? "Windows NT 10.0; Win64; x64"
      : "Macintosh; Intel Mac OS X 10_15_7";
  const android = androidVersions[id];
  const names =
    device === "iPhone"
      ? [
          iosVersions[id],
          ...(
            {
              12: ["12.3", "12.2"],
              15: ["15.6", "15.5"],
              16: ["16.5", "16.4"],
              17: ["17.6", "17.4"],
              18: ["18.6", "18.5", "18.4"],
              26: ["26.5", "26.4", "26.3"],
              27: ["27.1", "27.0"],
            } as Record<number, string[]>
          )[Math.floor(Number(iosVersions[id]))],
        ]
          .filter((v, i, all) => all.indexOf(v) === i)
          .map((v) => "iOS " + v)
      : device === "Android"
        ? model.id === "mi1"
          ? ["Chrome 71", "Chrome 70", "Chrome 69"]
          : model.id === "op6"
            ? ["Chrome 96", "Chrome 95", "Chrome 94"]
            : ["Chrome 143", "Chrome 142", "Chrome 141"]
        : Array.from(
            new Set([
              ...(device === "Windows"
                ? ["Chrome 143", "Edge 143", "Chrome 142", "Edge 142"]
                : ["Safari 18.5", "Safari 18.6", "Chrome 143", "Chrome 142"]),
            ]),
          );
  return names.some((name) => {
    const [browser, v] = name.split(" ");
    const platform =
      device === "iPhone"
        ? "iPhone; CPU iPhone OS " + v.replace(".", "_") + " like Mac OS X"
        : android
          ? "Linux; " + android
          : desktop;
    const safari = browser === "Safari" || browser === "iOS";
    const suffix = safari
      ? "Version/" +
        v +
        (device === "iPhone"
          ? " Mobile/15E148 Safari/604.1"
          : " Safari/605.1.15")
      : "Chrome/" +
        v +
        ".0.0.0" +
        (android ? " Mobile" : "") +
        " Safari/537.36" +
        (browser === "Edge" ? " Edg/" + v + ".0.0.0" : "");
    return (
      ua ===
      "Mozilla/5.0 (" +
        platform +
        ") AppleWebKit/" +
        (safari ? "605.1.15" : "537.36") +
        " (KHTML, like Gecko) " +
        suffix
    );
  });
}
