// Model presets represent one browser test configuration per device.
// Display is a CSS test layout. Panel is the physical resolution in pixels.
export type Device = "Windows" | "MacBook" | "iPhone" | "Android" | "Tablet";
export type Display = [number, number, number, number, number];
type Panel = [number, number];
export type Model = {
  id: string;
  brand: string;
  name: string;
  display: Display;
  cpu: number;
  touch: boolean;
  panel?: Panel;
  system?: string;
  iosRange?: [number, number];
  desktop?: boolean;
  example?: boolean;
};
// Standalone desktops use an editable monitor layout, not a built-in panel.
// CPU is the logical processor count. Unspecified browser preferences stay native.
export const monitors = {
  "Full HD": [1600, 900, 1920, 1080, 1],
  QHD: [1920, 1080, 2560, 1440, 1],
  UWQHD: [2560, 1080, 3440, 1440, 1],
  "4K · 150%": [1920, 1080, 2560, 1440, 1.5],
  "4K · 200%": [1600, 900, 1920, 1080, 2],
  "5K · 200%": [2048, 1152, 2560, 1440, 2],
} satisfies Record<string, Display>;
function desktop(
  id: string,
  brand: string,
  name: string,
  cpu: number,
  display: Display,
  panel?: [number, number],
): Model {
  return {
    id,
    brand,
    name,
    desktop: true,
    cpu,
    display,
    panel,
    touch: false,
  };
}
function notebook(
  id: string,
  brand: string,
  name: string,
  panel: Panel,
  display: Display,
  cpu: number,
  touch: boolean,
): Model {
  return { id, brand, name, panel, display, cpu, touch };
}
// Physical panel pixels and CSS dimensions differ on downsampled devices.
function mobileLayout(panel: Panel, scale: number, logical?: Panel): Display {
  const [w, h] = logical ?? panel.map((n) => Math.round(n / scale));
  return [w, h, w, h, scale];
}
function iphone(
  id: string,
  name: string,
  panel: Panel,
  scale: number,
  cpu: number,
  iosRange: [number, number],
  logical?: Panel,
): Model {
  return {
    id,
    brand: "Apple",
    name: "iPhone " + name,
    panel,
    display: mobileLayout(panel, scale, logical),
    cpu,
    touch: true,
    iosRange,
    system: "iOS " + iosRange[1],
  };
}
function android(
  id: string,
  brand: string,
  name: string,
  panel: Panel,
  scale: number,
  cpu: number,
  example = false,
): Model {
  return {
    id,
    brand,
    name,
    panel,
    display: mobileLayout(panel, scale),
    cpu,
    touch: true,
    example,
    system: brand === "HUAWEI" ? "EMUI" : "Android",
  };
}
function tablet(
  id: string,
  brand: string,
  name: string,
  panel: [number, number],
  system: string,
  cpu: number,
  scale: number,
): Model {
  return {
    id,
    brand,
    name,
    panel,
    display: mobileLayout(panel, scale),
    cpu,
    touch: true,
    system,
  };
}
export const catalog: Record<Device, Model[]> = {
  Windows: [
    notebook(
      "xps9310",
      "Dell",
      "XPS 13 9310 · i7-1195G7",
      [1920, 1200],
      [1280, 720, 1536, 960, 1.25],
      8,
      false,
    ),
    notebook(
      "xps9340",
      "Dell",
      "XPS 13 9340 · Ultra 7 155H",
      [1920, 1200],
      [1440, 840, 1536, 960, 1.25],
      22,
      false,
    ),
    notebook(
      "x1g12",
      "Lenovo",
      "ThinkPad X1 Carbon Gen 12 · Ultra 7 155U",
      [1920, 1200],
      [1440, 840, 1536, 960, 1.25],
      14,
      false,
    ),
    notebook(
      "xps9520",
      "Dell",
      "XPS 15 9520 · i7-12700H",
      [1920, 1200],
      [1440, 900, 1920, 1200, 1],
      20,
      false,
    ),
    notebook(
      "x1g11",
      "Lenovo",
      "ThinkPad X1 Carbon Gen 11 · i5-1335U",
      [1920, 1200],
      [1366, 768, 1536, 960, 1.25],
      12,
      false,
    ),
    notebook(
      "t14g2",
      "Lenovo",
      "ThinkPad T14 Gen 2 · i5-1135G7",
      [1920, 1080],
      [1536, 864, 1920, 1080, 1],
      8,
      false,
    ),
    notebook(
      "sl5-13",
      "Microsoft",
      "Surface Laptop 5 · 13.5″ · i7-1255U",
      [2256, 1504],
      [1400, 896, 1504, 1003, 1.5],
      12,
      true,
    ),
    notebook(
      "sl5-15",
      "Microsoft",
      "Surface Laptop 5 · 15″ · i7-1255U",
      [2496, 1664],
      [1536, 960, 1664, 1110, 1.5],
      12,
      true,
    ),
    notebook(
      "ux3402",
      "ASUS",
      "Zenbook 14 OLED UX3402 · i5-1340P",
      [2880, 1800],
      [1360, 800, 1440, 900, 2],
      16,
      false,
    ),
    notebook(
      "elite840",
      "HP",
      "EliteBook 840 G9 · i5-1250P",
      [1920, 1200],
      [1440, 880, 1536, 960, 1.25],
      16,
      false,
    ),
    desktop(
      "opt7020-i3",
      "Dell",
      "OptiPlex SFF Plus 7020 · i3-14100",
      8,
      monitors["Full HD"],
    ),
    desktop(
      "opt7020-i5",
      "Dell",
      "OptiPlex SFF Plus 7020 · i5-14500",
      20,
      monitors["QHD"],
    ),
    desktop(
      "opt7020-i7",
      "Dell",
      "OptiPlex SFF Plus 7020 · i7-14700",
      28,
      monitors["4K · 150%"],
    ),
    desktop(
      "opt7020-i9",
      "Dell",
      "OptiPlex SFF Plus 7020 · i9-14900",
      32,
      monitors["UWQHD"],
    ),
    desktop(
      "m70t4-i3",
      "Lenovo",
      "ThinkCentre M70t Gen 4 · i3-13100",
      8,
      monitors["Full HD"],
    ),
    desktop(
      "m70t4-i5",
      "Lenovo",
      "ThinkCentre M70t Gen 4 · i5-13400",
      16,
      monitors["QHD"],
    ),
    desktop(
      "m70t4-i7",
      "Lenovo",
      "ThinkCentre M70t Gen 4 · i7-13700",
      24,
      monitors["4K · 150%"],
    ),
  ],
  MacBook: [
    notebook(
      "air-m2",
      "Apple",
      "MacBook Air 13″ · M2",
      [2560, 1664],
      [1280, 720, 1280, 832, 2],
      8,
      false,
    ),
    notebook(
      "air-m4",
      "Apple",
      "MacBook Air 13″ · M4",
      [2560, 1664],
      [1280, 740, 1280, 832, 2],
      10,
      false,
    ),
    notebook(
      "air15-m4",
      "Apple",
      "MacBook Air 15″ · M4",
      [2880, 1864],
      [1440, 820, 1440, 932, 2],
      10,
      false,
    ),
    notebook(
      "pro14-m5",
      "Apple",
      "MacBook Pro 14″ · M5",
      [3024, 1964],
      [1512, 880, 1512, 982, 2],
      10,
      false,
    ),
    notebook(
      "air-m1",
      "Apple",
      "MacBook Air 13″ · M1",
      [2560, 1600],
      [1280, 710, 1280, 800, 2],
      8,
      false,
    ),
    notebook(
      "air15-m2",
      "Apple",
      "MacBook Air 15″ · M2",
      [2880, 1864],
      [1440, 820, 1440, 932, 2],
      8,
      false,
    ),
    notebook(
      "air-m3",
      "Apple",
      "MacBook Air 13″ · M3",
      [2560, 1664],
      [1280, 740, 1280, 832, 2],
      8,
      false,
    ),
    notebook(
      "pro14-m1",
      "Apple",
      "MacBook Pro 14″ · M1 Pro",
      [3024, 1964],
      [1512, 894, 1512, 982, 2],
      10,
      false,
    ),
    notebook(
      "pro16-m2",
      "Apple",
      "MacBook Pro 16″ · M2 Pro",
      [3456, 2234],
      [1728, 1012, 1728, 1117, 2],
      12,
      false,
    ),
    notebook(
      "pro14-m3",
      "Apple",
      "MacBook Pro 14″ · M3 Pro",
      [3024, 1964],
      [1512, 880, 1512, 982, 2],
      12,
      false,
    ),
    desktop("mini-m4", "Apple", "Mac mini · M4", 10, monitors["4K · 200%"]),
    desktop(
      "mini-m4pro",
      "Apple",
      "Mac mini · M4 Pro",
      12,
      monitors["5K · 200%"],
    ),
    desktop(
      "studio-m4max",
      "Apple",
      "Mac Studio · M4 Max",
      14,
      monitors["5K · 200%"],
    ),
    desktop(
      "studio-m3ultra",
      "Apple",
      "Mac Studio · M3 Ultra",
      28,
      monitors["5K · 200%"],
    ),
    desktop(
      "imac-m4-4",
      "Apple",
      "iMac 24″ · M4 (10 CPU)",
      10,
      [1920, 1080, 2240, 1260, 2],
      [4480, 2520],
    ),
  ],
  iPhone: [
    iphone("ip6", "6", [750, 1334], 2, 2, [8, 12]),
    iphone("ip6plus", "6 Plus", [1080, 1920], 3, 2, [8, 12], [414, 736]),
    iphone("ip6s", "6s", [750, 1334], 2, 2, [9, 15]),
    iphone("ip6splus", "6s Plus", [1080, 1920], 3, 2, [9, 15], [414, 736]),
    iphone("ipse1", "SE · 1", [640, 1136], 2, 2, [9, 15]),
    iphone("ip7", "7", [750, 1334], 2, 4, [10, 15]),
    iphone("ip7plus", "7 Plus", [1080, 1920], 3, 4, [10, 15], [414, 736]),
    iphone("ip8", "8", [750, 1334], 2, 6, [11, 16]),
    iphone("ip8plus", "8 Plus", [1080, 1920], 3, 6, [11, 16], [414, 736]),
    iphone("ipx", "X", [1125, 2436], 3, 6, [11, 16]),
    iphone("ipxr", "XR", [828, 1792], 2, 6, [12, 18]),
    iphone("ipxs", "XS", [1125, 2436], 3, 6, [12, 18]),
    iphone("ipxsm", "XS Max", [1242, 2688], 3, 6, [12, 18]),
    iphone("ip11", "11", [828, 1792], 2, 6, [13, 27]),
    iphone("ip11p", "11 Pro", [1125, 2436], 3, 6, [13, 27]),
    iphone("ip11pm", "11 Pro Max", [1242, 2688], 3, 6, [13, 27]),
    iphone("ipse2", "SE · 2", [750, 1334], 2, 6, [13, 27]),
    iphone("ip12mini", "12 mini", [1080, 2340], 3, 6, [14, 27], [375, 812]),
    iphone("ip12", "12", [1170, 2532], 3, 6, [14, 27]),
    iphone("ip12p", "12 Pro", [1170, 2532], 3, 6, [14, 27]),
    iphone("ip12pm", "12 Pro Max", [1284, 2778], 3, 6, [14, 27]),
    iphone("ip13mini", "13 mini", [1080, 2340], 3, 6, [15, 27], [375, 812]),
    iphone("ip13", "13", [1170, 2532], 3, 6, [15, 27]),
    iphone("ip13p", "13 Pro", [1170, 2532], 3, 6, [15, 27]),
    iphone("ip13pm", "13 Pro Max", [1284, 2778], 3, 6, [15, 27]),
    iphone("ipse3", "SE · 3", [750, 1334], 2, 6, [15, 27]),
    iphone("ip14", "14", [1170, 2532], 3, 6, [16, 27]),
    iphone("ip14plus", "14 Plus", [1284, 2778], 3, 6, [16, 27]),
    iphone("ip14p", "14 Pro", [1179, 2556], 3, 6, [16, 27]),
    iphone("ip14pm", "14 Pro Max", [1290, 2796], 3, 6, [16, 27]),
    iphone("ip15", "15", [1179, 2556], 3, 6, [17, 27]),
    iphone("ip15plus", "15 Plus", [1290, 2796], 3, 6, [17, 27]),
    iphone("ip15p", "15 Pro", [1179, 2556], 3, 6, [17, 27]),
    iphone("ip15pm", "15 Pro Max", [1290, 2796], 3, 6, [17, 27]),
    iphone("ip16", "16", [1179, 2556], 3, 6, [18, 27]),
    iphone("ip16plus", "16 Plus", [1290, 2796], 3, 6, [18, 27]),
    iphone("ip16p", "16 Pro", [1206, 2622], 3, 6, [18, 27]),
    iphone("ip16pm", "16 Pro Max", [1320, 2868], 3, 6, [18, 27]),
    iphone("ip16e", "16e", [1170, 2532], 3, 6, [18, 27]),
    iphone("ip17", "17", [1206, 2622], 3, 6, [26, 27]),
    iphone("ipair", "Air", [1260, 2736], 3, 6, [26, 27]),
    iphone("ip17p", "17 Pro", [1206, 2622], 3, 6, [26, 27]),
    iphone("ip17pm", "17 Pro Max", [1320, 2868], 3, 6, [26, 27]),
    iphone("ip17e", "17e", [1170, 2532], 3, 6, [26, 27]),
    iphone("ip18p", "18 Pro", [1206, 2622], 3, 6, [27, 27]),
    iphone("ip18pm", "18 Pro Max", [1320, 2868], 3, 6, [27, 27]),
    iphone("ipduo", "Duo", [2670, 1878], 3, 6, [27, 27]),
  ],
  Tablet: [
    tablet(
      "ipad-air11",
      "Apple",
      "iPad Air 11″ · M4",
      [1640, 2360],
      "iPadOS 27",
      8,
      2,
    ),
    tablet(
      "ipad-air13",
      "Apple",
      "iPad Air 13″ · M4",
      [2048, 2732],
      "iPadOS 27",
      8,
      2,
    ),
    tablet(
      "ipad-mini",
      "Apple",
      "iPad mini · A17 Pro",
      [1488, 2266],
      "iPadOS 27",
      6,
      2,
    ),
    tablet(
      "ipad-pro11",
      "Apple",
      "iPad Pro 11″ · M5 256 GB",
      [1668, 2420],
      "iPadOS 27",
      9,
      2,
    ),
    tablet(
      "ipad-pro13",
      "Apple",
      "iPad Pro 13″ · M5 256 GB",
      [2064, 2752],
      "iPadOS 27",
      9,
      2,
    ),
    tablet(
      "ipad-pro13-1tb",
      "Apple",
      "iPad Pro 13″ · M5 1 TB",
      [2064, 2752],
      "iPadOS 27",
      10,
      2,
    ),
    tablet("mi-pad6", "Xiaomi", "Pad 6", [1800, 2880], "HyperOS", 8, 2),
    tablet("mi-pad7", "Xiaomi", "Pad 7", [2136, 3200], "HyperOS", 8, 2),
    tablet("mi-pad7pro", "Xiaomi", "Pad 7 Pro", [2136, 3200], "HyperOS", 8, 2),
    tablet(
      "matepad115s",
      "HUAWEI",
      "MatePad 11.5 S · 2026 UK",
      [1840, 2800],
      "HarmonyOS",
      6,
      2,
    ),
    tablet(
      "matepadpro122",
      "HUAWEI",
      "MatePad Pro 12.2″ · 2024 UK",
      [1840, 2800],
      "HarmonyOS",
      8,
      2,
    ),
  ],
  Android: [
    android("pixel5", "Google", "Pixel 5", [1080, 2340], 2.75, 8),
    android("pixel10", "Google", "Pixel 10", [1080, 2424], 2.625, 8),
    android("pixel9", "Google", "Pixel 9", [1080, 2424], 2.625, 8),
    android("s25", "Samsung", "Galaxy S25", [1080, 2340], 3, 8),
    android("pixel7", "Google", "Pixel 7", [1080, 2400], 2.625, 8),
    android("pixel8", "Google", "Pixel 8", [1080, 2400], 2.625, 9),
    android("s24", "Samsung", "Galaxy S24 · SM-S921B", [1080, 2340], 3, 10),
    android("a55", "Samsung", "Galaxy A55", [1080, 2340], 2.25, 8),
    android("s23", "Samsung", "Galaxy S23", [1080, 2340], 3, 8),
    android("mi13", "Xiaomi", "Xiaomi 13", [1080, 2400], 3, 8),
    android("mi14", "Xiaomi", "Xiaomi 14", [1200, 2670], 3, 8),
    android("op12", "OnePlus", "OnePlus 12", [1440, 3168], 3, 8),
    android("op11", "OnePlus", "OnePlus 11", [1440, 3216], 3, 8),
    android("mi1", "Xiaomi", "1 (Mi 1)", [480, 854], 1.5, 2),
    android("mi10", "Xiaomi", "10", [1080, 2340], 3, 8),
    android("mi11", "Xiaomi", "11", [1440, 3200], 3, 8),
    android("mi12", "Xiaomi", "12", [1080, 2400], 3, 8),
    android("mi14u", "Xiaomi", "14 Ultra", [1440, 3200], 3, 8),
    android("mi15", "Xiaomi", "15", [1200, 2670], 3, 8),
    android("mi15p", "Xiaomi", "15 Pro", [1440, 3200], 3, 8),
    android("mi17", "Xiaomi", "17", [1220, 2656], 3, 8),
    android("rn11", "Redmi", "Note 11", [1080, 2400], 3, 8),
    android("rn12p", "Redmi", "Note 12 Pro 5G", [1080, 2400], 3, 8),
    android("rn13p", "Redmi", "Note 13 Pro 5G", [1220, 2712], 3, 8),
    android("rn14p", "Redmi", "Note 14 Pro 5G", [1220, 2712], 3, 8),
    android("rn15p", "Redmi", "Note 15 Pro 5G", [1280, 2772], 3, 8),
    android("redmi16-example", "Redmi", "16 Pro", [1200, 2670], 3, 8, true),
    android("rn17p", "Redmi", "Note 17 Pro 5G", [1280, 2772], 3, 8),
    android("rk70", "Redmi", "K70", [1440, 3200], 3, 8),
    android("rk80", "Redmi", "K80", [1440, 3200], 3, 8),
    android("op6", "OnePlus", "6", [1080, 2280], 3, 8),
    android("op7p", "OnePlus", "7 Pro", [1440, 3120], 3, 8),
    android("op9", "OnePlus", "9", [1080, 2400], 3, 8),
    android("op13", "OnePlus", "13", [1440, 3168], 3, 8),
    android("reno10", "OPPO", "Reno10 5G", [1080, 2412], 3, 8),
    android("reno11", "OPPO", "Reno11 5G", [1080, 2412], 3, 8),
    android("reno12p", "OPPO", "Reno12 Pro 5G", [1080, 2412], 3, 8),
    android("reno13", "OPPO", "Reno13 5G", [1256, 2760], 3, 8),
    android("findx6p", "OPPO", "Find X6 Pro", [1440, 3168], 3, 8),
    android("findx7u", "OPPO", "Find X7 Ultra", [1440, 3168], 3, 8),
    android("findx8", "OPPO", "Find X8", [1256, 2760], 3, 8),
    android("v30", "vivo", "V30", [1260, 2800], 3, 8),
    android("v40", "vivo", "V40", [1260, 2800], 3, 8),
    android("vx90", "vivo", "X90", [1260, 2800], 3, 8),
    android("vx100", "vivo", "X100 Pro", [1260, 2800], 3, 8),
    android("vx200", "vivo", "X200 Pro", [1260, 2800], 3, 8),
    android("vy36", "vivo", "Y36", [1080, 2388], 3, 8),
    android("p30p", "HUAWEI", "P30 Pro", [1080, 2340], 3, 8),
    android("p40p", "HUAWEI", "P40 Pro", [1200, 2640], 3, 8),
    android("p50p", "HUAWEI", "P50 Pro", [1228, 2700], 3, 8),
    android("p60p", "HUAWEI", "P60 Pro", [1220, 2700], 3, 8),
    android("mate40p", "HUAWEI", "Mate 40 Pro", [1344, 2772], 3, 8),
    android("mate50p", "HUAWEI", "Mate 50 Pro", [1212, 2616], 3, 8),
    android("honor70", "HONOR", "70", [1080, 2400], 3, 8),
    android("honor90", "HONOR", "90", [1200, 2664], 3, 8),
    android("honor200", "HONOR", "200", [1200, 2664], 3, 8),
    android("magic5p", "HONOR", "Magic5 Pro", [1312, 2848], 3, 8),
    android("magic6p", "HONOR", "Magic6 Pro", [1280, 2800], 3, 8),
    android("magic7p", "HONOR", "Magic7 Pro", [1280, 2800], 3, 8),
  ],
};
// Categories drive the picker. Keep device keys stable for saved profiles and engines.
const categoryByDevice = {
  Windows: "Desktop",
  MacBook: "Desktop",
  iPhone: "Mobile",
  Android: "Mobile",
  Tablet: "Mobile",
} as const satisfies Record<Device, string>;
export type DeviceCategory = (typeof categoryByDevice)[Device];
export function categoryOf(device: Device) {
  return categoryByDevice[device];
}
export const deviceCategories = (["Desktop", "Mobile"] as const).map(
  (category) => {
    const models = (Object.keys(catalog) as Device[])
      .filter((device) => categoryOf(device) === category)
      .flatMap((device) =>
        catalog[device].map((model) => ({ ...model, device })),
      );
    const brands = [true, false].flatMap((desktop) => {
      const items = models.filter((m) => Boolean(m.desktop) === desktop);
      return [...new Set(items.map((m) => m.brand))].map((brand) => ({
        desktop,
        brand,
        models: items.filter((m) => m.brand === brand),
      }));
    });
    return { category, brands, models, defaultDevice: models[0].device };
  },
);
export function categoryFor(device: Device) {
  return deviceCategories.find(
    (group) => group.category === categoryOf(device),
  )!;
}
export function modelFor(device: Device, id?: string) {
  id ||= device === "iPhone" ? "ip13" : undefined;
  const found = id
    ? catalog[device].find((m) => m.id === id)
    : catalog[device][0];
  if (!found) throw Error("设备型号与平台不匹配");
  return found;
}
export function modelLabel(model: Model) {
  return model.name.startsWith(model.brand + " ") || model.brand === "Apple"
    ? model.name
    : model.brand + " " + model.name;
}
