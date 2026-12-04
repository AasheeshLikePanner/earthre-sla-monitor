import { assertEquals } from "jsr:@std/assert@^1.0.0";
import { parseDashboardParams } from "../web/lib/params.ts";

const options = {
  periodStart: "2025-05-08T00:00:00Z",
  periodEnd: "2025-05-17T00:00:00Z",
  services: ["svc-a"],
  flags: ["invalid_status"],
};

Deno.test("invalid page values are normalized instead of partially parsed", () => {
  for (const page of ["-5", "2abc", "2.5", "1e3", "9007199254740992"]) {
    const result = parseDashboardParams({ page }, options);
    assertEquals(result.params.page, 1);
    assertEquals(result.canonical, "");
  }
  assertEquals(parseDashboardParams({ page: "2" }, options).params.page, 2);
});

Deno.test("dates are validated, clamped, and swapped", () => {
  const invalid = parseDashboardParams({ from: "2025-02-30" }, options);
  assertEquals(invalid.params.from, "2025-05-08");
  const swapped = parseDashboardParams({ from: "2025-06-01", to: "2025-05-10" }, options);
  assertEquals([swapped.params.from, swapped.params.to], ["2025-05-10", "2025-05-16"]);
});
