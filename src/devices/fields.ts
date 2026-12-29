export const nativeFields = {
  cores: "",
  memory: "",
  canvas: "",
  webgl: "",
  font: "",
  audio: "",
};
export function pageSettings(input: Record<string, string>) {
  const settings = { ...nativeFields };
  for (const k of Object.keys(settings) as (keyof typeof settings)[])
    settings[k] = input[k]?.trim() || "";
  const { cores, memory, canvas, webgl, font, audio } = settings;
  if (cores && (!/^\d+$/.test(cores) || +cores < 1 || +cores > 128))
    throw Error("CPU 逻辑核心范围为 1–128");
  if (
    !["", "0.25", "0.5", "1", "2", "4", "8"].includes(memory) ||
    !["", "srgb", "display-p3"].includes(canvas) ||
    !["", "default", "high-performance", "low-power"].includes(webgl) ||
    !["", "44100", "48000", "96000"].includes(audio) ||
    (font && !/^[\p{L}\p{N} ._-]{1,64}$/u.test(font))
  )
    throw Error("设备参数无效");
  return settings;
}
