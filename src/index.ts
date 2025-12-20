#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import crypto from "crypto";

// =============================================================================
// CONFIGURATION
// =============================================================================

const OPENROUTER_API_URL = "https://openrouter.ai/api/v1";
const PORT = parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "0.0.0.0";

// Security configuration
const MAX_REQUEST_SIZE = process.env.MAX_REQUEST_SIZE || "1mb";
const RATE_LIMIT_WINDOW_MS = parseInt(process.env.RATE_LIMIT_WINDOW_MS || "60000", 10); // 1 minute
const RATE_LIMIT_MAX_REQUESTS = parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || "60", 10); // 60 requests per minute
const MAX_CONNECTIONS = parseInt(process.env.MAX_CONNECTIONS || "100", 10);
const REQUEST_TIMEOUT_MS = parseInt(process.env.REQUEST_TIMEOUT_MS || "120000", 10); // 2 minutes

// Allowed origins for CORS (comma-separated, or * for all)
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS || "*";

// =============================================================================
// SECURITY UTILITIES
// =============================================================================

// Timing-safe token comparison to prevent timing attacks
function secureCompare(a: string, b: string): boolean {
  if (a.length !== b.length) {
    // Still do a comparison to maintain constant time
    crypto.timingSafeEqual(Buffer.from(a), Buffer.from(a));
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

// Get OpenRouter API key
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

// Validate authentication token
function validateAuth(req: Request): boolean {
  const authToken = process.env.MCP_AUTH_TOKEN;
  if (!authToken) {
    console.warn("WARNING: MCP_AUTH_TOKEN not set - server is running without authentication!");
    return true;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return false;
  }

  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return false;
  }

  return secureCompare(token, authToken);
}

// Get client IP for logging and rate limiting
function getClientIP(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") {
    return forwarded.split(",")[0].trim();
  }
  if (Array.isArray(forwarded)) {
    return forwarded[0];
  }
  return req.socket.remoteAddress || "unknown";
}

// Sanitize error messages to prevent information leakage
function sanitizeError(error: unknown): string {
  if (error instanceof z.ZodError) {
    return `Validation error: ${error.errors.map(e => e.message).join(", ")}`;
  }
  if (error instanceof Error) {
    // Don't expose internal error details in production
    if (process.env.NODE_ENV === "production") {
      if (error.message.includes("OPENROUTER_API_KEY")) {
        return "Server configuration error";
      }
    }
    return error.message;
  }
  return "An unexpected error occurred";
}

// Request logging
function logRequest(req: Request, status: number, duration: number): void {
  const ip = getClientIP(req);
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] ${req.method} ${req.path} - ${status} - ${duration}ms - IP: ${ip}`);
}

// =============================================================================
// INPUT VALIDATION SCHEMAS
// =============================================================================

const AskAISchema = z.object({
  model: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9\-_\/\.]+$/, "Invalid model ID format")
    .describe("The model to use (e.g., 'openai/gpt-4', 'anthropic/claude-3-opus')"),
  prompt: z
    .string()
    .min(1)
    .max(100000)
    .describe("The prompt to send to the AI model"),
  system_prompt: z
    .string()
    .max(50000)
    .optional()
    .describe("Optional system prompt to set the AI's behavior"),
  max_tokens: z
    .number()
    .int()
    .min(1)
    .max(128000)
    .optional()
    .default(4096)
    .describe("Maximum number of tokens in the response"),
  temperature: z
    .number()
    .min(0)
    .max(2)
    .optional()
    .default(0.7)
    .describe("Temperature for response randomness (0-2)"),
  images: z
    .array(
      z.string()
        .max(10000000) // 10MB base64 limit
        .refine(
          (s) => s.startsWith("http://") || s.startsWith("https://") || s.startsWith("data:image/"),
          "Images must be URLs or base64 data URIs"
        )
    )
    .max(10) // Max 10 images
    .optional()
    .describe("Optional array of image URLs or base64-encoded images for vision models"),
});

const GenerateImageSchema = z.object({
  model: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9\-_\/\.]+$/, "Invalid model ID format")
    .default("openai/dall-e-3")
    .describe("The image generation model to use"),
  prompt: z
    .string()
    .min(1)
    .max(4000)
    .describe("The prompt describing the image to generate"),
  size: z
    .enum(["256x256", "512x512", "1024x1024", "1792x1024", "1024x1792"])
    .optional()
    .default("1024x1024")
    .describe("Image size"),
  quality: z
    .enum(["standard", "hd"])
    .optional()
    .default("standard")
    .describe("Image quality ('standard' or 'hd')"),
  n: z
    .number()
    .int()
    .min(1)
    .max(4)
    .optional()
    .default(1)
    .describe("Number of images to generate (1-4)"),
});

const ListModelsSchema = z.object({
  filter: z
    .string()
    .max(100)
    .optional()
    .describe("Optional filter string to search for specific models"),
});

// =============================================================================
// TOOL DEFINITIONS
// =============================================================================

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
          description: "The model to use (e.g., 'openai/gpt-4', 'anthropic/claude-3-opus')",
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
          description: "Optional array of image URLs or base64-encoded images for vision models",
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
          description: "The image generation model to use (default: 'openai/dall-e-3')",
        },
        prompt: {
          type: "string",
          description: "The prompt describing the image to generate",
        },
        size: {
          type: "string",
          enum: ["256x256", "512x512", "1024x1024", "1792x1024", "1024x1792"],
          description: "Image size (default: '1024x1024')",
        },
        quality: {
          type: "string",
          enum: ["standard", "hd"],
          description: "Image quality - 'standard' or 'hd' (default: 'standard')",
        },
        n: {
          type: "number",
          description: "Number of images to generate 1-4 (default: 1)",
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
          description: "Optional filter string to search for specific models (e.g., 'gpt', 'claude', 'image')",
        },
      },
      required: [],
    },
  },
];

// =============================================================================
// API FUNCTIONS
// =============================================================================

async function askAI(params: z.infer<typeof AskAISchema>): Promise<string> {
  const apiKey = getApiKey();

  const messages: Array<{
    role: string;
    content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
  }> = [];

  if (params.system_prompt) {
    messages.push({
      role: "system",
      content: params.system_prompt,
    });
  }

  if (params.images && params.images.length > 0) {
    const content: Array<{ type: string; text?: string; image_url?: { url: string } }> = [
      { type: "text", text: params.prompt },
    ];

    for (const image of params.images) {
      content.push({
        type: "image_url",
        image_url: { url: image },
      });
    }

    messages.push({ role: "user", content });
  } else {
    messages.push({ role: "user", content: params.prompt });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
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
      signal: controller.signal,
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
  } finally {
    clearTimeout(timeout);
  }
}

async function generateImage(params: z.infer<typeof GenerateImageSchema>): Promise<string> {
  const apiKey = getApiKey();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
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
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenRouter API error (${response.status}): ${errorText}`);
    }

    const data = await response.json();

    if (data.error) {
      throw new Error(`OpenRouter error: ${data.error.message || JSON.stringify(data.error)}`);
    }

    const images = data.data || [];
    if (images.length === 0) {
      throw new Error("No images generated");
    }

    const results = images.map(
      (img: { url?: string; b64_json?: string; revised_prompt?: string }, index: number) => {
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
      }
    );

    return results.join("\n\n");
  } finally {
    clearTimeout(timeout);
  }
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

async function listModels(params: z.infer<typeof ListModelsSchema>): Promise<string> {
  const apiKey = getApiKey();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000); // 30s timeout for list

  try {
    const response = await fetch(`${OPENROUTER_API_URL}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "https://github.com/ask-another-ai-mcp",
        "X-Title": "Ask Another AI MCP",
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenRouter API error (${response.status}): ${errorText}`);
    }

    const data = await response.json();
    let models: OpenRouterModel[] = data.data || [];

    if (params.filter) {
      const filterLower = params.filter.toLowerCase();
      models = models.filter(
        (model: OpenRouterModel) =>
          model.id.toLowerCase().includes(filterLower) ||
          (model.name && model.name.toLowerCase().includes(filterLower)) ||
          (model.description && model.description.toLowerCase().includes(filterLower))
      );
    }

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
  } finally {
    clearTimeout(timeout);
  }
}

// =============================================================================
// MCP SERVER
// =============================================================================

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

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools };
  });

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
      const errorMessage = sanitizeError(error);
      return {
        content: [{ type: "text", text: `Error: ${errorMessage}` }],
        isError: true,
      };
    }
  });

  return server;
}

// =============================================================================
// HTTP SERVER WITH SECURITY
// =============================================================================

async function main() {
  // Validate required configuration
  if (!process.env.OPENROUTER_API_KEY) {
    console.error("ERROR: OPENROUTER_API_KEY environment variable is required");
    process.exit(1);
  }

  if (!process.env.MCP_AUTH_TOKEN) {
    console.warn("=" .repeat(70));
    console.warn("WARNING: MCP_AUTH_TOKEN is not set!");
    console.warn("The server is running WITHOUT authentication.");
    console.warn("This is NOT recommended for production use.");
    console.warn("Set MCP_AUTH_TOKEN environment variable to enable authentication.");
    console.warn("=".repeat(70));
  }

  const app = express();

  // Trust proxy headers (for platforms like Railway, Render, etc.)
  app.set("trust proxy", 1);

  // Security headers
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'"],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          mediaSrc: ["'self'"],
          frameSrc: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false, // Needed for SSE
      crossOriginOpenerPolicy: { policy: "same-origin" },
      crossOriginResourcePolicy: { policy: "cross-origin" }, // Allow cross-origin for API
      hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true,
      },
      noSniff: true,
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
      xssFilter: true,
    })
  );

  // CORS configuration
  const corsOptions: cors.CorsOptions = {
    origin: ALLOWED_ORIGINS === "*" ? true : ALLOWED_ORIGINS.split(",").map((s) => s.trim()),
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
    maxAge: 86400, // 24 hours
  };
  app.use(cors(corsOptions));

  // Request size limit
  app.use(express.json({ limit: MAX_REQUEST_SIZE }));

  // Rate limiting
  const limiter = rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MS,
    max: RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: getClientIP,
    handler: (req: Request, res: Response) => {
      const ip = getClientIP(req);
      console.warn(`Rate limit exceeded for IP: ${ip}`);
      res.status(429).json({
        error: "Too many requests",
        message: `Rate limit exceeded. Try again in ${Math.ceil(RATE_LIMIT_WINDOW_MS / 1000)} seconds.`,
      });
    },
  });
  app.use(limiter);

  // Request logging middleware
  app.use((req: Request, res: Response, next: NextFunction) => {
    const startTime = Date.now();
    res.on("finish", () => {
      logRequest(req, res.statusCode, Date.now() - startTime);
    });
    next();
  });

  // Connection tracking
  const transports = new Map<string, SSEServerTransport>();

  // Cleanup stale connections periodically
  setInterval(() => {
    const now = Date.now();
    for (const [sessionId, transport] of transports.entries()) {
      // Transport doesn't have a direct way to check if closed,
      // but the response close event handles cleanup
      void sessionId;
      void transport;
      void now;
    }
  }, 60000);

  // Health check endpoint (no auth required)
  app.get("/health", (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      server: "ask-another-ai-mcp",
      version: "1.0.0",
      connections: transports.size,
      uptime: process.uptime(),
    });
  });

  // SSE endpoint for MCP clients
  app.get("/sse", async (req: Request, res: Response) => {
    // Check connection limit
    if (transports.size >= MAX_CONNECTIONS) {
      console.warn(`Connection limit reached (${MAX_CONNECTIONS})`);
      res.status(503).json({ error: "Service temporarily unavailable", message: "Connection limit reached" });
      return;
    }

    // Validate authentication
    if (!validateAuth(req)) {
      const ip = getClientIP(req);
      console.warn(`Authentication failed for IP: ${ip}`);
      res.status(401).json({ error: "Unauthorized", message: "Invalid or missing authentication token" });
      return;
    }

    const ip = getClientIP(req);
    console.log(`New SSE connection from IP: ${ip}`);

    // Create transport and server for this connection
    const transport = new SSEServerTransport("/messages", res);
    const server = createServer();

    // Generate a session ID
    const sessionId = crypto.randomUUID();
    transports.set(sessionId, transport);

    // Clean up on disconnect
    res.on("close", () => {
      console.log(`SSE connection closed: ${sessionId} (IP: ${ip})`);
      transports.delete(sessionId);
    });

    await server.connect(transport);
  });

  // Message endpoint for MCP requests
  app.post("/messages", async (req: Request, res: Response) => {
    // Validate authentication
    if (!validateAuth(req)) {
      const ip = getClientIP(req);
      console.warn(`Authentication failed for IP: ${ip}`);
      res.status(401).json({ error: "Unauthorized", message: "Invalid or missing authentication token" });
      return;
    }

    const sessionId = req.query.sessionId as string;
    if (!sessionId) {
      res.status(400).json({ error: "Bad Request", message: "Missing sessionId query parameter" });
      return;
    }

    // Validate session ID format (UUID)
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(sessionId)) {
      res.status(400).json({ error: "Bad Request", message: "Invalid sessionId format" });
      return;
    }

    const transport = transports.get(sessionId);
    if (!transport) {
      res.status(404).json({ error: "Not Found", message: "Session not found or expired" });
      return;
    }

    await transport.handlePostMessage(req, res);
  });

  // 404 handler
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Not Found", message: "Endpoint not found" });
  });

  // Error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error("Unhandled error:", err);
    res.status(500).json({ error: "Internal Server Error", message: "An unexpected error occurred" });
  });

  // Start listening
  const server = app.listen(PORT, HOST, () => {
    console.log("=".repeat(70));
    console.log("Ask Another AI MCP Server");
    console.log("=".repeat(70));
    console.log(`Server:          http://${HOST}:${PORT}`);
    console.log(`SSE endpoint:    http://${HOST}:${PORT}/sse`);
    console.log(`Messages:        http://${HOST}:${PORT}/messages`);
    console.log(`Health check:    http://${HOST}:${PORT}/health`);
    console.log("-".repeat(70));
    console.log(`Authentication:  ${process.env.MCP_AUTH_TOKEN ? "ENABLED" : "DISABLED (not recommended)"}`);
    console.log(`Rate limit:      ${RATE_LIMIT_MAX_REQUESTS} requests per ${RATE_LIMIT_WINDOW_MS / 1000}s`);
    console.log(`Max connections: ${MAX_CONNECTIONS}`);
    console.log(`Request timeout: ${REQUEST_TIMEOUT_MS / 1000}s`);
    console.log(`Max body size:   ${MAX_REQUEST_SIZE}`);
    console.log(`CORS origins:    ${ALLOWED_ORIGINS}`);
    console.log("=".repeat(70));
  });

  // Graceful shutdown
  const shutdown = () => {
    console.log("\nShutting down gracefully...");
    server.close(() => {
      console.log("Server closed");
      process.exit(0);
    });

    // Force close after 10 seconds
    setTimeout(() => {
      console.error("Forced shutdown after timeout");
      process.exit(1);
    }, 10000);
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
