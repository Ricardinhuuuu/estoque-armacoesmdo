/*
 * Produtos — GET /api/produtos?q=&pagina=1&tamanho=20
 *
 * Busca eficiente no banco, com filtro e paginação: o aplicativo nunca precisa
 * carregar o catálogo inteiro para procurar uma peça.
 *
 * Acesso: sessão de login (X-MDO-Sessao) ou, na transição, o SYNC_TOKEN (veja _lib/sessao.js).
 * Variáveis de ambiente: POSTGRES_URL (ou DATABASE_URL) e SYNC_TOKEN, as mesmas das outras rotas.
 */

const { Pool } = require("pg");
const { autorizar } = require("./_lib/sessao.js");

let pool = null;

async function conectar() {
  const url = process.env.POSTGRES_URL || process.env.DATABASE_URL;
  if (!url) return null;
  try {
    if (!pool) {
      pool = new Pool({
        connectionString: url.replace(/\?.*$/, ""),
        ssl: { rejectUnauthorized: false },
        max: 3,
      });
    }
    return pool;
  } catch (e) {
    console.error("[produtos] falha ao abrir conexão:", e && e.message);
    return null;
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") { res.status(405).json({ ok: false, erro: "use GET" }); return; }

  const db = await conectar();
  if (!db) { res.status(503).json({ ok: false, erro: "banco não configurado (POSTGRES_URL)", modo: "local" }); return; }

  let acesso;
  try { acesso = await autorizar(req, db); }
  catch (e) { res.status(500).json({ ok: false, erro: "falha ao validar o acesso: " + (e && e.message ? e.message : String(e)) }); return; }
  if (!acesso.ok) { res.status(401).json({ ok: false, erro: acesso.erro }); return; }

  const q = String((req.query && req.query.q) || "").trim();
  const tamanho = Math.min(100, Math.max(1, Number((req.query && req.query.tamanho) || 20) || 20));
  const pagina = Math.max(1, Number((req.query && req.query.pagina) || 1) || 1);
  const inicio = (pagina - 1) * tamanho;

  try {
    /* o índice de trecho (trigramas) acelera o ilike; se a extensão não existir, o app funciona igual */
    await db.query(`create extension if not exists pg_trgm`).catch(() => {});
    await db.query(`create table if not exists mdo_produtos (
      codigo text primary key, descricao text, cor text, inicial integer not null default 0)`);
    await db.query(`create index if not exists mdo_prod_codigo on mdo_produtos (codigo)`);
    /* ETAPA 6 — desempenho: os índices fazem a pesquisa por trecho e a ordenação sem varrer a tabela */
    await db.query(`create index if not exists mdo_prod_descricao on mdo_produtos (descricao)`);
    await db.query(`create index if not exists mdo_prod_cor on mdo_produtos (cor)`);
    await db.query(`create index if not exists mdo_prod_desc_trgm on mdo_produtos using gin (descricao gin_trgm_ops)`).catch(() => {});
    await db.query(`create index if not exists mdo_prod_codigo_trgm on mdo_produtos using gin (codigo gin_trgm_ops)`).catch(() => {});

    const filtro = q ? "where codigo ilike $1 or descricao ilike $1 or cor ilike $1" : "";
    const params = q ? [`%${q}%`] : [];

    const total = await db.query(`select count(*)::int as n from mdo_produtos ${filtro}`, params);
    const linhas = await db.query(
      `select codigo, descricao, cor, inicial from mdo_produtos ${filtro} order by descricao asc, cor asc
       limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, tamanho, inicio]);

    const n = Number((total.rows && total.rows[0] && total.rows[0].n) || 0);
    res.status(200).json({
      ok: true,
      pagina,
      tamanho,
      total: n,
      paginas: Math.max(1, Math.ceil(n / tamanho)),
      produtos: (linhas.rows || []).map((p) => ({
        codigo: p.codigo, descricao: p.descricao, cor: p.cor, inicial: Number(p.inicial) || 0,
      })),
      servidorEm: Date.now(),
    });
  } catch (e) {
    res.status(500).json({ ok: false, erro: "falha na busca: " + (e && e.message ? e.message : String(e)) });
  }
};
