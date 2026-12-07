/**
 * Page reader + filler checks on the saved fixtures, in a real Chromium.
 *
 *   npm i --no-save --prefix /tmp/tf-pw playwright-core   # once
 *   npx --prefix /tmp/tf-pw playwright-core install chromium   # once, or set CHROME=/path/to/chrome
 *   NODE_PATH=/tmp/tf-pw/node_modules node extension/test/pages.test.js
 *
 * No server and no network: fixtures load from disk; the Google Forms editor URL is faked.
 */
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright-core");

const EXT = path.resolve(__dirname, "..");
const FIX = path.join(__dirname, "fixtures");
const SCRIPTS = ["lib/sensitive.js", "pageReader.js", "fillAny.js"];

async function open(browser, file, url) {
  const page = await browser.newPage();
  page.on("pageerror", (e) => {
    throw e;
  });
  if (url) {
    const html = fs.readFileSync(path.join(FIX, file), "utf8");
    await page.route(url, (r) => r.fulfill({ contentType: "text/html", body: html }));
    await page.goto(url);
  } else {
    await page.goto(`file://${path.join(FIX, file)}`);
  }
  for (const s of SCRIPTS) await page.addScriptTag({ path: path.join(EXT, s) });
  return page;
}

const read = (page) => page.evaluate(() => TalkFillPage.readPage());
const apply = (page, actions) =>
  page.evaluate((a) => TalkFillFill.applyActions(a, { optionTimeoutMs: 800 }), actions);
const byLabel = (ctx) => Object.fromEntries(ctx.fields.map((f) => [f.label, f]));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("Google Forms: question titles, not 'Your answer', with required flags", async (b) => {
  const page = await open(b, "google-form.html");
  const ctx = await read(page);
  const f = byLabel(ctx);
  const want = { Name: true, Email: true, Address: true, "Phone number": false, Comments: false };
  for (const [label, required] of Object.entries(want)) {
    assert.ok(f[label], `missing label ${label}; got ${JSON.stringify(ctx.fields.map((x) => x.label))}`);
    assert.equal(f[label].required, required, `${label} required`);
  }
  assert.ok(!ctx.fields.some((x) => /your answer|your email/i.test(x.label)), "placeholder used as label");
  assert.equal(f.Address.type, "textarea");
  assert.equal(f.Email.type, "email");
  assert.deepEqual(f.Gender.options, ["Male", "Female", "Prefer not to say"]);
  assert.equal(f.Gender.type, "radio");
  assert.equal(f.Gender.required, true);
  assert.equal(f["How can we contact you?"].type, "checkbox");
  assert.deepEqual(f["How can we contact you?"].options, ["Phone", "Email", "WhatsApp"]);
  assert.equal(f.State.type, "select");
  assert.deepEqual(f.State.options, ["Andhra Pradesh", "Telangana"]);
  assert.equal(f.Address.key, "entry.1000002", "stable Google Forms key");
});

test("Google Forms: fills text, radio, checkboxes and dropdown by clicking", async (b) => {
  const page = await open(b, "google-form.html");
  const ctx = await read(page);
  const key = Object.fromEntries(ctx.fields.map((x) => [x.label, x.key]));
  const out = await apply(page, [
    { field: key.Name, op: "set", value: "Ravi Kumar" },
    { field: key.Address, op: "set", value: "12-4-88 Kazipet" },
    { field: key.Gender, op: "set", value: "male" },
    { field: key["How can we contact you?"], op: "set", value: "Phone and WhatsApp" },
    { field: key.State, op: "set", value: "Telangana" },
  ]);
  for (const r of out.results) assert.ok(r.ok, `${r.field} failed: ${r.code} ${r.error || ""}`);
  const after = byLabel(await read(page));
  assert.equal(after.Name.value, "Ravi Kumar");
  assert.equal(after.Address.value, "12-4-88 Kazipet");
  assert.equal(after.Gender.value, "Male");
  assert.equal(after["How can we contact you?"].value, "Phone, WhatsApp");
  assert.equal(after.State.value, "Telangana");
  assert.equal(await page.evaluate(() => !!window.__submitted), false);

  const bad = await apply(page, [{ field: key.State, op: "set", value: "Kerala" }]);
  assert.equal(bad.results[0].code, "option_unavailable");
});

test("Duplicate labels get the question number", async (b) => {
  const page = await open(b, "google-form.html");
  await page.evaluate(() => {
    const items = document.querySelectorAll("[role='listitem']");
    const copy = items[2].cloneNode(true); // a second "Address" question
    copy.querySelector("input[type=hidden]").name = "entry.1000099";
    items[items.length - 1].after(copy);
  });
  const labels = (await read(page)).fields.map((f) => f.label);
  const addr = labels.filter((l) => l.startsWith("Address"));
  assert.equal(addr.length, 2);
  assert.notEqual(addr[0], addr[1]);
  assert.match(addr[0], /^Address \(question \d+\)$/);
  assert.equal(new Set(labels).size, labels.length, "labels unique");
});

test("Google Forms editor is not read", async (b) => {
  const page = await open(b, "google-form.html", "https://docs.google.com/forms/d/abc123/edit");
  const ctx = await read(page);
  assert.deepEqual(ctx.fields, []);
  assert.equal(ctx.notice, "This is the form editor. Open Preview to fill it.");
});

test("Test form: labels kept, sensitive fields skipped", async (b) => {
  const page = await open(b, "form.html");
  const ctx = await read(page);
  assert.deepEqual(
    ctx.fields.map((f) => f.label),
    ["Full name", "Gender", "State", "District", "Pin Code", "Mobile number", "Footpath / Street", "Locked code", "Office code", "I agree to the terms"],
  );
});

test("A field that silently rejects input is reported, never counted as filled", async (b) => {
  const page = await open(b, "form.html");
  await read(page);
  const out = await apply(page, [
    { field: "fullName", op: "set", value: "Ravi Kumar" },
    { field: "lockedField", op: "set", value: "AB12" },
    { field: "officeCode", op: "set", value: "HYD-04" },
  ]);
  const r = Object.fromEntries(out.results.map((x) => [x.field, x]));
  assert.equal(r.fullName.ok, true);
  for (const k of ["lockedField", "officeCode"]) {
    assert.equal(r[k].ok, false, `${k} reported as filled`);
    assert.equal(r[k].code, "not_applied");
    assert.equal(out.form_state[k], undefined);
  }
});

test("State then District on the test form", async (b) => {
  const page = await open(b, "form.html");
  await read(page);
  const out = await apply(page, [
    { field: "district", op: "set", value: "Krishna" },
    { field: "state", op: "set", value: "Andhra Pradesh" },
  ]);
  for (const r of out.results) assert.ok(r.ok, `${r.field}: ${r.code}`);
  assert.equal(out.form_state.district, "Krishna");
});

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn(browser);
      console.log(`ok   ${t.name}`);
    } catch (e) {
      failed += 1;
      console.log(`FAIL ${t.name}\n     ${e.message}`);
    }
  }
  await browser.close();
  console.log(failed ? `${failed} failed` : `${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
