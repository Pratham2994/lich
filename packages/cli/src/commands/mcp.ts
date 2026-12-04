import { EXIT, type ExitCode } from "../exit-codes.js";
import { startMcpServer } from "../mcp/server.js";
import type { CommandContext, CommandModule } from "./types.js";

const command: CommandModule = {
  name: "mcp",
  description: "Start the MCP server that Kiro and other tools use.",
  group: "tools",
  options: [],
  async run(ctx: CommandContext): Promise<ExitCode> {
    await startMcpServer(ctx.globals.cwd, ctx.globals.verbose);
    return EXIT.ok;
  },
};
export default command;
