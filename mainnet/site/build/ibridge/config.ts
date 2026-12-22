// Read public configuration without sending the user address.
const api = "https://bridge-api.portaldot.dev/api";
const wpot = "0x123b057a772d463174fcfbf0f97e6ccdb166a999";
async function read(url: string) {
  const r = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(8500), redirect: "error" });
  if (!r.ok) throw Error("Read failed");
  return r.json();
}
export async function bridgeRead() {
  const [info, config] = await Promise.all([read(api + "/config"), read(api + "/bridge/v2/config")]);
  return validateConfig(info, config);
}
export function validateConfig(info: any, config: any) {
  const route = config.incremental;
  if (
    info.bsc_regulatory_address?.toLowerCase() !== "0x3c255f8068b923eaa986ea0c4836702a08ce181a" ||
    info.portaldot_regulatory_address !== "5DFSpdFBFU1eXYUKf6887djpFAhrEuzgUEDHHb9ksi2javoo" ||
    route?.sender_contract?.toLowerCase() !== "0x7ad5141ee3ed7771f6f89088df26c24ce5de900d" ||
    route.sender_abi !== "multi-token-v2" ||
    route.payment_order !== "PRINCIPAL_FIRST" ||
    !Number.isSafeInteger(route.revision) ||
    ![info.max_amount_portaldot, info.max_amount_bsc].every((x) => /^\d+(\.\d+)?$/.test(x) && Number(x) > 0) ||
    (info.min_amount != null && !/^\d+(\.\d+)?$/.test(info.min_amount))
  )
    throw Error("Unrecognized iBridge configuration");
  if (
    info.bsc_token_contract?.toLowerCase() !== wpot ||
    Number(info.bsc_token_decimals) !== 18 ||
    info.portaldot_ws_url !== "wss://live-v3-node.portaldot.dev" ||
    route?.bsc_chain_id !== 56 ||
    config.enabled !== true ||
    route.fee_enabled !== true ||
    route.fee_unit !== "USD" ||
    !/^\d+(\.\d+)?$/.test(route.fee_value)
  )
    throw Error("Config changed");
  const supports = (a: string, x: string, b: string, y: string) =>
    route.routes.some(
      (r: Record<string, string>) => r.source_chain === a && r.source_token === x && r.target_chain === b && r.target_token === y,
    );
  return {
    fee: route.fee_value,
    outbound: supports("PORTALDOT", "POT", "BSC", "WPOT"),
    inbound: supports("BSC", "WPOT", "PORTALDOT", "POT"),
    revision: route.revision,
    minimum: info.min_amount || null,
    maxPot: info.max_amount_portaldot,
    maxWpot: info.max_amount_bsc,
  };
}
