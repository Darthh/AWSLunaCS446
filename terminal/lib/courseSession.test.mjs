import test from "node:test";
import assert from "node:assert/strict";
import { passwordStrength } from "../components/courseSession.mjs";

test("sign-up password needs 8+ characters, a number and a Cognito symbol", () => {
  assert.deepEqual(passwordStrength(""), { ok: false, score: 0, label: "Too short" });
  assert.equal(passwordStrength("abc1!").label, "Too short");
  assert.equal(passwordStrength("abcdefgh").label, "Add a number");
  assert.equal(passwordStrength("abcdefg1").label, "Add a symbol");
  // "€" is not one of Cognito's symbols, so the pool would refuse it.
  assert.equal(passwordStrength("abcdefg1€").ok, false);
  assert.deepEqual(passwordStrength("abcdef1!"), { ok: true, score: 3, label: "Good" });
  assert.deepEqual(passwordStrength("Abcdef1!"), { ok: true, score: 4, label: "Strong" });
});
