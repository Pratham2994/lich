import check from "./check.js";
import doctor from "./doctor.js";
import init from "./init.js";
import mcp from "./mcp.js";
import record from "./record.js";
import revive from "./revive.js";
import scan from "./scan.js";
import type { CommandModule } from "./types.js";
import verify from "./verify.js";

// Help order. Commands for tools come last.
export const commands: readonly CommandModule[] = [scan, record, check, revive, verify, doctor, init, mcp];
