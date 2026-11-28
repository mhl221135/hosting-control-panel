const assert = require("node:assert/strict");
const test = require("node:test");
const { parseArgs, findMatches, replaceMatches } = require("./cloudflare-replace-ip");

test("requires distinct IPv4 addresses and an exact apply confirmation", () => {
  assert.throws(() => parseArgs(["--from", "bad", "--to", "203.0.113.1"]), /IPv4/);
  assert.throws(() => parseArgs(["--from", "203.0.113.1", "--to", "203.0.113.1"]), /distinct/);
  assert.throws(() => parseArgs(["--from", "192.0.2.1", "--to", "203.0.113.1", "--apply"]), /confirm/);
  assert.equal(parseArgs(["--from", "192.0.2.1", "--to", "203.0.113.1"]).mode, "preview");
  assert.equal(parseArgs(["--from", "192.0.2.1", "--to", "203.0.113.1", "--apply", "--confirm", "192.0.2.1:203.0.113.1"]).mode, "apply");
});

test("preview finds only matching A records across pages without writes", async () => {
  const requests = [];
  const client = {
    zones: async () => [{ id: "zone-1", name: "example.com" }],
    request: async (path, options) => {
      requests.push({ path, options });
      const page = Number(new URL(`https://local${path}`).searchParams.get("page"));
      return page === 1
        ? { result: [{ id: "a", type: "A", name: "www.example.com", content: "192.0.2.1" },
          { id: "b", type: "A", name: "other.example.com", content: "203.0.113.5" }], result_info: { total_pages: 2 } }
        : { result: [{ id: "c", type: "CNAME", name: "x.example.com", content: "192.0.2.1" }], result_info: { total_pages: 2 } };
    },
  };
  const result = await findMatches(client, "192.0.2.1");
  assert.deepEqual(result.matches.map((record) => record.name), ["www.example.com"]);
  assert.equal(requests.length, 2);
  assert.ok(requests.every((request) => !request.options));
});

test("apply verifies original content and preserves record settings", async () => {
  const writes = [];
  let record = { type: "A", name: "www.example.com", content: "192.0.2.1", ttl: 120,
    proxied: true, comment: "existing", tags: ["owner:test"] };
  const client = { request: async (_path, options) => {
    if (options) {
      const body = JSON.parse(options.body);
      writes.push(body);
      record = body;
    }
    return { result: record };
  } };
  const changed = await replaceMatches(client, [{ zoneId: "z", zone: "example.com", id: "r",
    name: "www.example.com" }], "192.0.2.1", "203.0.113.1");
  assert.equal(changed, 1);
  assert.deepEqual(writes[0], { type: "A", name: "www.example.com", content: "203.0.113.1",
    ttl: 120, proxied: true, comment: "existing", tags: ["owner:test"] });
});

test("apply refuses a record that changed after preview", async () => {
  const client = { request: async () => ({ result: { type: "A", name: "www.example.com", content: "198.51.100.2" } }) };
  await assert.rejects(replaceMatches(client, [{ zoneId: "z", zone: "example.com", id: "r",
    name: "www.example.com" }], "192.0.2.1", "203.0.113.1"), /changed since preview/);
});
