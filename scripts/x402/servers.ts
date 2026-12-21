// The two local servers of the x402 demo: a facilitator (/supported, /verify, /settle) that runs the patched
// Stellar verifier, and a resource server with one paid endpoint, GET /report. Testnet only.
//
// Both listen on 127.0.0.1 only, on a free port chosen by the system. The protocol code is the official
// @x402/core and @x402/stellar 2.34.0; the one changed part is the scheme class passed to startFacilitator.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { x402Facilitator } from "@x402/core/facilitator";
import { HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer, type HTTPAdapter, type HTTPResponseInstructions } from "@x402/core/server";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { createEd25519Signer } from "@x402/stellar";
import type { ExactStellarScheme } from "@x402/stellar/exact/facilitator";
import { ExactStellarScheme as ExactStellarServer } from "@x402/stellar/exact/server";

const HOST = "127.0.0.1";
const NETWORK = "stellar:testnet";
const MAX_BODY_BYTES = 64 * 1024;
const MAX_TIMEOUT_SECONDS = 120;

export interface RunningServer {
  readonly url: string;
  close(): Promise<void>;
}

/** What the facilitator answered, in order. */
export interface FacilitatorCall {
  readonly path: "/verify" | "/settle";
  readonly ok: boolean;
  readonly reason: string | null;
  readonly transaction: string | null;
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;

async function listen(handler: Handler): Promise<RunningServer> {
  const server = http.createServer((req, res) => {
    handler(req, res).catch((e: unknown) => {
      console.error(`[server] ${req.method} ${req.url}: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) json(res, 500, { error: "internal error" });
      else res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://${HOST}:${port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((e) => (e ? reject(e) : resolve()));
        server.closeAllConnections();
      }),
  };
}

function json(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > MAX_BODY_BYTES) throw new Error("request body too large");
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Facilitator: verifies payments by simulation and settles them from its own funded account. */
export async function startFacilitator(scheme: ExactStellarScheme): Promise<RunningServer & { calls: FacilitatorCall[] }> {
  const facilitator = new x402Facilitator().register(NETWORK, scheme);
  const calls: FacilitatorCall[] = [];
  const server = await listen(async (req, res) => {
    if (req.method === "GET" && req.url === "/supported") return json(res, 200, facilitator.getSupported());
    if (req.method !== "POST" || (req.url !== "/verify" && req.url !== "/settle")) return json(res, 404, { error: "not found" });
    const { paymentPayload, paymentRequirements } = (await readJson(req)) as { paymentPayload: PaymentPayload; paymentRequirements: PaymentRequirements };
    if (req.url === "/verify") {
      const r = await facilitator.verify(paymentPayload, paymentRequirements);
      calls.push({ path: "/verify", ok: r.isValid, reason: r.invalidReason ?? null, transaction: null });
      return json(res, 200, r);
    }
    const r = await facilitator.settle(paymentPayload, paymentRequirements);
    calls.push({ path: "/settle", ok: r.success, reason: r.errorReason ?? null, transaction: r.transaction || null });
    return json(res, 200, r);
  });
  return { ...server, calls };
}

export const facilitatorSigner = (secret: string) => createEd25519Signer(secret, NETWORK);

export interface Offer {
  readonly facilitatorUrl: string;
  readonly asset: string;
  /** Price in the asset's smallest unit. */
  readonly amount: bigint;
  readonly payTo: string;
  /** Produces the paid content. Runs after the payment is verified; the response is sent after settlement. */
  content(): Promise<unknown>;
}

/** Resource server: GET /report answers 402 with the price, and the report once the payment is settled. */
export async function startResourceServer(offer: Offer): Promise<RunningServer> {
  const core = new x402ResourceServer(new HTTPFacilitatorClient({ url: offer.facilitatorUrl })).register(NETWORK, new ExactStellarServer());
  const paid = new x402HTTPResourceServer(core, {
    "GET /report": {
      accepts: {
        scheme: "exact",
        network: NETWORK,
        payTo: offer.payTo,
        price: { asset: offer.asset, amount: offer.amount.toString() },
        maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
      },
      description: "Halyard x402 demo report",
      mimeType: "application/json",
    },
  });
  await paid.initialize();

  const reply = (res: http.ServerResponse, r: HTTPResponseInstructions) => json(res, r.status, r.body ?? {}, r.headers);
  return listen(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? HOST}`);
    if (req.method !== "GET" || url.pathname !== "/report") return json(res, 404, { error: "not found" });
    const header = (name: string) => {
      const v = req.headers[name.toLowerCase()];
      return Array.isArray(v) ? v[0] : v;
    };
    const adapter: HTTPAdapter = {
      getHeader: header,
      getMethod: () => "GET",
      getPath: () => url.pathname,
      getUrl: () => url.href,
      getAcceptHeader: () => header("accept") ?? "",
      getUserAgent: () => header("user-agent") ?? "",
    };
    const request = { adapter, path: url.pathname, method: "GET" };
    const result = await paid.processHTTPRequest(request);
    if (result.type === "payment-error") return reply(res, result.response);
    // Fail closed: this endpoint has no free path.
    if (result.type !== "payment-verified") return json(res, 500, { error: "payment required" });
    const body = await offer.content();
    const settled = await paid.processSettlement(result.paymentPayload, result.paymentRequirements, result.declaredExtensions, {
      request,
      responseBody: Buffer.from(JSON.stringify(body)),
    });
    if (!settled.success) return reply(res, settled.response);
    json(res, 200, body, settled.headers);
  });
}
