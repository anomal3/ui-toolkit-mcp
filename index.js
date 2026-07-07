#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const SVGL_API = "https://api.svgl.app";
const SHADCN_INDEX_URL = "https://ui.shadcn.com/r/index.json";
const SHADCN_STYLES = ["new-york", "default"];

const server = new McpServer({ name: "ui-toolkit-mcp", version: "1.0.0" });

// ── logo_search ──────────────────────────────────────────────────────────
function svgToJsx(svgContent, componentName, format) {
    if (format === "SVG") return svgContent;
    const jsx = svgContent
        .replace(/class=/g, "className=")
        .replace(/style="([^"]*)"/g, (_, styles) => {
            const obj = styles
                .split(";")
                .map((s) => s.trim())
                .filter(Boolean)
                .map((decl) => {
                    const [prop, value] = decl.split(":").map((s) => s.trim());
                    const camel = prop.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                    return `${camel}: "${value}"`;
                })
                .join(", ");
            return `style={{${obj}}}`;
        });
    return format === "TSX"
        ? `const ${componentName}: React.FC = () => (\n${jsx}\n);\n\nexport default ${componentName};`
        : `function ${componentName}() {\n  return (\n${jsx}\n  );\n}\n\nexport default ${componentName};`;
}

function toComponentName(title) {
    const name = title
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join("")
        .replace(/[^a-zA-Z0-9]/g, "");
    return name.endsWith("Icon") ? name : `${name}Icon`;
}

server.tool(
    "logo_search",
    "Search brand/company logos (e.g. GitHub, Discord, Slack) and return them as SVG, JSX, or TSX. " +
        "Free, no login, no API key — backed by the public svgl.app catalog. " +
        "Use when the user asks to add a company/brand logo that isn't already in the project.",
    {
        queries: z.array(z.string()).min(1).describe("Company/brand names to search for, e.g. [\"github\", \"discord\"]"),
        format: z.enum(["SVG", "JSX", "TSX"]).default("SVG").describe("Output format for the returned logo code"),
    },
    async ({ queries, format }) => {
        const results = await Promise.all(
            queries.map(async (query) => {
                try {
                    const res = await fetch(`${SVGL_API}?search=${encodeURIComponent(query)}`);
                    if (!res.ok) return { query, ok: false, error: `svgl.app returned ${res.status}` };
                    const matches = await res.json();
                    if (!Array.isArray(matches) || matches.length === 0)
                        return { query, ok: false, error: "No logo found" };
                    const logo = matches[0];
                    const svgUrl = typeof logo.route === "string" ? logo.route : logo.route.light;
                    const svgRes = await fetch(svgUrl);
                    if (!svgRes.ok) return { query, ok: false, error: `Failed to fetch SVG (${svgRes.status})` };
                    const svgContent = await svgRes.text();
                    const componentName = toComponentName(logo.title);
                    const code = svgToJsx(svgContent, componentName, format);
                    return { query, ok: true, title: logo.title, componentName, code, source: logo.url };
                } catch (e) {
                    return { query, ok: false, error: e instanceof Error ? e.message : String(e) };
                }
            })
        );

        const text = results
            .map((r) =>
                r.ok
                    ? `## ${r.title} (query: "${r.query}")\nSource: ${r.source}\n\n\`\`\`${format === "SVG" ? "svg" : "tsx"}\n${r.code}\n\`\`\``
                    : `## "${r.query}": not found\n${r.error}`
            )
            .join("\n\n---\n\n");

        return { content: [{ type: "text", text }] };
    }
);

// ── shadcn_search / shadcn_get_component ────────────────────────────────
let shadcnIndexCache = null;
async function getShadcnIndex() {
    if (shadcnIndexCache) return shadcnIndexCache;
    const res = await fetch(SHADCN_INDEX_URL);
    if (!res.ok) throw new Error(`shadcn registry index returned ${res.status}`);
    shadcnIndexCache = await res.json();
    return shadcnIndexCache;
}

server.tool(
    "shadcn_search",
    "Search the official shadcn/ui component registry (ui.shadcn.com) by name. Free, no login, no API key. " +
        "Returns matching component names, their registry dependencies, and the exact `npx shadcn@latest add <name>` " +
        "install command. Use this before shadcn_get_component to find the right component name.",
    {
        query: z.string().describe("Search term, e.g. \"button\", \"data table\", \"dialog\""),
        limit: z.number().int().min(1).max(50).default(10),
    },
    async ({ query, limit }) => {
        const index = await getShadcnIndex();
        const q = query.toLowerCase();
        const matches = index
            .filter((c) => c.type === "registry:ui" && c.name.toLowerCase().includes(q))
            .slice(0, limit);

        if (matches.length === 0) {
            return { content: [{ type: "text", text: `No shadcn/ui components matched "${query}".` }] };
        }

        const text = matches
            .map(
                (c) =>
                    `- **${c.name}**${c.registryDependencies ? ` (needs: ${c.registryDependencies.join(", ")})` : ""}\n` +
                    `  install: \`npx shadcn@latest add ${c.name}\``
            )
            .join("\n");

        return { content: [{ type: "text", text: `Found ${matches.length} component(s):\n\n${text}` }] };
    }
);

server.tool(
    "shadcn_get_component",
    "Fetch the actual source code of a shadcn/ui component straight from the registry (ui.shadcn.com). " +
        "Free, no login, no API key. Use after shadcn_search to preview/copy real component code without " +
        "running the CLI installer.",
    {
        name: z.string().describe("Exact component name from shadcn_search, e.g. \"button\", \"alert-dialog\""),
        style: z.enum(["new-york", "default"]).optional().describe("Registry style variant (defaults to trying new-york, then default)"),
    },
    async ({ name, style }) => {
        const stylesToTry = style ? [style] : SHADCN_STYLES;
        for (const s of stylesToTry) {
            const res = await fetch(`https://ui.shadcn.com/r/styles/${s}/${encodeURIComponent(name)}.json`);
            if (!res.ok) continue;
            const item = await res.json();
            const files = (item.files || [])
                .map((f) => `\`\`\`tsx\n// ${f.path}\n${f.content}\n\`\`\``)
                .join("\n\n");
            const deps = item.dependencies?.length ? `\nDependencies: ${item.dependencies.join(", ")}` : "";
            const text = `## ${item.name} (style: ${s})${deps}\ninstall: \`npx shadcn@latest add ${item.name}\`\n\n${files}`;
            return { content: [{ type: "text", text }] };
        }
        return {
            content: [
                { type: "text", text: `Component "${name}" not found in shadcn registry (tried: ${stylesToTry.join(", ")}). Run shadcn_search first to confirm the exact name.` },
            ],
        };
    }
);

async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("ui-toolkit-mcp: running (logo_search, shadcn_search, shadcn_get_component)");
}

main().catch((err) => {
    console.error("ui-toolkit-mcp fatal error:", err);
    process.exit(1);
});
