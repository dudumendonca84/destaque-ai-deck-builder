/**
 * Smoke-test da leitura da skill: repositório público ou privado, com um token
 * bom, mau ou nenhum, e a garantia de que o token só vai para a API do GitHub.
 * Sem rede nem chaves: o GitHub é de mentira.
 *
 * Correr:  npm run smoke:skill
 */
import assert from "node:assert/strict";
import { loadSkillFile } from "../src/lib/skill/loader";

const TOKEN = "github_pat_NAO_E_UM_TOKEN_123";
let pedidos: { url: string; init: RequestInit }[] = [];
let log = "";
console.error = (...args: unknown[]) => void (log += args.join(" "));

let n = 0;
async function ler(o: { privado: boolean; token?: string; serve?: boolean; semApi?: boolean }) {
  pedidos = [];
  log = "";
  if (o.token === undefined) delete process.env.SKILL_GITHUB_TOKEN;
  else process.env.SKILL_GITHUB_TOKEN = o.token;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    pedidos.push({ url, init });
    const auth = new Headers(init.headers).get("authorization");
    if (auth && o.semApi) throw new Error(`falhou com ${auth}`);
    if (auth && !o.serve) return new Response("Bad credentials", { status: 401 });
    if (o.privado && !auth) return new Response("Not Found", { status: 404 });
    return new Response("# a skill\n");
  }) as typeof fetch;
  // Um caminho novo por caso: a leitura guarda uma hora em memória.
  const r = await loadSkillFile({ path: `caso-${n++}.md`, fallback: "cópia" });
  for (const p of pedidos) {
    const host = new URL(p.url).host;
    assert.ok(p.init.signal, "cada pedido tem prazo");
    assert.deepEqual((p.init as { next?: unknown }).next, { revalidate: 3600 });
    assert.match(p.url, /\/skills\/geo-seo-aeo-master\/caso-\d+\.md(\?ref=main)?$/);
    assert.ok(!p.url.includes(TOKEN));
    if (new Headers(p.init.headers).has("authorization")) {
      assert.equal(host, "api.github.com");
      assert.equal(p.init.redirect, "manual");
      assert.match(p.url, /\?ref=main$/);
      // Sem isto a API devolve JSON em base64, e o deck lia-o como a skill.
      assert.equal(new Headers(p.init.headers).get("accept"), "application/vnd.github.raw+json");
    } else assert.equal(host, "raw.githubusercontent.com");
  }
  assert.ok(!log.includes(TOKEN), "o token não vai para o log");
  return { ...r, log, pedidos: pedidos.length };
}

const lida = { body: "# a skill", source: "skill", log: "" };
const copia = { body: "cópia", source: "fallback" };

assert.deepEqual(await ler({ privado: false }), { ...lida, pedidos: 1 });
assert.deepEqual(await ler({ privado: false, token: TOKEN, serve: true }), { ...lida, pedidos: 1 });
const calado = await ler({ privado: false, token: TOKEN });
assert.partialDeepStrictEqual(calado, { body: "# a skill", source: "skill", pedidos: 2 });
assert.match(calado.log, /lido do endereço público: com token 401/);
assert.deepEqual(await ler({ privado: true, token: ` ${TOKEN}\n`, serve: true }), { ...lida, pedidos: 1 });

const semToken = await ler({ privado: true });
assert.partialDeepStrictEqual(semToken, copia);
assert.match(semToken.log, /sem token, público 404/);
const recusado = await ler({ privado: true, token: TOKEN });
assert.partialDeepStrictEqual(recusado, copia);
assert.match(recusado.log, /com token 401, público 404/);
const semRede = await ler({ privado: true, token: TOKEN, semApi: true });
assert.partialDeepStrictEqual(semRede, copia);
assert.match(semRede.log, /com token sem resposta/);
const malEscrito = await ler({ privado: true, token: `"${TOKEN}"\nOUTRA=1` });
assert.partialDeepStrictEqual(malEscrito, { ...copia, pedidos: 1 });
assert.match(malEscrito.log, /token mal escrito/);

console.log("smoke:skill ok, 8 casos");
