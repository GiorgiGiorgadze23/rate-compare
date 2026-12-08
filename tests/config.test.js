import { test } from "node:test";
import assert from "node:assert/strict";
import { CLIENT_TYPES, CURRENCIES } from "../src/refresh.js";

test("config lists are arrays of names, not strings", () => {
  assert.deepEqual(CLIENT_TYPES, ["individual"]);
  assert.ok(Array.isArray(CURRENCIES) && CURRENCIES.includes("USD"));
});
