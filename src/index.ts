#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import express, { Request, Response } from "express";
import cors from "cors";

// OpenRouter API configuration
const OPENROUTER_API_URL = "https://openrouter.ai/api/v1";

// Server configuration
const PORT = parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "0.0.0.0";

// Get API key from environment (server's OpenRouter key)
function getApiKey(): string {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error(
      "OPENROUTER_API_KEY environment variable is required. " +
        "Get your API key from https://openrouter.ai/keys"
    );
  }
  return apiKey;
}

// Optional: Validate MCP client authentication
function validateAuth(req: Request): boolean {
  const authToken = process.env.MCP_AUTH_TOKEN;
  if (!authToken) {
    // No auth required if token not set
    return true;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return false;
  }
  const token = authHeader.replace(/^Bearer\s+/i, "");
  return token === authToken;
}

// Schema definitions for tool inputs
const AskAISchema = z.object({
  model: z
    .string()
    .describe(
      "The model to use (e.g., 'openai/gpt-4', 'anthropic/claude-3-opus', 'google/gemini-pro')"
    ),
  prompt: z.string().describe("The prompt to send to the AI model"),
  system_prompt: z
    .string()
    .optional()
    .describe("Optional system prompt to set the AI's behavior"),
  max_tokens: z
    .number()
    .optional()
    .default(4096)
    .describe("Maximum number of tokens in the response"),
  temperature: z
    .number()
    .optional()
    .default(0.7)
    .describe("Temperature for response randomness (0-2)"),
  images: z
    .array(z.string())
    .optional()
    .describe(
      "Optional array of image URLs or base64-encoded images for vision models"
    ),
});

const GenerateImageSchema = z.object({
  model: z
    .string()
    .default("openai/dall-e-3")
    .describe(
      "The image generation model to use (e.g., 'openai/dall-e-3', 'stabilityai/stable-diffusion-xl')"
    ),
  prompt: z.string().describe("The prompt describing the image to generate"),
  size: z
    .string()
    .optional()
    .default("1024x1024")
    .describe("Image size (e.g., '1024x1024', '1792x1024', '1024x1792')"),
  quality: z
    .string()
    .optional()
    .default("standard")
    .describe("Image quality ('standard' or 'hd')"),
  n: z.number().optional().default(1).describe("Number of images to generate"),
});

const ListModelsSchema = z.object({
  filter: z
    .string()
    .optional()
    .describe(
      "Optional filter string to search for specific models (e.g., 'gpt', 'claude', 'image')"
    ),
});

// Tool definitions
const tools: Tool[] = [
  {
    name: "ask_ai",
    description:
      "Send a prompt to another AI model via OpenRouter. Supports text models and vision models (when images are provided). " +
      "Use this to get responses from models like GPT-4, Claude, Gemini, Llama, and many others.",
    inputSchema: {
      type: "object",
      properties: {
        model: {
          type: "string",
          description:
            "The model to use (e.g., 'openai/gpt-4', 'anthropic/claude-3-opus', 'google/gemini-pro')",
        },
        prompt: {
          type: "string",
          description: "The prompt to send to the AI model",
        },
        system_prompt: {
          type: "string",
          description: "Optional system prompt to set the AI's behavior",
        },
        max_tokens: {
          type: "number",
          description: "Maximum number of tokens in the response (default: 4096)",
        },
        temperature: {
          type: "number",
          description: "Temperature for response randomness 0-2 (default: 0.7)",
        },
        images: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional array of image URLs or base64-encoded images for vision models",
        },
      },
      required: ["model", "prompt"],
    },
  },
  {
    name: "generate_image",
    description:
      "Generate images using AI image generation models via OpenRouter. " +
      "Supports models like DALL-E 3, Stable Diffusion, and others.",
    inputSchema: {
      type: "object",
      properties: {
        model: {
          type: "string",
          description:
            "The image generation model to use (default: 'openai/dall-e-3')",
        },
        prompt: {
          type: "string",
          description: "The prompt describing the image to generate",
        },
        size: {
          type: "string",
          description: "Image size (default: '1024x1024')",
        },
        quality: {
          type: "string",
          description: "Image quality - 'standard' or 'hd' (default: 'standard')",
        },
        n: {
          type: "number",
          description: "Number of images to generate (default: 1)",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "list_models",
    description:
      "List available AI models from OpenRouter. " +
      "Use this to discover what models are available for text generation, image generation, and other tasks.",
    inputSchema: {
      type: "object",
      properties: {
        filter: {
          type: "string",
          description:
            "Optional filter string to search for specific models (e.g., 'gpt', 'claude', 'image')",
        },
      },
      required: [],
    },
  },
];

// API call functions
async function askAI(params: z.infer<typeof AskAISchema>): Promise<string> {
  const apiKey = getApiKey();

  // Build messages array
  const messages: Array<{
    role: string;
    content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
  }> = [];

  // Add system prompt if provided
  if (params.system_prompt) {
    messages.push({
      role: "system",
      content: params.system_prompt,
    });
  }

  // Build user message (with optional images for vision models)
  if (params.images && params.images.length > 0) {
    const content: Array<{ type: string; text?: string; image_url?: { url: string } }> = [
      { type: "text", text: params.prompt },
    ];

    for (const image of params.images) {
      content.push({
        type: "image_url",
        image_url: {
          url: image,
        },
      });
    }

    messages.push({ role: "user", content });
  } else {
    messages.push({ role: "user", content: params.prompt });
  }

  const response = await fetch(`${OPENROUTER_API_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://github.com/ask-another-ai-mcp",
      "X-Title": "Ask Another AI MCP",
    },
    body: JSON.stringify({
      model: params.model,
      messages,
      max_tokens: params.max_tokens,
      temperature: params.temperature,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenRouter API error (${response.status}): ${errorText}`);
  }

  const data = await response.json();

  if (data.error) {
    throw new Error(`OpenRouter error: ${data.error.message || JSON.stringify(data.error)}`);
  }

  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("No response content from model");
  }

  return content;
}

async function generateImage(
  params: z.infer<typeof GenerateImageSchema>
): Promise<string> {
  const apiKey = getApiKey();

  const response = await fetch(`${OPENROUTER_API_URL}/images/generations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://github.com/ask-another-ai-mcp",
      "X-Title": "Ask Another AI MCP",
    },
    body: JSON.stringify({
      model: params.model,
      prompt: params.prompt,
      size: params.size,
      quality: params.quality,
      n: params.n,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenRouter API error (${response.status}): ${errorText}`);
  }

  const data = await response.json();

  if (data.error) {
    throw new Error(`OpenRouter error: ${data.error.message || JSON.stringify(data.error)}`);
  }

  // Format the response with image URLs
  const images = data.data || [];
  if (images.length === 0) {
    throw new Error("No images generated");
  }

  const results = images.map((img: { url?: string; b64_json?: string; revised_prompt?: string }, index: number) => {
    const parts = [`Image ${index + 1}:`];
    if (img.url) {
      parts.push(`URL: ${img.url}`);
    }
    if (img.b64_json) {
      parts.push(`Base64 data available (${img.b64_json.length} characters)`);
    }
    if (img.revised_prompt) {
      parts.push(`Revised prompt: ${img.revised_prompt}`);
    }
    return parts.join("\n");
  });

  return results.join("\n\n");
}

interface OpenRouterModel {
  id: string;
  name?: string;
  description?: string;
  context_length?: number;
  pricing?: {
    prompt?: number | string;
    completion?: number | string;
  };
  architecture?: {
    modality?: string;
  };
}

async function listModels(
  params: z.infer<typeof ListModelsSchema>
): Promise<string> {
  const apiKey = getApiKey();

  const response = await fetch(`${OPENROUTER_API_URL}/models`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": "https://github.com/ask-another-ai-mcp",
      "X-Title": "Ask Another AI MCP",
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenRouter API error (${response.status}): ${errorText}`);
  }

  const data = await response.json();
  let models: OpenRouterModel[] = data.data || [];

  // Apply filter if provided
  if (params.filter) {
    const filterLower = params.filter.toLowerCase();
    models = models.filter(
      (model: OpenRouterModel) =>
        model.id.toLowerCase().includes(filterLower) ||
        (model.name && model.name.toLowerCase().includes(filterLower)) ||
        (model.description && model.description.toLowerCase().includes(filterLower))
    );
  }

  // Format the models list
  const formatted = models.slice(0, 50).map((model: OpenRouterModel) => {
    const parts = [`**${model.id}**`];
    if (model.name && model.name !== model.id) {
      parts.push(`  Name: ${model.name}`);
    }
    if (model.context_length) {
      parts.push(`  Context: ${model.context_length.toLocaleString()} tokens`);
    }
    if (model.pricing) {
      const promptPrice = model.pricing.prompt;
      const completionPrice = model.pricing.completion;
      if (promptPrice !== undefined && completionPrice !== undefined) {
        parts.push(
          `  Pricing: $${Number(promptPrice).toFixed(6)}/1K input, $${Number(completionPrice).toFixed(6)}/1K output`
        );
      }
    }
    if (model.architecture?.modality) {
      parts.push(`  Modality: ${model.architecture.modality}`);
    }
    return parts.join("\n");
  });

  const header =
    models.length > 50
      ? `Showing 50 of ${models.length} models${params.filter ? ` matching "${params.filter}"` : ""}:\n\n`
      : `Found ${models.length} models${params.filter ? ` matching "${params.filter}"` : ""}:\n\n`;

  return header + formatted.join("\n\n");
}

// Create MCP server instance
function createServer(): Server {
  const server = new Server(
    {
      name: "ask-another-ai-mcp",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // Handle tool listing
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools };
  });

  // Handle tool execution
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
      switch (name) {
        case "ask_ai": {
          const params = AskAISchema.parse(args);
          const result = await askAI(params);
          return {
            content: [{ type: "text", text: result }],
          };
        }

        case "generate_image": {
          const params = GenerateImageSchema.parse(args);
          const result = await generateImage(params);
          return {
            content: [{ type: "text", text: result }],
          };
        }

        case "list_models": {
          const params = ListModelsSchema.parse(args);
          const result = await listModels(params);
          return {
            content: [{ type: "text", text: result }],
          };
        }

        default:
          throw new Error(`Unknown tool: ${name}`);
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      return {
        content: [{ type: "text", text: `Error: ${errorMessage}` }],
        isError: true,
      };
    }
  });

  return server;
}

// Start the HTTP server
async function main() {
  const app = express();

  // Enable CORS for all origins (public access)
  app.use(cors());
  app.use(express.json());

  // Store active transports by session ID
  const transports = new Map<string, SSEServerTransport>();

  // Health check endpoint
  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", server: "ask-another-ai-mcp", version: "1.0.0" });
  });

  // SSE endpoint for MCP clients
  app.get("/sse", async (req: Request, res: Response) => {
    // Validate authentication
    if (!validateAuth(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    console.log("New SSE connection established");

    // Create transport and server for this connection
    const transport = new SSEServerTransport("/messages", res);
    const server = createServer();

    // Generate a session ID
    const sessionId = crypto.randomUUID();
    transports.set(sessionId, transport);

    // Clean up on disconnect
    res.on("close", () => {
      console.log(`SSE connection closed: ${sessionId}`);
      transports.delete(sessionId);
    });

    await server.connect(transport);
  });

  // Message endpoint for MCP requests
  app.post("/messages", async (req: Request, res: Response) => {
    // Validate authentication
    if (!validateAuth(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const sessionId = req.query.sessionId as string;
    if (!sessionId) {
      res.status(400).json({ error: "Missing sessionId query parameter" });
      return;
    }

    const transport = transports.get(sessionId);
    if (!transport) {
      res.status(404).json({ error: "Session not found" });
      return;
    }

    await transport.handlePostMessage(req, res);
  });

  // Start listening
  app.listen(PORT, HOST, () => {
    console.log(`Ask Another AI MCP server running at http://${HOST}:${PORT}`);
    console.log(`SSE endpoint: http://${HOST}:${PORT}/sse`);
    console.log(`Messages endpoint: http://${HOST}:${PORT}/messages`);
    console.log(`Health check: http://${HOST}:${PORT}/health`);
    if (process.env.MCP_AUTH_TOKEN) {
      console.log("Authentication: enabled (Bearer token required)");
    } else {
      console.log("Authentication: disabled (set MCP_AUTH_TOKEN to enable)");
    }
  });
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
