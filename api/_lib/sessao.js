/*
 * Autorização das rotas de sincronização (movimentos, estado, produtos).
 *
 * Quem pode usar a API:
 *   1) SESSÃO — o aparelho entrou com login e senha (X-MDO-Sessao). A sessão precisa existir em
 *      mdo_sessoes, não ter expirado, e o usuário precisa estar ativo e sem senha provisória pendente.
 *   2) TOKEN (modo de transição) — o SYNC_TOKEN antigo, enquanto ainda houver aparelhos que o usam.
 *      Para desligar o token de vez, crie na Vercel a variável EXIGIR_SESSAO com o valor 1.
 */

const crypto = require("crypto");
const { hashToken } = require("./contas.js");

function igual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/* devolve { login, papel } se a sessão vale, ou null */
async function sessaoValida(db, token) {
  if (!token) return null;
  try {
    const r = await db.query(
      `select s.login, s.expira_em, u.status, u.provisoria, u.papel
         from mdo_sessoes s join mdo_usuarios u on u.login = s.login
        where s.token_hash = $1`,
      [hashToken(token)]
    );
    const l = r.rows && r.rows[0];
    if (!l) return null;
    if (Number(l.expira_em) < Date.now()) return null;
    if (l.status !== "ativo" || l.provisoria) return null;
    return { login: l.login, papel: l.papel };
  } catch (e) {
    /* tabelas ainda não existem (ninguém entrou pelo servidor): não há sessão válida.
       Qualquer outro erro (banco fora do ar) sobe, para a rota responder 500 e NÃO derrubar o login dos aparelhos. */
    if (e && e.code === "42P01") return null;
    throw e;
  }
}

async function autorizar(req, db) {
  const h = (req && req.headers) || {};

  const s = await sessaoValida(db, String(h["x-mdo-sessao"] || ""));
  if (s) return { ok: true, via: "sessao", login: s.login, papel: s.papel };

  const segredo = process.env.SYNC_TOKEN;
  const exigirSessao = /^(1|true|sim)$/i.test(String(process.env.EXIGIR_SESSAO || ""));
  const enviado = String(h["x-mdo-token"] || h.authorization || "").replace(/^Bearer\s+/i, "");
  if (!exigirSessao && segredo && enviado && igual(enviado, segredo)) return { ok: true, via: "token" };

  return { ok: false, erro: "credencial inválida ou sessão expirada" };
}

module.exports = { autorizar };
