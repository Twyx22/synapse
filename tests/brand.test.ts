import test from "node:test";
import assert from "node:assert/strict";
import { brandHeading } from "../src/brand.ts";

test("terminal branding never changes redirected output or dumb terminals", () => {
  const title = "Synapse diagnostics v2.1.0-rc.1";
  assert.equal(brandHeading(title, false, {}), title);
  assert.equal(brandHeading(title, true, { TERM: "dumb" }), title);
});

test("interactive brand is ASCII with optional color and honors NO_COLOR", () => {
  const title = "SYNAPSE LIVE";
  assert.equal(brandHeading(title, true, {}), "\x1b[36m>--<>--<\x1b[0m  SYNAPSE LIVE");
  assert.equal(brandHeading(title, true, { NO_COLOR: "" }), ">--<>--<  SYNAPSE LIVE");
});
