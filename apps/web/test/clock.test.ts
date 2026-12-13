import { afterEach, describe, expect, it } from "vitest";
import { serverNow, syncServerClock } from "../src/games/shared.ts";

describe("server clock offset for countdowns", () => {
  afterEach(() => syncServerClock(Date.now()));

  it("follows the server when the phone's clock runs behind", () => {
    const received = Date.now();
    syncServerClock(received + 12_000, received);
    expect(serverNow() - Date.now()).toBeGreaterThanOrEqual(11_990);
    expect(serverNow() - Date.now()).toBeLessThanOrEqual(12_000);
  });

  it("follows the server when the phone's clock runs ahead", () => {
    const received = Date.now();
    syncServerClock(received - 30_000, received);
    expect(Date.now() - serverNow()).toBeGreaterThanOrEqual(29_990);
  });

  it("ignores views without a server time", () => {
    const received = Date.now();
    syncServerClock(received + 5_000, received);
    syncServerClock(undefined);
    expect(serverNow() - Date.now()).toBeGreaterThanOrEqual(4_990);
  });
});
