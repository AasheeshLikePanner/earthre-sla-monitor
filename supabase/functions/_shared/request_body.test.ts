import { assertEquals } from "jsr:@std/assert";
import { readUploadBody } from "./request_body.ts";

Deno.test("bounded upload reader preserves input at the limit", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2]));
      controller.enqueue(new Uint8Array([3]));
      controller.close();
    },
  });
  assertEquals(await readUploadBody(body, 3, 8), new Uint8Array([1, 2, 3]));
});

Deno.test("bounded upload reader drains excess without retaining it", async () => {
  let read = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (read++ === 3) controller.close();
      else controller.enqueue(new Uint8Array(3));
    },
  });
  assertEquals(await readUploadBody(body, 3, 10), null);
  assertEquals(read, 4);
});

Deno.test("bounded upload reader stops after its drain budget", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(new Uint8Array(4)); },
    cancel() { cancelled = true; },
  });
  assertEquals(await readUploadBody(body, 3, 7), null);
  assertEquals(cancelled, true);
});
