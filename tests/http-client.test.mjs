import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { PromptellaSDK } from "../dist/index.js";

const originalFetch = globalThis.fetch;
const apiKey = `sk_live_${"a".repeat(32)}`;
const projectId = `proj_${"b".repeat(24)}`;

function makeSdk(options = {}) {
  return new PromptellaSDK({
    apiKey,
    projectId,
    baseUrl: "https://api.example.test",
    ...options,
  });
}

function jsonResponse(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("SDK credential exposure", () => {
  it("protects credentials in snapshots and never forwards them automatically on redirect", async () => {
    const sdk = makeSdk({ headers: { "x-API-key": apiKey, Cookie: "private" } });
    assert.equal(sdk.httpClient.getConfig().headers.Cookie, "[REDACTED]");
    assert.equal(JSON.stringify(sdk.httpClient.getConfig()).includes(apiKey), false);
    let event;
    sdk.on("request", data => { event = data; });
    globalThis.fetch = async (_url, options) => {
      assert.equal(options.redirect, "manual");
      assert.equal(options.headers.Authorization, `Bearer ${apiKey}`);
      return jsonResponse({ suggestions: [] });
    };
    await sdk.enhancePrompt("hello");
    assert.equal(JSON.stringify(event).includes(apiKey), false);
    assert.throws(() => makeSdk({ baseUrl: "https://api.example.test/?token=example" }));
    assert.throws(() => makeSdk({ baseUrl: "https://user:example@api.example.test" }));
  });

  it("redacts auth and secret headers in request events without changing the real request", async () => {
    let sentHeaders;
    globalThis.fetch = async (_url, options) => {
      sentHeaders = options.headers;
      return jsonResponse({ suggestions: [] });
    };
    const sdk = makeSdk({
      headers: {
        Authorization: "Bearer custom-auth-secret",
        "X-Api-Key": "custom-api-secret",
        "X-Trace-Id": "trace-123",
      },
    });
    let requestEvent;
    sdk.on("request", (event) => { requestEvent = event; });

    await sdk.enhancePrompt("hello");

    assert.equal(sentHeaders.Authorization, "Bearer custom-auth-secret");
    assert.equal(requestEvent.headers.Authorization, "[REDACTED]");
    assert.equal(requestEvent.headers["X-Api-Key"], "[REDACTED]");
    assert.equal(requestEvent.headers["X-Trace-Id"], "trace-123");
    assert.equal(JSON.stringify(requestEvent).includes("custom-auth-secret"), false);
    assert.equal(JSON.stringify(requestEvent).includes("custom-api-secret"), false);
  });

  it("masks the internal API key config and returns a defensive headers copy", () => {
    const sdk = makeSdk({ headers: { "X-Trace-Id": "trace-123" } });
    const internalConfig = sdk.httpClient.getConfig();

    assert.equal(internalConfig.apiKey, "[REDACTED]");
    internalConfig.headers["X-Trace-Id"] = "mutated";
    assert.equal(sdk.httpClient.getConfig().headers["X-Trace-Id"], "trace-123");
    assert.equal("apiKey" in sdk.getConfig(), false);
  });
});

describe("SDK transport configuration and responses", () => {
  it("rejects non-HTTPS base URLs", () => {
    assert.throws(
      () => makeSdk({ baseUrl: "http://api.example.test" }),
      /https:\/\/$/,
    );
  });

  it("parses JSON, returns raw non-JSON bodies, and handles empty success responses", async () => {
    const responses = [
      jsonResponse({ value: 7 }),
      new Response("upstream maintenance"),
      new Response(null, { status: 204 }),
    ];
    globalThis.fetch = async () => responses.shift();
    const sdk = makeSdk();

    assert.deepEqual(await sdk.enhancePrompt("json"), { value: 7 });
    assert.deepEqual(await sdk.enhancePrompt("text"), { raw: "upstream maintenance" });
    assert.deepEqual(await sdk.enhancePrompt("empty"), {});
  });

  it("aborts the underlying request when its timeout expires", async () => {
    let signal;
    globalThis.fetch = async (_url, options) => {
      signal = options.signal;
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        }, { once: true });
      });
    };
    const sdk = makeSdk({ timeout: 1000 });

    await assert.rejects(sdk.enhancePrompt("timeout"), (error) =>
      error.code === "TIMEOUT_ERROR",
    );
    assert.equal(signal.aborted, true);
  });

  it("keeps the timeout active while reading a response body", async () => {
    let signal;
    globalThis.fetch = async (_url, options) => {
      signal = options.signal;
      return new Response(new ReadableStream({
        start() {},
      }));
    };
    const sdk = makeSdk({ timeout: 1000 });

    await assert.rejects(sdk.enhancePrompt("stalled body"), (error) =>
      error.code === "TIMEOUT_ERROR",
    );
    assert.equal(signal.aborted, true);
  });
});
