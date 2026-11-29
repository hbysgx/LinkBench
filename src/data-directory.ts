import { existsSync, renameSync } from "fs";
import { homedir } from "os";
import { join, resolve } from "path";

export const defaultDataDir = join(homedir(), ".linkbench");
export const legacyDataDir = join(homedir(), ".serial_tool");

function chooseDataDir(): string {
  const configured = process.env.LINKBENCH_DATA_DIR || process.env.SERIAL_TOOL_DATA_DIR;
  if (configured) return resolve(configured);
  if (!existsSync(legacyDataDir) || existsSync(defaultDataDir)) return defaultDataDir;

  try {
    renameSync(legacyDataDir, defaultDataDir);
    return defaultDataDir;
  } catch (error) {
    if (existsSync(defaultDataDir)) return defaultDataDir;
    console.warn("[LinkBench] 工作目录迁移失败，继续使用原目录:", (error as Error).message);
    return legacyDataDir;
  }
}

export const dataDir = chooseDataDir();
