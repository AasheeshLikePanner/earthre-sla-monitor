import { assertEquals } from "jsr:@std/assert@^1.0.0";
import { fmtLogTime, utcDate } from "../web/lib/format.ts";

Deno.test("log timestamps use the UTC calendar date and time for offsets", () => {
  assertEquals(fmtLogTime("2025-04-17T04:45:00+05:30"), "2025-04-16 23:15");
  assertEquals(fmtLogTime("2025-04-16T23:30:00-03:30"), "2025-04-17 03:00");
  assertEquals(utcDate("2025-04-17T04:45:00+05:30"), "2025-04-16");
});
