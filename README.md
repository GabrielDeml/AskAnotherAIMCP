# Ask Another AI - Secure Remote MCP Server

A secure, production-ready Model Context Protocol (MCP) server that uses OpenRouter to allow an AI to prompt other AI models. Supports text generation, vision models, and image generation.

## Security Features

- **Bearer Token Authentication**: Secure access with timing-safe token comparison
- **Rate Limiting**: Configurable per-IP rate limits to prevent abuse
- **Request Size Limits**: Protection against payload-based attacks
- **Security Headers**: Full Helmet.js protection (HSTS, CSP, XSS, etc.)
- **Input Validation**: Strict Zod schemas with length limits and format validation
- **Request Timeouts**: Prevents resource exhaustion from long-running requests
- **Connection Limits**: Maximum concurrent connection enforcement
- **Request Logging**: Full audit trail with IP tracking
- **Graceful Shutdown**: Clean connection handling on termination
- **Error Sanitization**: Prevents information leakage in error responses

## Quick Start

### 1. Install Dependencies

```bash
npm install
npm run build
```

### 2. Set Environment Variables

```bash
# Required
export OPENROUTER_API_KEY="your-openrouter-api-key"

# Required for production - generate a strong random token
export MCP_AUTH_TOKEN="$(openssl rand -hex 32)"

# Optional configuration
export PORT=3000
export ALLOWED_ORIGINS="https://your-app.com"
```

### 3. Start the Server

```bash
npm start
```

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `OPENROUTER_API_KEY` | Yes | - | Your OpenRouter API key |
| `MCP_AUTH_TOKEN` | **Yes*** | - | Bearer token for client authentication |
| `PORT` | No | `3000` | Server port |
| `HOST` | No | `0.0.0.0` | Server host |
| `ALLOWED_ORIGINS` | No | `*` | CORS allowed origins (comma-separated) |
| `RATE_LIMIT_WINDOW_MS` | No | `60000` | Rate limit window (ms) |
| `RATE_LIMIT_MAX_REQUESTS` | No | `60` | Max requests per window |
| `MAX_CONNECTIONS` | No | `100` | Maximum concurrent SSE connections |
| `REQUEST_TIMEOUT_MS` | No | `120000` | Request timeout (ms) |
| `MAX_REQUEST_SIZE` | No | `1mb` | Maximum request body size |

*The server will run without `MCP_AUTH_TOKEN` but will display security warnings. **Always set this in production.**

## Deployment

### Docker

```bash
docker build -t ask-another-ai-mcp .

docker run -p 3000:3000 \
  -e OPENROUTER_API_KEY="your-api-key" \
  -e MCP_AUTH_TOKEN="your-secret-token" \
  -e ALLOWED_ORIGINS="https://your-app.com" \
  ask-another-ai-mcp
```

### Docker Compose

```yaml
version: '3.8'
services:
  mcp-server:
    build: .
    ports:
      - "3000:3000"
    environment:
      - OPENROUTER_API_KEY=${OPENROUTER_API_KEY}
      - MCP_AUTH_TOKEN=${MCP_AUTH_TOKEN}
      - ALLOWED_ORIGINS=https://your-app.com
      - RATE_LIMIT_MAX_REQUESTS=30
    restart: unless-stopped
```

### Railway / Render / Fly.io

1. Connect your GitHub repository
2. Set environment variables:
   - `OPENROUTER_API_KEY`: Your OpenRouter API key
   - `MCP_AUTH_TOKEN`: A strong random token (use `openssl rand -hex 32`)
   - `ALLOWED_ORIGINS`: Your frontend domain(s)
3. Deploy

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

```javascript
const eventSource = new EventSource('https://your-server.com/sse', {
  headers: {
    'Authorization': 'Bearer your-secret-token'
  }
});
```

## API Endpoints

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/health` | GET | No | Health check with connection stats |
| `/sse` | GET | Yes | SSE endpoint for MCP connection |
| `/messages` | POST | Yes | Send MCP messages |

## Available Tools

### ask_ai

Send a prompt to another AI model.

| Parameter | Type | Required | Limits | Description |
|-----------|------|----------|--------|-------------|
| `model` | string | Yes | 1-100 chars | Model ID (e.g., `openai/gpt-4`) |
| `prompt` | string | Yes | 1-100K chars | The prompt to send |
| `system_prompt` | string | No | Max 50K chars | System prompt |
| `max_tokens` | number | No | 1-128000 | Max response tokens |
| `temperature` | number | No | 0-2 | Response randomness |
| `images` | string[] | No | Max 10 items | Image URLs or base64 |

### generate_image

Generate images using AI models.

| Parameter | Type | Required | Limits | Description |
|-----------|------|----------|--------|-------------|
| `prompt` | string | Yes | 1-4000 chars | Image description |
| `model` | string | No | - | Model (default: `openai/dall-e-3`) |
| `size` | enum | No | - | `256x256`, `512x512`, `1024x1024`, `1792x1024`, `1024x1792` |
| `quality` | enum | No | - | `standard` or `hd` |
| `n` | number | No | 1-4 | Number of images |

### list_models

List available AI models.

| Parameter | Type | Required | Limits | Description |
|-----------|------|----------|--------|-------------|
| `filter` | string | No | Max 100 chars | Search filter |

## Security Best Practices

### Token Generation

Generate a strong authentication token:

```bash
# Linux/macOS
openssl rand -hex 32

# Or using Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Production Checklist

- [ ] Set `MCP_AUTH_TOKEN` to a strong random value
- [ ] Set `NODE_ENV=production`
- [ ] Configure `ALLOWED_ORIGINS` to your specific domains
- [ ] Use HTTPS (via reverse proxy or platform)
- [ ] Set appropriate rate limits for your use case
- [ ] Monitor logs for suspicious activity
- [ ] Rotate tokens periodically

### CORS Configuration

For production, restrict CORS to your specific domains:

```bash
export ALLOWED_ORIGINS="https://app.example.com,https://admin.example.com"
```

### Rate Limiting

Adjust rate limits based on expected usage:

```bash
# Stricter limits for public APIs
export RATE_LIMIT_MAX_REQUESTS=20
export RATE_LIMIT_WINDOW_MS=60000

# Higher limits for trusted clients
export RATE_LIMIT_MAX_REQUESTS=100
export RATE_LIMIT_WINDOW_MS=60000
```

## Monitoring

### Health Check

```bash
curl https://your-server.com/health
```

Response:
```json
{
  "status": "ok",
  "server": "ask-another-ai-mcp",
  "version": "1.0.0",
  "connections": 5,
  "uptime": 3600.123
}
```

### Logs

The server logs all requests with:
- Timestamp
- HTTP method and path
- Response status code
- Duration (ms)
- Client IP address

Example:
```
[2024-01-15T10:30:45.123Z] POST /messages - 200 - 1523ms - IP: 192.168.1.100
```

## Development

```bash
# Install dependencies
npm install

# Run in development mode
npm run dev

# Build for production
npm run build

# Start production server
npm start
```

## License

MIT
