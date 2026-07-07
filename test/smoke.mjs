import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(__dirname, "..", "index.js");

const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath] });
const client = new Client({ name: "smoke-test", version: "1.0.0" });
await client.connect(transport);

const tools = await client.listTools();
console.log("TOOLS:", tools.tools.map((t) => t.name).join(", "));

console.log("\n=== shadcn_search('button') ===");
const search = await client.callTool({ name: "shadcn_search", arguments: { query: "button", limit: 5 } });
console.log(search.content[0].text);

console.log("\n=== shadcn_get_component('button') ===");
const comp = await client.callTool({ name: "shadcn_get_component", arguments: { name: "button" } });
console.log(comp.content[0].text.slice(0, 500) + "...");

console.log("\n=== logo_search(['github'], 'TSX') ===");
const logo = await client.callTool({ name: "logo_search", arguments: { queries: ["github"], format: "TSX" } });
console.log(logo.content[0].text.slice(0, 800));

await client.close();
process.exit(0);
