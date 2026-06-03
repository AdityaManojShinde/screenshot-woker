import { DurableObject } from "cloudflare:workers";
import * as puppeteer from "@cloudflare/puppeteer";

interface Env {
  MYBROWSER: Fetcher;
  BUCKET: R2Bucket;
  BROWSER: DurableObjectNamespace;
}

interface ScreenshotRequest {
  url: string;
  viewports?: { width: number; height: number }[];
}

//  Main Worker 

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "POST only" }), {
        status: 405,
        headers: { "Content-Type": "application/json" },
      });
    }

    let body: ScreenshotRequest;
    try {
      body = await request.json<ScreenshotRequest>();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (!body.url) {
      return new Response(JSON.stringify({ error: "Missing required field: url" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    try {
      new URL(body.url);
    } catch {
      return new Response(JSON.stringify({ error: `Invalid URL: ${body.url}` }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const obj = env.BROWSER.idFromName("browser");
    const stub = env.BROWSER.get(obj);

    // Reconstruct fresh request — body is already consumed by request.json()
    const forwardRequest = new Request(request.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    return stub.fetch(forwardRequest);
  },
} satisfies ExportedHandler<Env>;

// Constants 

const KEEP_BROWSER_ALIVE_IN_SECONDS = 60;
const ALARM_INTERVAL_MS = 10_000;
const GOTO_TIMEOUT_MS = 15_000;

const DEFAULT_VIEWPORTS: { width: number; height: number }[] = [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768  },
  { width: 1536, height: 864  },
  { width: 360,  height: 640  },
  { width: 414,  height: 896  },
];

// Durable Object 

export class Browser extends DurableObject<Env> {
  private browser?: puppeteer.Browser;
  private keptAliveInSeconds: number = 0;
  private storage: DurableObjectStorage;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    this.storage = state.storage;
  }

  // Browser lifecycle 

  private async ensureBrowser(): Promise<puppeteer.Browser> {
    if (this.browser?.connected) return this.browser;
    console.log("Browser DO: launching new browser instance");
    this.browser = await puppeteer.launch(this.env.MYBROWSER);
    return this.browser;
  }

  // Request handler 

  async fetch(request: Request): Promise<Response> {
    let browser: puppeteer.Browser;
    try {
      browser = await this.ensureBrowser();
    } catch (e) {
      return new Response(JSON.stringify({ error: `Browser launch failed: ${e}` }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = await request.json<ScreenshotRequest>();
    const targetUrl = body.url;
    const viewports = body.viewports ?? DEFAULT_VIEWPORTS;
    const folder = this.buildFolderName();

    this.keptAliveInSeconds = 0;

    const results = await Promise.allSettled(
      viewports.map((vp) => this.screenshotViewport(browser, folder, targetUrl, vp)),
    );

    results.forEach((result, i) => {
      if (result.status === "rejected") {
        console.error(
          `Browser DO: failed ${viewports[i].width}x${viewports[i].height} — ${result.reason}`,
        );
      }
    });

    const failCount = results.filter((r) => r.status === "rejected").length;
    const successCount = results.length - failCount;

    this.keptAliveInSeconds = 0;
    await this.ensureAlarm();

    return new Response(
      JSON.stringify({ folder, url: targetUrl, success: successCount, failed: failCount }),
      { headers: { "Content-Type": "application/json" } },
    );
  }

  // Per-viewport screenshot

  private async screenshotViewport(
    browser: puppeteer.Browser,
    folder: string,
    targetUrl: string,
    vp: { width: number; height: number },
  ): Promise<void> {
    const page = await browser.newPage();
    try {
      await page.setViewport({ width: vp.width, height: vp.height });
      await page.goto(targetUrl, {
        waitUntil: "networkidle0",
        timeout: GOTO_TIMEOUT_MS,
      });
      const screenshot = await page.screenshot({ type: "jpeg", quality: 85 });
      const fileName = `screenshot_${vp.width}x${vp.height}.jpg`;
      await this.env.BUCKET.put(`${folder}/${fileName}`, screenshot);
      console.log(`Browser DO: saved ${folder}/${fileName}`);
    } finally {
      await page.close();
    }
  }

  // Keepalive alarm 

  private async ensureAlarm(): Promise<void> {
    const currentAlarm = await this.storage.getAlarm();
    if (currentAlarm == null) {
      console.log("Browser DO: setting keepalive alarm");
      await this.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
    }
  }

  async alarm(): Promise<void> {
    this.keptAliveInSeconds += 10;
    if (this.keptAliveInSeconds < KEEP_BROWSER_ALIVE_IN_SECONDS) {
      console.log(`Browser DO: alive for ${this.keptAliveInSeconds}s — extending alarm`);
      await this.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
    } else {
      console.log("Browser DO: keepalive expired — closing browser");
      if (this.browser) {
        await this.browser.close();
        this.browser = undefined;
      }
    }
  }

  //  Helpers 

  private buildFolderName(): string {
    const now = new Date();
    const coeff = 1000 * 60 * 5;
    const rounded = new Date(Math.round(now.getTime() / coeff) * coeff);
    return rounded.toString().split(" GMT")[0];
  }
}