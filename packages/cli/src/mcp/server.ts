// The low-level Server with plain JSON Schema keeps zod out: the SDK is the only new dependency.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import pkg from "../../package.json" with { type: "json" };
import { callTool, TOOLS } from "./tools.js";

// Serves the Lich tools over stdio until the client closes the connection. stdout carries only
// MCP messages, so every log line goes to stderr.
export async function startMcpServer(projectDir: string): Promise<void> {
  const server = new Server({ name: "lich", version: pkg.version }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [...TOOLS] }));
  server.setRequestHandler(CallToolRequestSchema, (req) => callTool(projectDir, req.params.name, req.params.arguments));
  server.onerror = (err) => {
    process.stderr.write(`lich mcp: ${err.message}\n`);
  };
  const closed = new Promise<void>((resolve) => {
    server.onclose = () => resolve();
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`lich mcp: serving ${projectDir}\n`);
  // The stdio transport does not notice the end of stdin by itself, so close it then.
  process.stdin.once("end", () => {
    void server.close();
  });
  await closed;
}
