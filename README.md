# Ask Another AI MCP Server

A Model Context Protocol (MCP) server that uses OpenRouter to allow an AI to prompt other AI models. Supports text generation, vision models, and image generation.

## Features

- **Ask Any AI Model**: Send prompts to hundreds of AI models including GPT-4, Claude, Gemini, Llama, Mistral, and more
- **Vision Support**: Pass images to vision-capable models for analysis
- **Image Generation**: Generate images using DALL-E 3, Stable Diffusion, and other image models
- **Model Discovery**: List and search available models with pricing information

## Installation

```bash
npm install
npm run build
```

## Configuration

Set your OpenRouter API key as an environment variable:

```bash
export OPENROUTER_API_KEY="your-api-key-here"
```

Get your API key from [OpenRouter](https://openrouter.ai/keys).

## Usage with Claude Desktop

Add to your Claude Desktop configuration (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "ask-another-ai": {
      "command": "node",
      "args": ["/path/to/ask-another-ai-mcp/dist/index.js"],
      "env": {
        "OPENROUTER_API_KEY": "your-api-key-here"
      }
    }
  }
}
```

## Available Tools

### ask_ai

Send a prompt to another AI model and get a response.

**Parameters:**
- `model` (required): The model ID (e.g., `openai/gpt-4`, `anthropic/claude-3-opus`, `google/gemini-pro`)
- `prompt` (required): The prompt to send to the model
- `system_prompt` (optional): System prompt to set the AI's behavior
- `max_tokens` (optional): Maximum response tokens (default: 4096)
- `temperature` (optional): Response randomness 0-2 (default: 0.7)
- `images` (optional): Array of image URLs or base64 images for vision models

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
- `prompt` (required): Description of the image to generate
- `model` (optional): Image model to use (default: `openai/dall-e-3`)
- `size` (optional): Image dimensions (default: `1024x1024`)
- `quality` (optional): `standard` or `hd` (default: `standard`)
- `n` (optional): Number of images (default: 1)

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
- `filter` (optional): Search string to filter models (e.g., `gpt`, `claude`, `image`)

**Example:**
```json
{
  "filter": "claude"
}
```

## Popular Models

### Text Models
- `openai/gpt-4-turbo` - OpenAI's latest GPT-4 Turbo
- `anthropic/claude-3-opus` - Anthropic's most capable model
- `anthropic/claude-3-sonnet` - Balanced performance and speed
- `google/gemini-pro` - Google's Gemini Pro
- `meta-llama/llama-3-70b-instruct` - Meta's Llama 3 70B

### Vision Models
- `openai/gpt-4-vision-preview` - GPT-4 with vision
- `anthropic/claude-3-opus` - Claude 3 with vision
- `google/gemini-pro-vision` - Gemini with vision

### Image Generation
- `openai/dall-e-3` - DALL-E 3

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
