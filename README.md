# Responsive Screenshot Worker

A Cloudflare Worker that captures responsive screenshots of web pages across multiple device sizes using Puppeteer. Screenshots are saved to R2 storage with automatic timestamp-based organization.

## Features

- 🖼️ **Automated Screenshots** — Captures screenshots at 5 responsive breakpoints
- ⚡ **Parallel Processing** — Optimized for speed with concurrent screenshot capture
- 💾 **R2 Integration** — Stores screenshots in Cloudflare R2 with organized folder structure
- 🔄 **Browser Reuse** — Maintains browser instance for 60 seconds to avoid startup overhead
- 📱 **Responsive Testing** — Tests at common device breakpoints:
  - Desktop: 1920x1080, 1366x768, 1536x864
  - Mobile: 360x640, 414x896

## Prerequisites

- Node.js 18+
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/install-and-update/)
- Cloudflare account

## Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Wrangler

Update `wrangler.jsonc` with your R2 bucket name and Durable Object binding:

```jsonc
{
  "name": "practice-worker-1",
  "main": "src/index.ts",
  "compatibility_date": "2024-12-04",
  "env": {
    "production": {
      "name": "practice-worker-1-prod"
    }
  },
  "bindings": [
    {
      "name": "BUCKET",
      "type": "r2",
      "bucket_name": "your-r2-bucket-name"
    },
    {
      "name": "BROWSER",
      "type": "durable_object",
      "class_name": "Browser",
      "script_name": "practice-worker-1"
    },
    {
      "name": "MYBROWSER",
      "type": "browser",
      "binding_name": "MYBROWSER"
    }
  ]
}
```

## Development

### Local Development

```bash
npm run dev
```

Server runs on `http://127.0.0.1:8787`

### Testing

```bash
npm test
```

Or with watch mode:

```bash
npm test -- --watch
```

## Usage

### Making a Request

Send a POST request to trigger screenshot capture:

```bash
curl -X POST http://127.0.0.1:8787
```

The worker will:
1. Launch a Puppeteer browser instance (or reuse existing)
2. Navigate to `https://workers.cloudflare.com/`
3. Capture 5 responsive screenshots in parallel
4. Save them to R2 under a timestamped folder (5-minute intervals)
5. Return a success response

### Response

```
Success: 200 OK
Response body: "success"
```

Screenshots are saved with the format:
```
{timestamp}/{screenshot_widthxheight}.jpg
```

Example:
```
2026-06-03 12:30:00/screenshot_1920x1080.jpg
2026-06-03 12:30:00/screenshot_1366x768.jpg
2026-06-03 12:30:00/screenshot_1536x864.jpg
2026-06-03 12:30:00/screenshot_360x640.jpg
2026-06-03 12:30:00/screenshot_414x896.jpg
```

## Architecture

### Main Handler

The main Worker handler receives requests and delegates to a Durable Object:

```typescript
export default {
  async fetch(request, env): Promise<Response> {
    const obj = env.BROWSER.getByName("browser");
    const resp = await obj.fetch(request.clone());
    return resp;
  },
}
```

### Browser Durable Object

The `Browser` Durable Object manages:
- **Browser Lifecycle** — Launches and maintains browser instance
- **Screenshot Capture** — Takes screenshots at multiple viewports
- **R2 Storage** — Uploads images to R2 bucket
- **Alarm System** — Keeps browser alive for 60 seconds between requests, then closes it

## Performance

- **First request**: ~15-17 seconds (browser startup + screenshots)
- **Subsequent requests**: ~5-8 seconds (browser reused, parallel screenshots)
- **Parallel optimization**: All 5 screenshots captured concurrently after single page load

## Deployment

### Deploy to Cloudflare

```bash
npm run deploy
```

This deploys to your configured Cloudflare account. Make sure:
- You've authenticated with `wrangler login`
- Your Cloudflare account has the necessary resources (R2 bucket, Durable Objects enabled)

### Environment Variables

Set production environment variables via Wrangler:

```bash
wrangler secret put SECRET_NAME
```

## Error Handling

The worker handles:
- **Browser launch failures** → Returns 500 with "Browser launch failed"
- **Network timeouts** → Gracefully closes browser instance
- **Browser disconnections** → Relaunches on next request

## Troubleshooting

### "Browser launch failed"
Check that Browser Run binding is properly configured in `wrangler.jsonc`

### Slow performance
- Ensure browser reuse is working (check logs for "Starting new instance" frequency)
- Reduce number of screenshots or use faster pages for testing

### R2 upload errors
- Verify R2 bucket name in bindings
- Check bucket permissions in Cloudflare dashboard

## Advanced Configuration

### Change Screenshot URL

Edit [src/index.ts](src/index.ts#L68) line 68:

```typescript
await page.goto("https://your-site.com/", {
  waitUntil: "domcontentloaded",
});
```

### Adjust Breakpoints

Modify the `width` and `height` arrays in [src/index.ts](src/index.ts#L36):

```typescript
const width: number[] = [1920, 1366, 1536, 360, 414];
const height: number[] = [1080, 768, 864, 640, 896];
```

### Extend Browser Lifetime

Change `KEEP_BROWSER_ALIVE_IN_SECONDS` in [src/index.ts](src/index.ts#L21):

```typescript
const KEEP_BROWSER_ALIVE_IN_SECONDS = 120; // 2 minutes instead of 60
```

## References

- [Cloudflare Workers](https://developers.cloudflare.com/workers/)
- [Durable Objects](https://developers.cloudflare.com/durable-objects/)
- [Puppeteer on Cloudflare](https://developers.cloudflare.com/workers/platform/browser-rendering/)
- [R2 Storage](https://developers.cloudflare.com/r2/)

## License

MIT

# Author
Aditya Shinde