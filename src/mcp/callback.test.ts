import { describe, expect, it, vi } from "vitest";

import { validateRequest } from "./auth.js";
import { policyCallback } from "./callback.js";

describe("bounded policy callbacks", () => {
  it("returns values and propagates errors", async () => {
    expect(await policyCallback(() => 1)).toBe(1);
    await expect(
      policyCallback(() => {
        throw new Error("secret");
      }),
    ).rejects.toThrow("secret");
  });

  it("times out after exactly 10 seconds and cleans its timer", async () => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const result = policyCallback(
        () =>
          new Promise<never>(() => {
            /* A host callback that never settles, on purpose. */
          }),
      ).finally(() => {
        settled = true;
      });
      const assertion = expect(result).rejects.toThrow(
        "Policy callback timed out",
      );
      await vi.advanceTimersByTimeAsync(9999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await assertion;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("masks thrown auth and token resolution errors", async () => {
    const request = new Request("https://example.com", {
      headers: { authorization: "Bearer secret" },
    });
    for (const auth of [
      {
        validate: () => {
          throw new Error("secret");
        },
      },
      {
        convexToken: () => {
          throw new Error("secret");
        },
        validate: () => true,
      },
    ]) {
      const result = await validateRequest(request, auth);
      expect(result.valid).toBe(false);
      if (result.valid) throw new Error("Expected rejection");
      expect(await result.response.text()).toBe(
        '{"error":"Authentication failed."}',
      );
    }
  });
});
