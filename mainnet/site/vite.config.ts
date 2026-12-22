import { phoneBundle } from "./build/phone.mjs";
import { selectableNetworks } from "@polkadot/networks";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
const here = dirname(fileURLToPath(import.meta.url));
const policy =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; connect-src 'self' https://live-v3-node.portaldot.dev https://bsc-rpc.publicnode.com https://bsc-dataseed.bnbchain.org https://scanner-live-v3-api.portaldot.dev";
function csp(): Plugin {
  return {
    name: "mainnet-csp",
    apply: "build",
    transformIndexHtml(html, ctx) {
      const rules = ctx.path.endsWith("/unpaid/index.html")
        ? policy.replace(/connect-src .+$/, "connect-src http://127.0.0.1:37373")
        : policy;
      return html.replace("<!--csp-->", `<meta http-equiv="Content-Security-Policy" content="${rules}" />`);
    },
  };
}

function preloadFonts(): Plugin {
  let base = "/";
  return {
    name: "bridge-zero-preload-fonts",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((f) =>
          /\/(sora|geist-mono)-latin-wght-normal-[\w-]+\.woff2$/.test(f),
        );
        if (files.length !== 2)
          throw new Error(`expected the Sora and Geist Mono font files in the bundle, found ${files.length}`);
        return files.sort().map((f) => ({
          tag: "link",
          attrs: { rel: "preload", as: "font", type: "font/woff2", href: `${base}${f}`, crossorigin: true },
          injectTo: "head" as const,
        }));
      },
    },
  };
}

// Keep the generic SS58 prefix and the two relay-chain genesis entries needed
// by types-known. There is no network picker or RPC lookup from this registry.
function registry(): Plugin {
  const id = "\0bz-address-registry";
  const rows = selectableNetworks
    .filter((a) => [0, 2, 42].includes(a.prefix))
    .map(({ network, genesisHash, prefix }) => ({ network, genesisHash, prefix }));
  return {
    name: "bz-address-registry",
    enforce: "pre",
    resolveId(source) {
      return source === "@polkadot/networks" ? id : null;
    },
    load(source) {
      return source === id
        ? `export const selectableNetworks = ${JSON.stringify(rows)}, availableNetworks = selectableNetworks, allNetworks = selectableNetworks;`
        : null;
    },
  };
}
export default defineConfig(async () => {
  const companion = await phoneBundle();
  return {
  define: { __HELPER_DIGEST__: JSON.stringify(companion.digest) },
  base: "/bridge-zero/mainnet/",
  plugins: [registry(), csp(), preloadFonts(), {
    name: "phone-helper",
    apply: "build",
    generateBundle() { this.emitFile({ type: "asset", fileName: companion.fileName, source: companion.source }); }
  }],
  resolve: {
    // @polkadot/api's crypto runs on its JavaScript paths: the page's CSP lets no WebAssembly start,
    // so the 220 KB WebAssembly build is replaced by a stub that is never ready (src/app/substrate/wasm-crypto-stub.ts).
    alias: { "@polkadot/wasm-crypto": resolve(here, "src/app/substrate/wasm-crypto-stub.ts") },
  },
  oxc: {
    jsx: { runtime: "automatic", importSource: "preact" },
  },
  build: {
    target: "es2022",
    // The unpaid check has its own entry point and restricted network policy.
    rolldownOptions: {
      input: { main: resolve(here, "index.html"), app: resolve(here, "app/index.html"), unpaid: resolve(here, "unpaid/index.html") },
    },
    assetsInlineLimit: 0,
    sourcemap: false,
    reportCompressedSize: true,
  },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  };
});
