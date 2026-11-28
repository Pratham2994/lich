#!/usr/bin/env node
import { main } from "./program.js";

// Set the code and let Node exit by itself, so piped output is written in full.
process.exitCode = await main(process.argv);
