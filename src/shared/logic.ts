import {defaultVendors} from "@/engines/catalog";
import {capabilities, effectiveSettings} from "@/engines/adapters";
import {nativeOptions} from "@/devices/native";
import {profile, type Profile} from "@/core/profiles";
import {deviceCategories, modelLabel} from "@/devices/catalog";
import {template} from "@/devices/templates";
export {parseScript, normalizeScriptParams} from "@/automation/scripts";
export {profile, capabilities};
export {parseAccelerator, githubDownloadUrl} from "./downloads";

export function catalog(platform:string, arch:string) {
  return defaultVendors(platform,arch).map(e=>({...e,capabilities:capabilities(e.platform,e.id,e.version)}));
}
export function launchPlan(p:Profile, version:string, fixedAudio:number|null) {
  const {page,context}=effectiveSettings(p,fixedAudio,version);
  const {args}=nativeOptions({...p,fingerprint:{...p.fingerprint,...context},page});
  return {args, context};
}
export function templates() {
  return deviceCategories.flatMap(({models})=>models.filter(m=>!m.example)
    .map(m=>({id:m.id,device:m.device,name:modelLabel(m)})));
}
export function preset(id:string) {
  const item=templates().find(t=>t.id===id);
  if (!item) throw Error("template_not_found");
  return {...template(item.device,item.id),name:item.name};
}

export {fetchRemoteCatalog} from "@/engines/manifest";
export function report(p:Profile,report:any,details:boolean,caps:any,version:string){
    const {context:f,page:requested}=effectiveSettings(p,caps.fixedAudio,version);
    if(caps.fixedAudio)requested.audio=String(caps.fixedAudio);
    const expected = {
      ...(details && requested
        ? Object.fromEntries(
            Object.entries(requested)
              .filter(([, value]) => value)
              .map(([key, value]) => [
                key,
                ["cores", "audio", "memory"].includes(key)
                  ? Number(value)
                  : value,
              ]),
          )
        : {}),
      viewport: [f.viewport.width, f.viewport.height],
      deviceScaleFactor: f.deviceScaleFactor,
      language: f.locale,
      timezone: f.timezoneId,
      dark: f.colorScheme === "dark",
      reducedMotion: f.reducedMotion === "reduce",
      touch: f.hasTouch,
      ...(f.screen ? { screen: [f.screen.width, f.screen.height] } : {}),
      contrast: f.contrast === "more",
      forcedColors: f.forcedColors === "active",
      ...(details && f.userAgent ? { userAgent: f.userAgent } : {}),
    };
    const observed = {
      ...report.values,
      touch: report.values.touchPoints > 0,
    };
    const differences = Object.entries(expected).flatMap(([key, value]) => {
      const actual = observed[key as keyof typeof expected];
      return JSON.stringify(value) === JSON.stringify(actual)
        ? []
        : [{ key, expected: value, actual }];
    });
    const fontFallback =
      requested?.font && report.renderedFonts?.length
        ? !report.renderedFonts.some(
            (name) => name.toLowerCase() === requested.font.toLowerCase(),
          )
        : null;
    return {
      profile: p.name,
      engine: p.engine,
      capabilities: caps,
      serviceWorkers: f.serviceWorkers,
      expected,
      differences,
      fontFallback,
      ...report,
    };
  }
