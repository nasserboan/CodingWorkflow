import { homedir } from "node:os";
import { join } from "node:path";

export type AppConfig = {
  host: string;
  port: number;
  dataDir: string;
  webDist: string;
  sessionToken: string;
};

export function createConfig(): AppConfig {
  const dataDir =
    process.env.CODING_WORKFLOWS_DATA_DIR ??
    join(homedir(), "Library", "Application Support", "Coding Workflows");

  return {
    host: "127.0.0.1",
    port: Number(process.env.PORT ?? 8787),
    dataDir,
    webDist: new URL("../../web/dist", import.meta.url).pathname,
    sessionToken: process.env.CODING_WORKFLOWS_TOKEN ?? crypto.randomUUID(),
  };
}
