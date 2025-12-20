# Ask Another AI - Remote MCP Server

A remote Model Context Protocol (MCP) server that uses OpenRouter to allow an AI to prompt other AI models. Supports text generation, vision models, and image generation.

## Features

- **Remote HTTP Server**: Publicly accessible MCP server with SSE transport
- **Ask Any AI Model**: Send prompts to hundreds of AI models including GPT-4, Claude, Gemini, Llama, and more
- **Vision Support**: Pass images to vision-capable models for analysis
- **Image Generation**: Generate images using DALL-E 3, Stable Diffusion, and other image models
- **Model Discovery**: List and search available models with pricing information
- **Optional Authentication**: Secure with Bearer token authentication

## Quick Start

### 1. Install Dependencies

```bash
npm install
npm run build
```

### 2. Set Environment Variables

```bash
export OPENROUTER_API_KEY="your-openrouter-api-key"
export MCP_AUTH_TOKEN="your-secret-token"  # Optional: for authentication
export PORT=3000                            # Optional: default is 3000
```

Get your OpenRouter API key from [OpenRouter](https://openrouter.ai/keys).

### 3. Start the Server

```bash
npm start
```

The server will be available at `http://localhost:3000`.

## Deployment

### Docker

```bash
docker build -t ask-another-ai-mcp .
docker run -p 3000:3000 \
  -e OPENROUTER_API_KEY="your-api-key" \
  -e MCP_AUTH_TOKEN="your-secret-token" \
  ask-another-ai-mcp
```

### Railway / Render / Fly.io

1. Connect your GitHub repository
2. Set environment variables:
   - `OPENROUTER_API_KEY`: Your OpenRouter API key
   - `MCP_AUTH_TOKEN`: (Optional) Secret token for authentication
   - `PORT`: Will be set automatically by most platforms

### Manual Deployment

```bash
npm install
npm run build
PORT=3000 OPENROUTER_API_KEY="..." npm start
```

## Connecting MCP Clients

### Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "ask-another-ai": {
      "url": "https://your-server.com/sse",
      "headers": {
        "Authorization": "Bearer your-secret-token"
      }
    }
  }
}
```

### Programmatic Access

Connect via SSE:

```javascript
// Connect to SSE endpoint
const eventSource = new EventSource('https://your-server.com/sse', {
  headers: {
    'Authorization': 'Bearer your-secret-token'
  }
});

// Send messages to /messages endpoint with sessionId
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/sse` | GET | SSE endpoint for MCP connection |
| `/messages` | POST | Send MCP messages (requires `sessionId` query param) |
| `/health` | GET | Health check endpoint |

## Available Tools

### ask_ai

Send a prompt to another AI model and get a response.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `model` | string | Yes | Model ID (e.g., `openai/gpt-4`, `anthropic/claude-3-opus`) |
| `prompt` | string | Yes | The prompt to send |
| `system_prompt` | string | No | System prompt for AI behavior |
| `max_tokens` | number | No | Max response tokens (default: 4096) |
| `temperature` | number | No | Randomness 0-2 (default: 0.7) |
| `images` | string[] | No | Image URLs or base64 for vision models |

**Example:**
```json
{
  "model": "openai/gpt-4",
  "prompt": "Explain quantum computing in simple terms",
  "system_prompt": "You are a helpful science teacher",
  "temperature": 0.5
}
```

### generate_image

Generate images using AI image generation models.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `prompt` | string | Yes | Description of the image to generate |
| `model` | string | No | Image model (default: `openai/dall-e-3`) |
| `size` | string | No | Image dimensions (default: `1024x1024`) |
| `quality` | string | No | `standard` or `hd` (default: `standard`) |
| `n` | number | No | Number of images (default: 1) |

**Example:**
```json
{
  "prompt": "A futuristic city with flying cars at sunset, digital art",
  "model": "openai/dall-e-3",
  "size": "1792x1024",
  "quality": "hd"
}
```

### list_models

List available AI models from OpenRouter.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `filter` | string | No | Search string (e.g., `gpt`, `claude`, `image`) |

**Example:**
```json
{
  "filter": "claude"
}
```

## Popular Models

### Text Models
- `openai/gpt-4-turbo` - OpenAI's GPT-4 Turbo
- `anthropic/claude-3-opus` - Anthropic's most capable model
- `anthropic/claude-3-sonnet` - Balanced performance and speed
- `google/gemini-pro` - Google's Gemini Pro
- `meta-llama/llama-3.1-70b-instruct` - Meta's Llama 3.1 70B

### Vision Models
- `openai/gpt-4-vision-preview` - GPT-4 with vision
- `anthropic/claude-3-opus` - Claude 3 with vision
- `google/gemini-pro-vision` - Gemini with vision

### Image Generation
- `openai/dall-e-3` - DALL-E 3

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `OPENROUTER_API_KEY` | Yes | Your OpenRouter API key |
| `MCP_AUTH_TOKEN` | No | Bearer token for client authentication |
| `PORT` | No | Server port (default: 3000) |
| `HOST` | No | Server host (default: 0.0.0.0) |

## Security

- Set `MCP_AUTH_TOKEN` to require Bearer token authentication
- Use HTTPS in production (via reverse proxy or platform)
- Rate limiting should be configured at the infrastructure level

## Development

```bash
# Install dependencies
npm install

# Run in development mode with hot reload
npm run dev

# Build for production
npm run build

# Start production server
npm start
```

## License

MIT
