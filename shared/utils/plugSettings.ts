type SizeSetting =
  | "PLUG_TOOLS_MAX_BARCODE_TEXT_SIZE_BYTES"
  | "PLUG_TOOLS_MAX_BARCODE_OUTPUT_SIZE_BYTES"
  | "PLUG_TOOLS_MAX_HTML_SIZE_BYTES"
  | "PLUG_TOOLS_MAX_PDF_OUTPUT_SIZE_BYTES";

type PlugSetting =
  | SizeSetting
  | "PLUG_MAX_PARALLEL_INPUT_ITEMS"
  | "PLUG_TOOLS_BROWSER_EXECUTABLE_PATH"
  | "PLUG_TOOLS_CHROME_EXECUTABLE_PATH";

/** Read one named setting at execution time. Never cache the host environment. */
export function readPlugSetting(
  name: PlugSetting,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  return env[name];
}

export function readSizeLimit(
  name: SizeSetting,
  fallback: number,
  env?: NodeJS.ProcessEnv,
): number {
  const parsed = Number(readPlugSetting(name, env));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
