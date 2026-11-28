#!/usr/bin/env node

const net = require("node:net");

function parseArgs(args) {
  const options = { mode: "preview", from: "", to: "", confirm: "" };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--preview" || arg === "--apply") options.mode = arg.slice(2);
    else if (["--from", "--to", "--confirm"].includes(arg)) options[arg.slice(2)] = args[++index] || "";
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (net.isIP(options.from) !== 4 || net.isIP(options.to) !== 4 || options.from === options.to) {
    throw new Error("Provide distinct IPv4 addresses with --from OLD_IP --to NEW_IP");
  }
  if (options.mode === "apply" && options.confirm !== `${options.from}:${options.to}`) {
    throw new Error(`Apply requires --confirm ${options.from}:${options.to}`);
  }
  return options;
}

async function findMatches(client, from) {
  const zones = await client.zones();
  const matches = [];
  for (const zone of zones) {
    for (let page = 1; page <= 100; page += 1) {
      const query = new URLSearchParams({ type: "A", content: from, per_page: "100", page: String(page) });
      const data = await client.request(`/zones/${zone.id}/dns_records?${query}`);
      const records = data.result || [];
      for (const record of records) {
        if (record.type === "A" && record.content === from) {
          matches.push({ zoneId: zone.id, zone: zone.name, id: record.id, name: record.name,
            ttl: record.ttl, proxied: record.proxied, comment: record.comment, tags: record.tags });
        }
      }
      if (page >= Number(data.result_info?.total_pages || 1)) break;
      if (page === 100) throw new Error(`Too many A records in zone ${zone.name}; no changes made to this zone`);
    }
  }
  return { zonesChecked: zones.length, matches };
}

async function replaceMatches(client, matches, from, to) {
  let changed = 0;
  for (const record of matches) {
    const path = `/zones/${record.zoneId}/dns_records/${record.id}`;
    const current = (await client.request(path)).result;
    if (current?.type !== "A" || current?.name !== record.name || current?.content !== from) {
      throw new Error(`Record changed since preview: ${record.name}; updated ${changed} record(s) before stopping`);
    }
    await client.request(path, { method: "PUT", body: JSON.stringify({
      type: "A", name: record.name, content: to, ttl: Number(current.ttl || 1),
      proxied: Boolean(current.proxied), comment: current.comment || "", tags: current.tags || [],
    }) });
    const verified = (await client.request(path)).result;
    if (verified?.content !== to) {
      throw new Error(`Could not verify ${record.name}; updated ${changed} other record(s)`);
    }
    changed += 1;
    process.stdout.write(`Updated ${record.zone}: ${record.name}\n`);
  }
  return changed;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { IntegrationSettings } = require("/app/lib/integration-settings");
  const { CloudflareClient } = require("/app/lib/integrations");
  const settings = new IntegrationSettings(process.env.DATA_DIR || "/app/data");
  const client = new CloudflareClient(() => settings.resolved());
  const { zonesChecked, matches } = await findMatches(client, options.from);
  process.stdout.write(`Checked ${zonesChecked} active zones; ${matches.length} A records match ${options.from}.\n`);
  if (options.mode === "preview") {
    for (const record of matches) process.stdout.write(`${record.zone}: ${record.name} -> ${options.to}\n`);
    process.stdout.write(`Preview only. To apply, add --apply --confirm ${options.from}:${options.to}\n`);
    return;
  }
  const changed = await replaceMatches(client, matches, options.from, options.to);
  process.stdout.write(`Verified ${changed} updated A records.\n`);
}

if (require.main === module || process.argv[1] === "-") {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, findMatches, replaceMatches };
