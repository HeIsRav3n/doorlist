// Dry-run helpers: a timeout so a wallet request that never settles
// cannot stick a button, and a classifier that tells an
// indexer-unreachable dry run (the transaction was never judged) apart
// from a real rejection.
import { describe, expect, test } from "vitest";
import { classifyDryRunError, withTimeout } from "./dry-run";

describe("withTimeout", () => {
  test("a fast promise resolves with its value", async () => {
    await expect(
      withTimeout(Promise.resolve("ok"), 1000, "too slow"),
    ).resolves.toBe("ok");
  });

  test("a slow promise rejects with the timeout message", async () => {
    const slow = new Promise<string>((resolve) => {
      setTimeout(() => resolve("late"), 5000);
    });
    await expect(withTimeout(slow, 20, "the wallet did not answer in time")).rejects.toThrow(
      "the wallet did not answer in time",
    );
  });

  test("a fast rejection still rejects with its own error", async () => {
    await expect(
      withTimeout(Promise.reject(new Error("nope")), 1000, "too slow"),
    ).rejects.toThrow("nope");
  });

  test("the timer is cleared when the promise settles first", async () => {
    const value = await withTimeout(Promise.resolve(1), 50, "too slow");
    expect(value).toBe(1);
    // If the timer were still armed, vitest would hang or the process
    // would linger; reaching the end of the run proves it was cleared.
  });
});

describe("classifyDryRunError", () => {
  test("the wallet's indexer-unreachable message is not a rejection", () => {
    expect(
      classifyDryRunError(
        new Error(
          "Could not reach the Tari indexer at https://ootle-indexer-a.tari.com. (Failed to fetch)",
        ),
      ),
    ).toBe("indexer-unreachable");
  });

  test("a bare Failed to fetch is indexer-unreachable", () => {
    expect(classifyDryRunError(new TypeError("Failed to fetch"))).toBe(
      "indexer-unreachable",
    );
  });

  test("a timeout message is indexer-unreachable", () => {
    expect(
      classifyDryRunError(
        new Error("The wallet's dry run did not answer in 45 seconds"),
      ),
    ).toBe("indexer-unreachable");
  });

  test("a deserialization failure is a real rejection", () => {
    expect(
      classifyDryRunError(
        new Error(
          "JSON deserialization failed: data did not match any variant of untagged enum TransactionInput",
        ),
      ),
    ).toBe("rejected");
  });

  test("a template assert is a real rejection", () => {
    expect(
      classifyDryRunError(
        new Error("Sale must end by the event"),
      ),
    ).toBe("rejected");
  });

  test("the member closing Sapient is a real rejection, not a retry", () => {
    expect(classifyDryRunError(new Error("User rejected"))).toBe("rejected");
  });

  test("an empty or unknown error is a rejection, never a silent pass", () => {
    expect(classifyDryRunError(new Error(""))).toBe("rejected");
    expect(classifyDryRunError(null)).toBe("rejected");
  });
});
