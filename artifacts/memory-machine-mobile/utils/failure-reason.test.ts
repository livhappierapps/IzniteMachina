import assert from "node:assert/strict";
import test from "node:test";
import { failureReason, responseReason, restoreSucceeded } from "./failure-reason";

test("server messages are shown, machine codes are not", async () => {
  assert.equal(failureReason({ status: 400, data: { error: "Title is too long" } }), "Title is too long");
  assert.match(failureReason({ status: 500, data: { error: "Internal server error" } }), /error 500/);
  assert.match(failureReason({ status: 405, data: { error: "direct_delete_disabled" } }), /error 405/);
  assert.equal(
    await responseReason(new Response(JSON.stringify({ error: "some_code", message: "Readable" }), { status: 409 })),
    "Readable",
  );
  assert.match(await responseReason(new Response("<html>", { status: 502 })), /error 502/);
});

test("expired sessions and network failures get their own reason", () => {
  assert.match(failureReason({ status: 401, data: { error: "Unauthorized" } }), /session has expired/);
  assert.match(failureReason(new TypeError("Network request failed")), /Couldn't reach the server/);
});

test("a snapshot restore only succeeds on an explicit done event", () => {
  assert.equal(restoreSucceeded('data: {"restored":1,"total":1}\n\ndata: {"done":true}\n\n'), true);
  assert.equal(restoreSucceeded('data: {"error":"Restore failed"}\n\n'), false);
  assert.equal(restoreSucceeded(""), false);
});
