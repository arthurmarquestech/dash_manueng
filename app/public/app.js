(function () {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* Utilitários                                                         */
  /* ------------------------------------------------------------------ */
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

  const PERIODOS = [
    ["Todos", "Todo o período"], ["SemanaAtual", "Semana atual"], ["MesAtual", "Mês atual"],
    ["MesCorrente", "Mês corrente"], ["MesAnterior", "Mês anterior"], ["AnoAtual", "Ano atual"],
    ["AnoCorrente", "Ano corrente"], ["AnoAnterior", "Ano anterior"],
    ["DoisAnosAtuais", "Dois anos atuais"], ["DoisAnosCorrente", "Últimos 24 meses"]
  ];

  const TOKENS = [
    ["API_PBI_REL_OS_ANALITICO", "Listagem analítica de OS"],
    ["API_PBI_REL_EQUIPAMENTOS", "Equipamentos"],
    ["API_PBI_REL_CRONO_MANU", "Cronograma de manutenção"],
    ["API_PBI_TIP_MANU", "Tipos de manutenção"],
    ["API_PBI_REL_TMEF", "TMEF"],
    ["API_PBI_REL_TPM", "TPM"],
    ["API_PBI_REL_DISP_EQUIPAMENTO", "Disponibilidade de equipamento"],
    ["API_PBI_MONITOR_REACAO", "Monitor de reação"],
    ["API_PBI_MONITOR_ATENDIMENTO", "Monitor de atendimento"]
  ];

  const LIMITE_ATENCAO = 1.25;
  const LIMITE_CRITICO = 1.6;
  const MIN_REINCIDENCIA = 3;
  /* Ocorrências que não dizem qual foi o problema; ficam fora da reincidência e viram alerta de qualidade do registro. */
  const OCORRENCIA_GENERICA = ["atendimento a chamado", "outros", "correcao", "manutencao corretiva", "quebra", "solicitacao", "servico"];

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function norm(v) {
    return String(v == null ? "" : v).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  }
  function texto(v) {
    if (v == null || v === "") return "";
    if (typeof v === "string") return v.trim();
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (typeof v === "object") {
      for (const k of ["nome", "descricao", "name", "label", "texto"]) if (v[k]) return texto(v[k]);
      return JSON.stringify(v);
    }
    return "";
  }
  const nf = new Intl.NumberFormat("pt-BR");
  const fmtN = (n) => nf.format(Math.round(n || 0));
  const fmtP = (n) => (n == null || isNaN(n) ? "—" : Number(n).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%");
  const fmtI = (n) => (n == null || isNaN(n) ? "—" : Number(n).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

  const store = {
    get(k, d) { try { const v = localStorage.getItem("unimed." + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("unimed." + k, JSON.stringify(v)); } catch (e) { /* sem espaço */ } }
  };

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 3200);
  }

  function baixarCsv(nome, cabecalho, linhas) {
    const celula = (v) => {
      const s = String(v == null ? "" : v);
      return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const corpo = [cabecalho].concat(linhas).map((l) => l.map(celula).join(";")).join("\r\n");
    const blob = new Blob(["\uFEFF" + corpo], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function parseData(v) {
    const s = texto(v);
    if (!s) return null;
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  function extrairLista(p) {
    if (Array.isArray(p)) return p;
    if (!p || typeof p !== "object") return [];
    for (const k of ["value", "data", "dados", "itens", "items", "resultado", "result"]) {
      if (Array.isArray(p[k])) return p[k];
    }
    return [p];
  }

  /* ------------------------------------------------------------------ */
  /* Mapeamento de colunas                                               */
  /* ------------------------------------------------------------------ */
  const PAPEIS = {
    unidade: { rotulo: "Unidade", exatos: ["unidade", "nomeUnidade", "descricaoUnidade", "nomeFantasia", "filial", "nomeFilial", "localidade", "setor", "nomeSetor", "descricaoSetor", "empresa", "nomeEmpresa", "empresaNome", "descricaoEmpresa", "razaoSocial"], partes: ["unidade", "setor", "filial", "empresa"] },
    empresa: { rotulo: "Empresa (base)", exatos: ["empresa", "nomeEmpresa", "empresaNome", "descricaoEmpresa"], partes: [] },
    centro: { rotulo: "Centro de custo", exatos: ["centroDeCusto", "centroCusto", "descricaoCentroCusto"], partes: ["centrodecusto", "centrocusto"] },
    setor: { rotulo: "Setor (local)", exatos: ["setor", "nomeSetor", "descricaoSetor"], partes: ["setor"] },
    tipo: { rotulo: "Tipo de manutenção", exatos: ["tipoDeManutencao", "tipoManutencao", "tipo"], partes: ["tipodemanutencao", "tipomanutencao"] },
    oficina: { rotulo: "Oficina", exatos: ["oficina", "nomeOficina", "descricaoOficina", "oficinaNome"], partes: ["oficina"] },
    ocorrencia: { rotulo: "Ocorrência", exatos: ["ocorrencia", "nomeOcorrencia", "descricaoOcorrencia", "tipoOcorrencia", "defeito", "descricaoDefeito", "problema", "motivo", "servico", "descricaoServico", "solicitacao", "descricaoSolicitacao"], partes: ["ocorrencia", "defeito", "problema", "solicitacao", "servico"] },
    equipamento: { rotulo: "Equipamento", exatos: ["equipamento", "nomeEquipamento", "descricaoEquipamento", "tag", "patrimonio", "numeroPatrimonio", "nSerie", "numeroSerie"], partes: ["equipamento", "patrimonio", "tag"] },
    situacao: { rotulo: "Situação da OS", exatos: ["situacaoDaOs", "situacaoOs", "situacao", "descricaoSituacao", "status"], partes: ["situacao", "status"] },
    data: { rotulo: "Data de abertura", exatos: ["dataAbertura", "dataAberturaOs", "dataAberturaOS", "dtAbertura", "dataCriacao", "dataCadastro", "data", "dataOs"], partes: ["abertura", "datacad", "criacao", "data"] }
  };

  function detectarCampos(linhas) {
    const chaves = linhas.length ? Object.keys(linhas[0]) : [];
    const amostra = linhas.slice(0, 400);
    const preenchida = (k) => amostra.reduce((n, l) => n + (texto(l[k]) ? 1 : 0), 0);
    const salvo = store.get("mapeamento", {});
    const out = {};
    Object.keys(PAPEIS).forEach((papel) => {
      if (salvo[papel] && chaves.indexOf(salvo[papel]) >= 0) { out[papel] = salvo[papel]; return; }
      const def = PAPEIS[papel];
      const mapa = {};
      chaves.forEach((k) => { mapa[k.toLowerCase()] = k; });
      let melhor = null, nota = 0;
      /* A ordem dos apelidos é a prioridade: o primeiro que existir e tiver dados vence. */
      for (const alias of def.exatos) {
        const k = mapa[alias.toLowerCase()];
        if (k && preenchida(k) > 0) { melhor = k; break; }
      }
      if (!melhor) {
        for (const parte of def.partes) {
          chaves.forEach((k) => {
            if (norm(k).indexOf(parte) >= 0) {
              if (/(^|[^a-z])id($|[^a-z])|codigo|cod$/i.test(k) && papel !== "equipamento") return;
              const n = preenchida(k);
              if (n > nota) { melhor = k; nota = n; }
            }
          });
          if (melhor) break;
        }
      }
      out[papel] = melhor;
    });
    return out;
  }

  function classeSituacao(v) {
    const s = norm(texto(v));
    if (s === "1" || s.indexOf("abert") >= 0) return "Abertas";
    if (s === "2" || s.indexOf("pend") >= 0) return "Pendentes";
    if (s === "3" || s.indexOf("fech") >= 0 || s.indexOf("conclu") >= 0 || s.indexOf("finaliz") >= 0) return "Fechadas";
    if (s === "4" || s.indexOf("cancel") >= 0) return "Canceladas";
    return "Outras";
  }

  /* ------------------------------------------------------------------ */
  /* Dados de demonstração (fictícios)                                   */
  /* ------------------------------------------------------------------ */
  const DEMO_UNIDADES = [
    ["Hospital Unimed Maceió", 31.0, 27], ["Pronto Atendimento Farol", 12.5, 17], ["Centro Médico Jatiúca", 9.8, 14],
    ["Unimed Ponta Verde", 2.7, 6], ["Laboratório Central", 8.4, 7], ["Clínica Pajuçara", 6.1, 5],
    ["Unimed Cruz das Almas", 5.0, 4], ["Núcleo Benedito Bentes", 4.6, 5], ["Sede Administrativa", 14.2, 8],
    ["Centro de Diagnóstico Tabuleiro", 5.7, 7]
  ];
  const DEMO_OCORR = [
    ["Lâmpada queimada", "Elétrica", 20], ["Tomada sem energia", "Elétrica", 8], ["Disjuntor desarmando", "Elétrica", 7], ["Gerador sem partida", "Elétrica", 2],
    ["Ar-condicionado sem refrigeração", "Refrigeração", 17], ["Vazamento hidráulico", "Hidráulica", 11], ["Torneira com defeito", "Hidráulica", 6],
    ["Porta com defeito", "Marcenaria e Civil", 7], ["Fechadura quebrada", "Marcenaria e Civil", 6], ["Mobiliário danificado", "Marcenaria e Civil", 4],
    ["Infiltração", "Marcenaria e Civil", 5], ["Elevador parado", "Predial geral", 3]
  ];

  function prng(seed) {
    let a = seed;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function sorteio(rnd, itens, peso) {
    const total = itens.reduce((s, i) => s + peso(i), 0);
    let r = rnd() * total;
    for (const i of itens) { r -= peso(i); if (r <= 0) return i; }
    return itens[itens.length - 1];
  }

  function gerarDemo() {
    const rnd = prng(20261008);
    const hoje = new Date();
    const linhas = [];
    const total = 1460;
    const prefixo = { "Lâmpada queimada": "Luminária", "Tomada sem energia": "Ponto", "Disjuntor desarmando": "Quadro", "Gerador sem partida": "Gerador", "Ar-condicionado sem refrigeração": "Split", "Vazamento hidráulico": "Ponto hidráulico", "Torneira com defeito": "Torneira", "Porta com defeito": "Porta", "Fechadura quebrada": "Porta", "Mobiliário danificado": "Mobiliário", "Infiltração": "Laje", "Elevador parado": "Elevador" };
    for (let i = 0; i < total; i++) {
      const un = sorteio(rnd, DEMO_UNIDADES, (u) => u[2]);
      let oc = sorteio(rnd, DEMO_OCORR, (o) => {
        let p = o[2];
        if (un[0] === "Hospital Unimed Maceió" && o[0] === "Ar-condicionado sem refrigeração") p *= 2.2;
        if (un[0] === "Unimed Ponta Verde" && o[0] === "Lâmpada queimada") p *= 2.4;
        if (un[0] === "Centro Médico Jatiúca" && o[0] === "Vazamento hidráulico") p *= 2.0;
        return p;
      });
      const idxEq = Math.floor(Math.pow(rnd(), 2.6) * 70) + 1;
      const dias = Math.floor(Math.pow(rnd(), 0.85) * 330);
      const data = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - (329 - dias));
      const idade = (hoje - data) / 86400000;
      const r = rnd();
      let situacao = "Fechada";
      if (idade < 20) situacao = r < 0.42 ? "Aberta" : r < 0.62 ? "Pendente" : "Fechada";
      else if (idade < 60) situacao = r < 0.1 ? "Aberta" : r < 0.2 ? "Pendente" : "Fechada";
      else situacao = r < 0.03 ? "Pendente" : "Fechada";
      const mm = String(data.getMonth() + 1).padStart(2, "0");
      const dd = String(data.getDate()).padStart(2, "0");
      linhas.push({
        numeroOs: 100000 + i,
        unidade: un[0],
        empresa: oc[1] === "Marcenaria e Civil" ? "UNIMED MACEIÓ - SERVIÇOS PRÓPRIOS" : "HOSPITAL UNIMED MACEIÓ - PREDIAL",
        oficina: oc[1],
        ocorrencia: oc[0],
        equipamento: (prefixo[oc[0]] || "Item") + " " + String(idxEq).padStart(2, "0"),
        situacaoOs: situacao,
        dataAbertura: data.getFullYear() + "-" + mm + "-" + dd,
        tipoManutencao: "Corretiva"
      });
    }
    return linhas;
  }
  const DEMO_DESPESAS = DEMO_UNIDADES.map((u) => ({ unidade: u[0], percentual: u[1] }));

  /* ------------------------------------------------------------------ */
  /* Estado                                                              */
  /* ------------------------------------------------------------------ */
  /* Regras para descobrir a unidade a partir de Centro de custo + Setor.
     Formato: Unidade;termo1|termo2. A primeira regra que casar vence.
     Termos casam por palavra inteira; "1220*" casa por prefixo. */
  const REGRAS_PADRAO = [
    "# Unidade;termos (a primeira regra que casar vence)",
    "Ponta Verde;ponta verde",
    "Hospital Gruta;gruta",
    "Jatiúca;jatiuca",
    "Barro Duro;barro duro",
    "TEU Capuchinhos;capuchinhos",
    "Espaço Integrado de Saúde;espaco integrado|espaco saude",
    "CIAS;cias",
    "SOS;s.o.s",
    "Sede e administrativo;sede|11*",
    "Hospital Unimed;hospital unimed|1210*|1220*|1230*"
  ].join("\n");

  function compilarRegras(txt) {
    return String(txt || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l[0] !== "#").map((l) => {
      const i = l.indexOf(";");
      if (i < 1) return null;
      const termos = l.slice(i + 1).split("|").map((t) => norm(t)).filter(Boolean).map((t) => {
        const prefixo = t.endsWith("*");
        const base = (prefixo ? t.slice(0, -1) : t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp("(^|[^a-z0-9])" + base + (prefixo ? "" : "($|[^a-z0-9])"));
      });
      return termos.length ? { unidade: l.slice(0, i).trim(), termos } : null;
    }).filter(Boolean);
  }

  const state = {
    aba: "executiva",
    regrasTxt: store.get("regrasUnidade", REGRAS_PADRAO),
    conexao: { configurado: false, baseUrl: "", temChave: false },
    usarDemo: store.get("usarDemo", null),
    filtros: (function () {
      const f = store.get("filtros", {});
      const ok = ["", "ENGENHARIA", "SERVICOS", "PREDIAL", "MANUTENCAO"];
      return {
        periodo: f.periodo || "AnoCorrente",
        empresa: ok.indexOf(f.empresa) >= 0 ? f.empresa : "",
        oficina: f.oficina && isNaN(Number(f.oficina)) ? f.oficina : "",
        sit: f.sit || { Abertas: true, Pendentes: true, Fechadas: true }
      };
    })(),
    despesas: store.get("despesas", []),
    linhas: [],
    campos: {},
    colunas: [],
    carregando: false,
    erro: null,
    geradoEm: null,
    analise: null,
    ordem: { chave: "qtd", dir: -1 },
    fUn: "", fOf: "", fOc: "",
    expandidas: {},
    consulta: { endpoint: "os", valores: {}, linhas: [], colunas: [], carregando: false, erro: null, url: "", ms: 0, pagina: 1, busca: "", ordem: { chave: null, dir: 1 }, rodou: false }
  };

  function modoDemo() {
    if (state.usarDemo === true) return true;
    if (state.usarDemo === false) return !state.conexao.configurado;
    return !state.conexao.configurado;
  }
  function despesasAtivas() { return modoDemo() ? DEMO_DESPESAS : state.despesas; }

  /* ------------------------------------------------------------------ */
  /* Acesso à API (via servidor local)                                   */
  /* ------------------------------------------------------------------ */
  function qs(pares) {
    return pares.filter((p) => p[1] !== "" && p[1] != null).map((p) => encodeURIComponent(p[0]) + "=" + encodeURIComponent(p[1])).join("&");
  }

  async function chamarApi(caminho, token, sinal) {
    const opc = {};
    if (token) opc.headers = { "X-Gt-Token": token };
    if (sinal) opc.signal = sinal;
    let r;
    try { r = await fetch("/proxy" + caminho, opc); }
    catch (e) { if (e && e.name === "AbortError") throw new Error("Consulta interrompida."); throw e; }
    const txt = await r.text();
    let dados = null;
    try { dados = JSON.parse(txt); } catch (e) { /* não é JSON */ }
    if (!r.ok) {
      let msg = (dados && (dados.erro || dados.title || dados.message)) || txt.slice(0, 300) || "HTTP " + r.status;
      if (dados && dados.detalhe) msg += " " + String(dados.detalhe).slice(0, 300);
      const e = new Error(msg);
      e.status = r.status;
      throw e;
    }
    if (dados == null) throw new Error("A resposta da API não veio em JSON.");
    return dados;
  }

  function caminhoExecutivo() {
    const f = state.filtros;
    /* Empresa e oficina são filtradas na tela, pelo nome; a API é consultada com todas as empresas. */
    const pares = [["tipoManutencao", "ApenasCorretiva"], ["periodo", f.periodo], ["listaEmpresaId", "0"]];
    pares.push(["situacaoOs", "1"], ["situacaoOs", "2"], ["situacaoOs", "3"]);
    return "/api/pbi/v1/listagem_analitica_das_os?" + qs(pares);
  }

  async function carregarExecutiva() {
    state.carregando = true;
    state.erro = null;
    render();
    try {
      if (modoDemo()) {
        await new Promise((r) => setTimeout(r, 250));
        state.linhas = gerarDemo();
      } else {
        state.linhas = extrairLista(await chamarApi(caminhoExecutivo()));
      }
      state.colunas = state.linhas.length ? Object.keys(state.linhas[0]) : [];
      state.campos = detectarCampos(state.linhas);
      state.geradoEm = new Date();
      recalcular();
    } catch (e) {
      state.erro = e.message;
      state.linhas = [];
      state.analise = null;
    }
    state.carregando = false;
    render();
  }

  /* ------------------------------------------------------------------ */
  /* Análise executiva                                                   */
  /* ------------------------------------------------------------------ */
  function acharDespesa(nome, lista) {
    const alvo = norm(nome);
    let achado = null;
    lista.forEach((d) => {
      const b = norm(d.unidade);
      if (!b) return;
      if (b === alvo) { achado = d; return; }
      if (!achado && (alvo.indexOf(b) >= 0 || b.indexOf(alvo) >= 0)) achado = d;
    });
    return achado;
  }

  function topo(mapa, n) {
    return Array.from(mapa.entries()).map((e) => ({ nome: e[0], qtd: e[1] })).sort((a, b) => b.qtd - a.qtd).slice(0, n || 99);
  }
  function inc(mapa, k, n) { mapa.set(k, (mapa.get(k) || 0) + (n || 1)); }

  /* Empresa (base de dados): o filtro é feito aqui, pelo nome, e não por código numérico. */
  const EMPRESAS = [
    ["", "Todas"],
    ["ENGENHARIA", "Engenharia Clínica"],
    ["SERVICOS", "Serviços Próprios"],
    ["PREDIAL", "Manutenção Predial"],
    ["MANUTENCAO", "Serviços Próprios + Manutenção Predial"]
  ];
  function empresaChave(r) {
    const c = state.campos;
    const t = c.empresa ? norm(texto(r[c.empresa])) : "";
    if (t.indexOf("engenharia") >= 0) return "ENGENHARIA";
    if (t.indexOf("servicos") >= 0) return "SERVICOS";
    if (t.indexOf("predial") >= 0) return "PREDIAL";
    return "";
  }
  /* MANUTENCAO agrupa as duas bases de manutenção (Serviços Próprios + Predial). */
  function empresaBate(r, filtro) {
    if (!filtro) return true;
    const chave = empresaChave(r);
    if (filtro === "MANUTENCAO") return chave === "SERVICOS" || chave === "PREDIAL";
    return chave === filtro;
  }
  /* Oficinas escritas de formas diferentes (ELETRICA/ELÉTRICA, AR CONDICIONADO/ARCONDICIONADO) viram uma só. */
  const chaveOf = (v) => norm(v).replace(/[^a-z0-9]/g, "");
  function mapaOficinas(linhas) {
    const c = state.campos;
    const variantes = new Map();
    if (c.oficina) linhas.forEach((r) => {
      const v = texto(r[c.oficina]); if (!v) return;
      const k = chaveOf(v), m = variantes.get(k) || new Map();
      m.set(v, (m.get(v) || 0) + 1); variantes.set(k, m);
    });
    const canonica = new Map();
    variantes.forEach((m, k) => { canonica.set(k, Array.from(m.entries()).sort((a, b) => b[1] - a[1])[0][0]); });
    return canonica;
  }
  /* Lista do dropdown de oficinas: só as que existem na empresa escolhida, da maior para a menor. */
  function opcoesOficina() {
    const c = state.campos;
    if (!c.oficina || !state.linhas.length) return [];
    const emp = state.filtros.empresa;
    const base = emp && c.empresa ? state.linhas.filter((r) => empresaBate(r, emp)) : state.linhas;
    const canon = mapaOficinas(state.linhas), cont = new Map();
    base.forEach((r) => { const v = texto(r[c.oficina]); if (v) inc(cont, canon.get(chaveOf(v)) || v); });
    return Array.from(cont.entries()).sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  }

  function recalcular() {
    const c = state.campos;
    const sit = state.filtros.sit;
    const desp = despesasAtivas();
    const oficinaCanonica = mapaOficinas(state.linhas);
    const fEmp = c.empresa ? state.filtros.empresa : "";
    const fOf = c.oficina && state.filtros.oficina ? chaveOf(state.filtros.oficina) : "";
    const ativas = state.linhas.filter((r) => {
      if (fEmp && !empresaBate(r, fEmp)) return false;
      if (fOf && chaveOf(texto(r[c.oficina])) !== fOf) return false;
      const s = c.situacao ? classeSituacao(r[c.situacao]) : "Fechadas";
      if (s === "Canceladas") return false;
      if (s === "Abertas" || s === "Pendentes" || s === "Fechadas") return !!sit[s];
      return true;
    });
    const grupos = new Map(), oficinas = new Map(), ocorr = new Map(), meses = new Map(), rep = new Map();
    let backlog = 0, genericas = 0;
    const regras = compilarRegras(state.regrasTxt);
    const usaRegras = !!c.centro && regras.length > 0;
    const unidadeDe = (r) => {
      if (usaRegras) {
        const alvo = norm(texto(r[c.centro]) + " " + (c.setor ? texto(r[c.setor]) : ""));
        for (const g of regras) if (g.termos.some((t) => t.test(alvo))) return g.unidade;
        return "Outros";
      }
      return (c.unidade && texto(r[c.unidade])) || "Sem unidade identificada";
    };
    state.semFalsoChamado = 0;
    const ativasValidas = ativas.filter((r) => {
      if (c.tipo && /falso\s*chamado/.test(norm(texto(r[c.tipo])))) { state.semFalsoChamado++; return false; }
      return true;
    });
    ativas.length = 0;
    ativasValidas.forEach((r) => ativas.push(r));
    ativas.forEach((r) => {
      const un = unidadeDe(r);
      const ofBruta = c.oficina ? texto(r[c.oficina]) : "";
      const of = ofBruta ? (oficinaCanonica.get(chaveOf(ofBruta)) || ofBruta) : "Sem oficina";
      const oc = (c.ocorrencia && texto(r[c.ocorrencia])) || "Sem ocorrência";
      const eqNome = c.equipamento ? texto(r[c.equipamento]) : "";
      const local = c.setor ? texto(r[c.setor]) : "";
      /* Reincidência é medida no mesmo equipamento e no mesmo local, não no tipo de equipamento do prédio inteiro. */
      const eq = eqNome && local ? eqNome + " · " + local : eqNome || (local ? "Local: " + local : "");
      const s = c.situacao ? classeSituacao(r[c.situacao]) : "Fechadas";
      let g = grupos.get(un);
      if (!g) { g = { nome: un, qtd: 0, of: new Map(), oc: new Map(), cross: new Map(), abertas: 0, pendentes: 0, fechadas: 0, reinc: 0 }; grupos.set(un, g); }
      g.qtd++;
      /* Cruzamento oficina x ocorrência por unidade: alimenta os filtros do detalhamento. */
      const kc = of + "\u0001" + oc;
      let cx = g.cross.get(kc);
      if (!cx) { cx = { n: 0, bl: 0 }; g.cross.set(kc, cx); }
      cx.n++;
      if (s === "Abertas" || s === "Pendentes") cx.bl++;
      inc(g.of, of); inc(g.oc, oc); inc(oficinas, of); inc(ocorr, oc);
      if (s === "Abertas") { g.abertas++; backlog++; } else if (s === "Pendentes") { g.pendentes++; backlog++; } else g.fechadas++;
      if (c.data) {
        const d = parseData(r[c.data]);
        if (d) inc(meses, d.getFullYear() * 100 + d.getMonth());
      }
      if (OCORRENCIA_GENERICA.indexOf(norm(oc)) >= 0 || oc === "Sem ocorrência") genericas++;
      else if (eq) inc(rep, un + "\u0001" + eq + "\u0001" + oc);
    });
    const total = ativas.length;
    const reincidencias = [];
    rep.forEach((qtd, chave) => {
      if (qtd < MIN_REINCIDENCIA) return;
      const p = chave.split("\u0001");
      reincidencias.push({ unidade: p[0], equipamento: p[1] || "—", ocorrencia: p[2], qtd });
      const g = grupos.get(p[0]);
      if (g) g.reinc += qtd;
    });
    reincidencias.sort((a, b) => b.qtd - a.qtd);

    const unidades = Array.from(grupos.values()).map((g) => {
      const of = topo(g.of, 5), oc = topo(g.oc, 5);
      const d = acharDespesa(g.nome, desp);
      const pOs = total ? (g.qtd / total) * 100 : 0;
      const pDesp = d ? Number(d.percentual) : null;
      return {
        nome: g.nome, qtd: g.qtd, pOs, pDesp, indice: pDesp ? pOs / pDesp : null,
        oficina: of[0] ? of[0].nome : "", oficinaQtd: of[0] ? of[0].qtd : 0,
        ocorrencia: oc[0] ? oc[0].nome : "", ocorrenciaQtd: oc[0] ? oc[0].qtd : 0,
        cross: g.cross, oficinas: of, ocorrencias: oc, abertas: g.abertas, pendentes: g.pendentes, fechadas: g.fechadas,
        backlog: g.abertas + g.pendentes, reinc: g.reinc
      };
    });

    const serie = Array.from(meses.entries()).sort((a, b) => a[0] - b[0]).map((e) => ({
      chave: e[0], ano: Math.floor(e[0] / 100), mes: e[0] % 100, qtd: e[1]
    }));

    state.analise = {
      total, backlog, unidades, reincidencias, genericas,
      oficinas: topo(oficinas, 8), ocorrencias: topo(ocorr, 8), serie,
      osReincidentes: reincidencias.reduce((s, r) => s + r.qtd, 0),
      temDespesa: desp.length > 0 && unidades.some((u) => u.pDesp != null)
    };
    state.analise.insights = gerarInsights(state.analise);
    /* Um filtro do detalhamento que deixou de existir (ex.: outra empresa) é descartado. */
    [["fUn", "un"], ["fOf", "of"], ["fOc", "oc"]].forEach((p) => {
      if (state[p[0]] && !opcoesDetalhamento(p[1]).some((o) => o[0] === state[p[0]])) state[p[0]] = "";
    });
  }

  function gerarInsights(a) {
    const out = [];
    if (!a.total) return out;
    const rank = a.unidades.slice().sort((x, y) => y.qtd - x.qtd);
    const lider = rank[0];
    out.push({ tom: "info", texto: `<b>${esc(lider.nome)}</b> concentra ${fmtP(lider.pOs)} das OS corretivas (${fmtN(lider.qtd)} de ${fmtN(a.total)}).` });
    if (a.temDespesa) {
      const acima = a.unidades.filter((u) => u.indice != null && u.indice >= LIMITE_ATENCAO).sort((x, y) => y.indice - x.indice);
      acima.slice(0, 3).forEach((u) => {
        out.push({
          tom: u.indice >= LIMITE_CRITICO ? "critico" : "atencao",
          texto: `<b>${esc(u.nome)}</b> responde por ${fmtP(u.pOs)} das OS contra ${fmtP(u.pDesp)} da despesa operacional (índice ${fmtI(u.indice)}). A manutenção corretiva pesa mais que o tamanho da unidade sugere.`
        });
      });
      if (!acima.length) out.push({ tom: "info", texto: "Nenhuma unidade com volume de OS acima da proporção de despesa operacional no recorte atual." });
    } else {
      out.push({ tom: "atencao", texto: "Sem proporção de despesa operacional cadastrada, não dá para calcular o índice de intensidade. Informe os percentuais na aba Parâmetros." });
    }
    if (a.oficinas[0]) out.push({ tom: "info", texto: `A oficina <b>${esc(a.oficinas[0].nome)}</b> atende ${fmtP((a.oficinas[0].qtd / a.total) * 100)} das OS corretivas.` });
    const oc1 = a.ocorrencias.filter((o) => OCORRENCIA_GENERICA.indexOf(norm(o.nome)) < 0 && o.nome !== "Sem ocorrência")[0];
    if (oc1) out.push({ tom: "info", texto: `Problema mais frequente descrito: <b>${esc(oc1.nome)}</b>, com ${fmtN(oc1.qtd)} OS (${fmtP((oc1.qtd / a.total) * 100)}).` });
    if (a.genericas && a.genericas / a.total >= 0.15) {
      out.push({ tom: "atencao", texto: `${fmtP((a.genericas / a.total) * 100)} das OS (${fmtN(a.genericas)}) têm ocorrência genérica, como "Atendimento a chamado", "Correção" ou "Outros". Sem o problema descrito, não dá para medir reincidência nem causa raiz; vale padronizar o registro na abertura.` });
    }
    if (a.reincidencias.length) {
      const r = a.reincidencias[0];
      out.push({ tom: "atencao", texto: `${fmtN(a.reincidencias.length)} combinações de unidade, equipamento e ocorrência se repetem ${MIN_REINCIDENCIA} vezes ou mais (${fmtN(a.osReincidentes)} OS, ${fmtP((a.osReincidentes / a.total) * 100)} do volume). Maior caso: <b>${esc(r.ocorrencia)}</b> em ${esc(r.equipamento)} (${esc(r.unidade)}), ${fmtN(r.qtd)} OS.` });
    }
    out.push({ tom: a.backlog / a.total > 0.2 ? "atencao" : "info", texto: `${fmtP((a.backlog / a.total) * 100)} das OS ainda estão abertas ou pendentes (${fmtN(a.backlog)}).` });
    const hoje = new Date();
    const chaveAtual = hoje.getFullYear() * 100 + hoje.getMonth();
    const completos = a.serie.filter((s) => s.chave < chaveAtual);
    if (completos.length >= 2) {
      const u = completos[completos.length - 1], p = completos[completos.length - 2];
      const v = p.qtd ? ((u.qtd - p.qtd) / p.qtd) * 100 : 0;
      out.push({ tom: v > 15 ? "atencao" : "info", texto: `Último mês completo (${MESES[u.mes]}/${String(u.ano).slice(2)}): ${fmtN(u.qtd)} OS, ${v >= 0 ? "alta" : "queda"} de ${fmtP(Math.abs(v))} sobre ${MESES[p.mes]}/${String(p.ano).slice(2)}.` });
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Visão executiva                                                     */
  /* ------------------------------------------------------------------ */
  function selo() {
    const el = $("#status");
    if (modoDemo()) { el.textContent = "Dados de demonstração"; el.className = "selo demo"; }
    else { el.textContent = "API conectada"; el.className = "selo real"; }
  }

  function htmlFiltros() {
    const f = state.filtros;
    const demo = modoDemo();
    const ofs = opcoesOficina();
    return `<div class="cartao"><div class="filtros">
      <div class="campo"><label for="f-periodo">Período</label>
        <select id="f-periodo" data-change="periodo" ${demo ? "disabled" : ""}>${PERIODOS.map((p) => `<option value="${p[0]}" ${f.periodo === p[0] ? "selected" : ""}>${p[1]}</option>`).join("")}</select></div>
      <div class="campo"><label for="f-empresa">Empresa</label>
        <select id="f-empresa" data-change="empresa">${EMPRESAS.map((e) => `<option value="${e[0]}" ${f.empresa === e[0] ? "selected" : ""}>${e[1]}</option>`).join("")}</select></div>
      <div class="campo"><label for="f-oficina">Oficina</label>
        <select id="f-oficina" data-change="oficina"><option value="">Todas</option>${ofs.map((o) => `<option value="${esc(o)}" ${chaveOf(f.oficina) === chaveOf(o) ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></div>
      <div class="campo"><span>Situação das OS</span><div class="marcas">${["Abertas", "Pendentes", "Fechadas"].map((s) => `<label><input type="checkbox" data-change="sit" data-sit="${s}" ${f.sit[s] ? "checked" : ""}> ${s}</label>`).join("")}</div></div>
      <div class="campo"><span>&nbsp;</span><button class="btn" type="button" data-acao="atualizar" ${state.carregando ? "disabled" : ""}>Atualizar dados</button></div>
    </div></div>`;
  }

  function htmlKpis(a) {
    const lider = a.unidades.slice().sort((x, y) => y.qtd - x.qtd)[0];
    const criticas = a.unidades.filter((u) => u.indice != null && u.indice >= LIMITE_ATENCAO).length;
    return `<div class="grade c5">
      <div class="kpi"><span>OS corretivas</span><strong>${fmtN(a.total)}</strong><em>no recorte selecionado</em></div>
      <div class="kpi"><span>Unidade com maior volume</span><strong class="texto">${esc(lider ? lider.nome : "—")}</strong><em>${lider ? fmtN(lider.qtd) + " OS · " + fmtP(lider.pOs) : ""}</em></div>
      <div class="kpi ${criticas ? "alerta" : ""}"><span>Unidades acima da despesa</span><strong>${a.temDespesa ? fmtN(criticas) : "—"}</strong><em>${a.temDespesa ? "índice OS ÷ despesa ≥ " + fmtI(LIMITE_ATENCAO) : "informe as despesas em Parâmetros"}</em></div>
      <div class="kpi ${a.backlog / a.total > 0.2 ? "alerta" : ""}"><span>Backlog (abertas + pendentes)</span><strong>${fmtN(a.backlog)}</strong><em>${fmtP((a.backlog / a.total) * 100)} do volume</em></div>
      <div class="kpi ${a.osReincidentes ? "alerta" : ""}"><span>OS reincidentes</span><strong>${fmtN(a.osReincidentes)}</strong><em>${fmtN(a.reincidencias.length)} combinações repetidas</em></div>
    </div>`;
  }

  function htmlRanking(a) {
    const itens = a.unidades.slice().sort((x, y) => y.qtd - x.qtd).slice(0, 12);
    const maximo = Math.max.apply(null, itens.map((u) => Math.max(u.pOs, u.pDesp || 0))) || 1;
    return `<div class="cartao"><h2>Volume de OS corretivas por unidade</h2>
      <p class="legenda">Participação de cada unidade nas OS corretivas comparada à sua proporção na despesa operacional. Índice = % de OS ÷ % de despesa.</p>
      <div class="legenda-inline"><span><i></i>% das OS corretivas</span>${a.temDespesa ? '<span><i class="d"></i>% da despesa operacional</span>' : ""}</div>
      <div class="rank">${itens.map((u) => {
        const cls = u.indice == null ? "neutro" : u.indice >= LIMITE_CRITICO ? "critico" : u.indice >= LIMITE_ATENCAO ? "atencao" : "";
        const rot = u.indice == null ? "sem despesa" : "índice " + fmtI(u.indice);
        return `<div class="rank-item">
          <div class="rank-nome">${esc(u.nome)}<small>${esc(u.oficina)}${u.oficina ? " · " : ""}${esc(u.ocorrencia)}</small></div>
          <div class="barras"><div class="barra"><i style="width:${Math.max(1.5, (u.pOs / maximo) * 100)}%"></i></div>${u.pDesp != null ? `<div class="barra desp"><i style="width:${Math.max(1.5, (u.pDesp / maximo) * 100)}%"></i></div>` : ""}</div>
          <div class="rank-valor"><b>${fmtN(u.qtd)} OS · ${fmtP(u.pOs)}</b><br><span class="pill ${cls}">${rot}</span></div>
        </div>`;
      }).join("")}</div></div>`;
  }

  function htmlSerie(a) {
    const s = a.serie.slice(-12);
    if (s.length < 2) return "";
    const L = 620, A = 270, mE = 52, mD = 12, mT = 14, mB = 52;
    const max = Math.max.apply(null, s.map((x) => x.qtd));
    const passo = Math.pow(10, Math.floor(Math.log10(max || 1)));
    let topoEscala = Math.ceil(max / passo) * passo;
    if (topoEscala / passo < 3) topoEscala = Math.ceil(max / (passo / 2)) * (passo / 2);
    const larg = (L - mE - mD) / s.length;
    const y = (v) => mT + (A - mT - mB) * (1 - v / topoEscala);
    let g = "";
    for (let i = 0; i <= 4; i++) {
      const v = (topoEscala / 4) * i;
      g += `<line x1="${mE}" x2="${L - mD}" y1="${y(v)}" y2="${y(v)}" stroke="#d9e2dd" stroke-width="1"/><text x="${mE - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#5b6b64">${fmtN(v)}</text>`;
    }
    const barras = s.map((x, i) => {
      const bx = mE + i * larg + larg * 0.18, bw = larg * 0.64;
      return `<rect x="${bx}" y="${y(x.qtd)}" width="${bw}" height="${A - mB - y(x.qtd)}" rx="3" fill="#00995d"/>
        <text x="${bx + bw / 2}" y="${y(x.qtd) - 5}" text-anchor="middle" font-size="11" fill="#1d2a25" font-weight="600">${fmtN(x.qtd)}</text>
        <text x="${bx + bw / 2}" y="${A - mB + 16}" text-anchor="middle" font-size="11" fill="#5b6b64">${MESES[x.mes]}/${String(x.ano).slice(2)}</text>`;
    }).join("");
    return `<div class="cartao"><h2>Evolução mensal das OS corretivas</h2>
      <p class="legenda">Quantidade de OS corretivas por mês de abertura (últimos ${s.length} meses com registro). Mês corrente pode estar incompleto.</p>
      <svg viewBox="0 0 ${L} ${A}" width="100%" role="img" aria-label="OS corretivas por mês">
        ${g}<line x1="${mE}" x2="${L - mD}" y1="${A - mB}" y2="${A - mB}" stroke="#5b6b64"/>${barras}
        <text x="${(mE + L - mD) / 2}" y="${A - 8}" text-anchor="middle" font-size="12" fill="#5b6b64">Mês de abertura</text>
        <text transform="translate(13 ${(mT + A - mB) / 2}) rotate(-90)" text-anchor="middle" font-size="12" fill="#5b6b64">OS corretivas (quantidade)</text>
      </svg></div>`;
  }

  function htmlTop(titulo, legenda, itens, total) {
    const max = itens.length ? itens[0].qtd : 1;
    return `<div class="cartao"><h2>${titulo}</h2><p class="legenda">${legenda}</p><div class="top">${itens.map((i) =>
      `<div class="top-item"><span>${esc(i.nome)}</span><b>${fmtN(i.qtd)} · ${fmtP((i.qtd / total) * 100)}</b><div class="barra"><i style="width:${(i.qtd / max) * 100}%"></i></div></div>`).join("")}</div></div>`;
  }

  /* Números de uma unidade dentro dos filtros de oficina e ocorrência do detalhamento. */
  function visaoUnidade(u) {
    const fo = state.fOf, fc = state.fOc;
    if (!fo && !fc) return { qtd: u.qtd, backlog: u.backlog, oficina: u.oficina, oficinaQtd: u.oficinaQtd, ocorrencia: u.ocorrencia, ocorrenciaQtd: u.ocorrenciaQtd, reinc: u.reinc, oficinas: u.oficinas, ocorrencias: u.ocorrencias, filtrada: false };
    let qtd = 0, bl = 0;
    const mo = new Map(), mc = new Map();
    u.cross.forEach((x, k) => {
      const p = k.split("\u0001");
      if ((fo && p[0] !== fo) || (fc && p[1] !== fc)) return;
      qtd += x.n; bl += x.bl; inc(mo, p[0], x.n); inc(mc, p[1], x.n);
    });
    const o = topo(mo, 5), c = topo(mc, 5);
    return { qtd, backlog: bl, oficina: o[0] ? o[0].nome : "", oficinaQtd: o[0] ? o[0].qtd : 0, ocorrencia: c[0] ? c[0].nome : "", ocorrenciaQtd: c[0] ? c[0].qtd : 0, reinc: null, oficinas: o, ocorrencias: c, filtrada: true };
  }

  /* Opções de cada dropdown, já com a contagem, respeitando os outros dois filtros. */
  function opcoesDetalhamento(dim) {
    const a = state.analise, mapa = new Map();
    a.unidades.forEach((u) => {
      if (dim !== "un" && state.fUn && u.nome !== state.fUn) return;
      let n = 0;
      u.cross.forEach((x, k) => {
        const p = k.split("\u0001");
        if (dim !== "of" && state.fOf && p[0] !== state.fOf) return;
        if (dim !== "oc" && state.fOc && p[1] !== state.fOc) return;
        n += x.n;
        if (dim === "of") inc(mapa, p[0], x.n);
        if (dim === "oc") inc(mapa, p[1], x.n);
      });
      if (dim === "un" && n > 0) mapa.set(u.nome, n);
    });
    const lista = Array.from(mapa.entries());
    return dim === "un" ? lista.sort((x, y) => x[0].localeCompare(y[0], "pt-BR")) : lista.sort((x, y) => y[1] - x[1]);
  }

  function htmlBarraUn() {
    const sel = (id, rotulo, dim, atual) => `<div class="campo"><label for="${id}">${rotulo}</label><select id="${id}" data-change="${dim}">
      <option value="">Todas</option>${opcoesDetalhamento(dim === "fUn" ? "un" : dim === "fOf" ? "of" : "oc").map((o) => `<option value="${esc(o[0])}" ${atual === o[0] ? "selected" : ""}>${esc(o[0])} (${fmtN(o[1])})</option>`).join("")}</select></div>`;
    const ativo = state.fUn || state.fOf || state.fOc;
    return `<div class="filtros" style="margin-bottom:12px">${sel("f-un", "Unidade", "fUn", state.fUn)}${sel("f-of", "Oficina", "fOf", state.fOf)}${sel("f-oc", "Ocorrência", "fOc", state.fOc)}
      <div class="campo"><span>&nbsp;</span><div style="display:flex;gap:8px">${ativo ? `<button class="btn sec mini" type="button" data-acao="limparFiltrosUn">Limpar filtros</button>` : ""}<button class="btn sec mini" type="button" data-acao="exportarUnidades">Exportar CSV</button></div></div></div>
      ${state.fOf || state.fOc ? `<p class="legenda" style="margin:-2px 0 10px">Com oficina ou ocorrência escolhida, "% OS" e o índice passam a comparar a participação de cada unidade <b>naquele tipo de OS</b> com a sua proporção na despesa.</p>` : ""}`;
  }

  function linhasUnidades() {
    const a = state.analise;
    const todas = a.unidades.map((u) => Object.assign({}, u, visaoUnidade(u)));
    const soma = todas.reduce((s, u) => s + u.qtd, 0);
    todas.forEach((u) => { u.pOs = soma ? (u.qtd / soma) * 100 : 0; u.indice = u.pDesp ? u.pOs / u.pDesp : null; });
    let lista = todas.filter((u) => u.qtd > 0 && (!state.fUn || u.nome === state.fUn));
    const o = state.ordem;
    lista.sort((x, y) => {
      const vx = x[o.chave], vy = y[o.chave];
      if (typeof vx === "string" || typeof vy === "string") return String(vx || "").localeCompare(String(vy || ""), "pt-BR") * o.dir;
      return ((vx == null ? -Infinity : vx) - (vy == null ? -Infinity : vy)) * o.dir;
    });
    return lista;
  }

  function htmlTabelaUnidades() {
    const a = state.analise;
    const cols = [["nome", "Unidade"], ["qtd", "OS", 1], ["pOs", "% OS", 1]];
    if (a.temDespesa) cols.push(["pDesp", "% despesa", 1], ["indice", "Índice", 1]);
    cols.push(["oficina", "Oficina principal"], ["ocorrencia", "Ocorrência principal"], ["backlog", "Backlog", 1], ["reinc", "Reincid.", 1]);
    const o = state.ordem;
    const lista = linhasUnidades();
    const cab = cols.map((c) => `<th class="${c[2] ? "num" : ""}" data-acao="ordenar" data-chave="${c[0]}">${c[1]}${o.chave === c[0] ? `<span class="seta">${o.dir > 0 ? "▲" : "▼"}</span>` : ""}</th>`).join("");
    const corpo = lista.map((u) => {
      const cls = u.indice == null ? "neutro" : u.indice >= LIMITE_CRITICO ? "critico" : u.indice >= LIMITE_ATENCAO ? "atencao" : "";
      const aberto = state.expandidas[u.nome];
      let l = `<tr class="clicavel" data-acao="expandir" data-nome="${esc(u.nome)}"><td><b>${aberto ? "▾" : "▸"}</b> ${esc(u.nome)}</td><td class="num">${fmtN(u.qtd)}</td><td class="num">${fmtP(u.pOs)}</td>`;
      if (a.temDespesa) l += `<td class="num">${fmtP(u.pDesp)}</td><td class="num"><span class="pill ${cls}">${fmtI(u.indice)}</span></td>`;
      l += `<td>${esc(u.oficina)} <span class="legenda">(${fmtN(u.oficinaQtd)})</span></td><td>${esc(u.ocorrencia)} <span class="legenda">(${fmtN(u.ocorrenciaQtd)})</span></td><td class="num">${fmtN(u.backlog)}</td><td class="num">${u.reinc == null ? "—" : fmtN(u.reinc)}</td></tr>`;
      if (aberto) {
        l += `<tr class="detalhe"><td colspan="${cols.length}"><b>Oficinas:</b> ${u.oficinas.map((x) => esc(x.nome) + " (" + fmtN(x.qtd) + ")").join(" · ")}<br><b>Ocorrências:</b> ${u.ocorrencias.map((x) => esc(x.nome) + " (" + fmtN(x.qtd) + ")").join(" · ")}<br><b>Situação:</b> ${u.filtrada ? fmtN(u.backlog) + " abertas ou pendentes neste filtro" : fmtN(u.abertas) + " abertas · " + fmtN(u.pendentes) + " pendentes · " + fmtN(u.fechadas) + " fechadas"}</td></tr>`;
      }
      return l;
    }).join("");
    return `<div class="rolagem"><table><thead><tr>${cab}</tr></thead><tbody>${corpo || `<tr><td colspan="${cols.length}">Nenhuma unidade nesse filtro.</td></tr>`}</tbody></table></div>`;
  }

  function htmlReincidencias(a) {
    if (!a.reincidencias.length) return "";
    return `<div class="cartao"><h2>Problemas reincidentes</h2><p class="legenda">Mesma ocorrência no mesmo equipamento e na mesma unidade, com ${MIN_REINCIDENCIA} ou mais OS no recorte. Candidatos a análise de causa raiz ou substituição.</p>
      <div class="rolagem"><table><thead><tr><th>Unidade</th><th>Equipamento</th><th>Ocorrência</th><th class="num">OS</th></tr></thead><tbody>${a.reincidencias.slice(0, 15).map((r) =>
        `<tr><td>${esc(r.unidade)}</td><td>${esc(r.equipamento)}</td><td>${esc(r.ocorrencia)}</td><td class="num"><b>${fmtN(r.qtd)}</b></td></tr>`).join("")}</tbody></table></div></div>`;
  }

  /* Relatório estático: um único arquivo HTML, sem servidor e sem linhas individuais de OS (só números agregados). */
  function tabelaRelatorio(a) {
    const lista = a.unidades.slice().sort((x, y) => y.qtd - x.qtd);
    const cols = 5 + (a.temDespesa ? 2 : 0) + 1;
    const cab = `<th>Unidade</th><th class="num">OS</th><th class="num">% OS</th>${a.temDespesa ? '<th class="num">% despesa</th><th class="num">Índice</th>' : ""}<th>Oficina principal</th><th>Ocorrência principal</th><th class="num">Backlog</th><th class="num">Reincid.</th>`;
    const corpo = lista.map((u) => {
      const cls = u.indice == null ? "neutro" : u.indice >= LIMITE_CRITICO ? "critico" : u.indice >= LIMITE_ATENCAO ? "atencao" : "";
      let l = `<tr><td><b>${esc(u.nome)}</b></td><td class="num">${fmtN(u.qtd)}</td><td class="num">${fmtP(u.pOs)}</td>`;
      if (a.temDespesa) l += `<td class="num">${fmtP(u.pDesp)}</td><td class="num"><span class="pill ${cls}">${fmtI(u.indice)}</span></td>`;
      l += `<td>${esc(u.oficina)} <span class="legenda">(${fmtN(u.oficinaQtd)})</span></td><td>${esc(u.ocorrencia)} <span class="legenda">(${fmtN(u.ocorrenciaQtd)})</span></td><td class="num">${fmtN(u.backlog)}</td><td class="num">${fmtN(u.reinc)}</td></tr>`;
      l += `<tr class="detalhe"><td colspan="${cols + 2}"><b>Oficinas:</b> ${u.oficinas.map((x) => esc(x.nome) + " (" + fmtN(x.qtd) + ")").join(" · ")}<br><b>Ocorrências:</b> ${u.ocorrencias.map((x) => esc(x.nome) + " (" + fmtN(x.qtd) + ")").join(" · ")}<br><b>Situação:</b> ${fmtN(u.abertas)} abertas · ${fmtN(u.pendentes)} pendentes · ${fmtN(u.fechadas)} fechadas</td></tr>`;
      return l;
    }).join("");
    return `<div class="rolagem"><table><thead><tr>${cab}</tr></thead><tbody>${corpo}</tbody></table></div>`;
  }

  function montarRelatorio(a, css) {
    const f = state.filtros;
    const periodo = (PERIODOS.find((p) => p[0] === f.periodo) || [])[1] || f.periodo;
    const empresa = (EMPRESAS.find((e) => e[0] === f.empresa) || [])[1] || "Todas";
    const sits = ["Abertas", "Pendentes", "Fechadas"].filter((s) => f.sit[s]).join(", ");
    const agora = (state.geradoEm || new Date()).toLocaleString("pt-BR");
    let h = "";
    if (modoDemo()) h += `<div class="aviso"><b>Dados de demonstração, fictícios.</b>Não use estes números como resultado real.</div>`;
    h += `<div class="cartao"><h2>Recorte do relatório</h2><p class="legenda">Período: <b>${esc(periodo)}</b> · Empresa: <b>${esc(empresa)}</b> · Oficina: <b>${esc(f.oficina || "Todas")}</b> · Situações: <b>${esc(sits || "nenhuma")}</b><br>Dados extraídos em ${esc(agora)}. Este arquivo é uma fotografia: os números não se atualizam sozinhos.</p></div>`;
    h += htmlKpis(a);
    h += `<div class="cartao"><h2>Leitura executiva</h2><ul class="leitura">${a.insights.map((i) => `<li class="${i.tom === "info" ? "" : i.tom}">${i.texto}</li>`).join("")}</ul></div>`;
    h += `<div class="grade c2">${htmlRanking(a)}<div style="display:grid;gap:18px;align-content:start">${htmlSerie(a)}</div></div>`;
    h += `<div class="grade c2e">${htmlTop("Oficinas com mais OS", "Quantidade e participação no total de OS corretivas.", a.oficinas, a.total)}${htmlTop("Ocorrências mais frequentes", "Tipo de problema que mais gera OS corretiva.", a.ocorrencias, a.total)}</div>`;
    h += `<div class="cartao"><h2>Detalhamento por unidade</h2>${tabelaRelatorio(a)}</div>`;
    h += htmlReincidencias(a);
    h += `<div class="cartao"><h2>Como os números são calculados</h2><p class="legenda">Entram OS de manutenção corretiva nas situações indicadas; canceladas ficam de fora${state.semFalsoChamado ? " e " + fmtN(state.semFalsoChamado) + " falsos chamados foram descartados" : ""}. A unidade é deduzida do centro de custo e do setor. A participação é a quantidade da unidade dividida pelo total do recorte. O índice de intensidade divide essa participação pela proporção de despesa operacional (acima de ${fmtI(LIMITE_ATENCAO)} é atenção, acima de ${fmtI(LIMITE_CRITICO)} é crítico). Reincidência: mesma ocorrência, no mesmo equipamento e local, com ${MIN_REINCIDENCIA} ou mais OS.</p></div>`;
    return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Unimed Maceió | Relatório de OS corretivas</title><style>${css}</style></head><body>
<header class="topo"><div class="topo-interno"><div class="marca"><div class="wordmark"><span class="w1">unimed</span><span class="w2">Maceió</span></div></div>
<div class="titulo"><strong>Relatório de OS corretivas por unidade</strong><span>${esc(periodo)} · ${esc(empresa)}</span></div></div></header>
<main class="conteudo">${h}</main><footer class="rodape">Unimed Maceió · Painel de Manutenção · Relatório estático gerado em ${esc(agora)}</footer></body></html>`;
  }

  function renderExecutiva() {
    const v = $("#view");
    let h = "";
    if (modoDemo()) {
      h += `<div class="aviso"><b>Você está vendo dados de demonstração, fictícios.</b>${state.conexao.configurado ? "A API está configurada; desative a demonstração em Parâmetros para ver os números reais." : "Para ver os números reais, informe a URL e a chave da API na aba Parâmetros."}</div>`;
    }
    h += htmlFiltros();
    if (state.carregando) { v.innerHTML = h + `<div class="carregando">Carregando ordens de serviço…</div>`; return; }
    if (state.erro) { v.innerHTML = h + `<div class="aviso erro"><b>Não foi possível carregar os dados.</b>${esc(state.erro)}</div>`; return; }
    const a = state.analise;
    if (!a || !a.total) { v.innerHTML = h + `<div class="aviso"><b>Nenhuma OS corretiva encontrada.</b>Ajuste o período, a empresa ou as situações e atualize.</div>`; return; }
    h += `<p class="legenda" style="margin-top:-6px">Atualizado em ${state.geradoEm.toLocaleString("pt-BR")} · Fonte: listagem analítica de OS, tipo de manutenção corretiva</p>`;
    h += htmlKpis(a);
    h += `<div class="cartao"><h2>Leitura executiva</h2><p class="legenda">Pontos que merecem atenção no recorte atual, gerados automaticamente a partir dos dados.</p><ul class="leitura">${a.insights.map((i) => `<li class="${i.tom === "info" ? "" : i.tom}">${i.texto}</li>`).join("")}</ul></div>`;
    h += `<div class="grade c2">${htmlRanking(a)}<div style="display:grid;gap:18px;align-content:start">${htmlSerie(a)}</div></div>`;
    h += `<div class="grade c2e">${htmlTop("Oficinas com mais OS", "Quantidade e participação no total de OS corretivas.", a.oficinas, a.total)}${htmlTop("Ocorrências mais frequentes", "Tipo de problema que mais gera OS corretiva (ex.: lâmpada queimada).", a.ocorrencias, a.total)}</div>`;
    h += `<div class="cartao"><h2>Detalhamento por unidade</h2><p class="legenda">Clique em uma unidade para ver oficinas, ocorrências e situação. Clique no título da coluna para ordenar.</p>
      <div id="barra-un">${htmlBarraUn()}</div>
      <div id="tabela-un">${htmlTabelaUnidades()}</div></div>`;
    h += htmlReincidencias(a);
    h += `<details class="cartao"><summary>Como os números são calculados</summary><p class="legenda" style="margin-top:8px">Entram OS de manutenção corretiva nas situações marcadas acima; canceladas ficam de fora${state.semFalsoChamado ? " e " + fmtN(state.semFalsoChamado) + " falsos chamados foram descartados" : ""}. A unidade é deduzida do centro de custo e do setor pelas regras em Parâmetros, e oficinas com grafias diferentes são unificadas. A participação da unidade é a quantidade dela dividida pelo total do recorte. O índice de intensidade divide essa participação pela proporção de despesa operacional da unidade (Parâmetros): acima de ${fmtI(LIMITE_ATENCAO)} indica atenção e acima de ${fmtI(LIMITE_CRITICO)}, situação crítica. Colunas usadas da API: ${Object.keys(PAPEIS).map((p) => PAPEIS[p].rotulo + " = " + (state.campos[p] || "não encontrada")).join("; ")}.</p></details>`;
    v.innerHTML = h;
  }

  /* ------------------------------------------------------------------ */
  /* Consulta                                                            */
  /* ------------------------------------------------------------------ */
  const OPC_TIPO = [["Todos", "Todos"], ["ApenasPreventiva", "Apenas preventiva"], ["ApenasCorretiva", "Apenas corretiva"]];
  const OPC_BOOL = [["true", "Sim"], ["false", "Não"]];
  const OPC_SIT = [["0", "Todas"], ["1", "Abertas"], ["2", "Pendentes"], ["3", "Fechadas"], ["4", "Canceladas"]];

  /* Códigos do GlobalThings (descobertos na própria API). As oficinas têm um código por empresa. */
  const EMPRESAS_API = [["0", "Todas"], ["1", "Engenharia Clínica"], ["8", "Serviços Próprios"], ["7", "Manutenção Predial"]];
  const OFICINAS_API = [
    [1, "Engenharia Clínica", "1"], [5, "Serviço terceirizado/auxiliar", "1"], [127, "Instrumentais", "1"], [128, "Serviço externo - em contrato", "1"],
    [41, "Ar-condicionado/Refrigeração", "7"], [43, "Civil", "7"], [44, "Elétrica", "7"], [45, "Sistema de gases", "7"], [46, "Hidráulica", "7"],
    [47, "Marcenaria", "7"], [48, "Mecânica", "7"], [49, "Pintura", "7"], [53, "Granito", "7"], [54, "TV por assinatura", "7"],
    [55, "Cobertura/Telhado", "7"], [56, "Funilaria", "7"], [57, "Saneamento", "7"], [58, "Serviços terceirizados", "7"], [59, "Serviços", "7"],
    [84, "Análise", "7"], [85, "Calibração", "7"], [86, "Patrimônio", "7"], [91, "Transporte de mobília", "7"], [92, "Obras", "7"],
    [125, "Manutenção preventiva Unidade Gruta", "7"],
    [61, "Ar-condicionado/Refrigeração", "8"], [62, "Civil", "8"], [63, "Cobertura/Telhado", "8"], [64, "Elétrica", "8"], [65, "Funilaria", "8"],
    [67, "Hidráulica", "8"], [68, "Marcenaria", "8"], [69, "Mecânica", "8"], [70, "Pintura", "8"], [71, "Saneamento", "8"],
    [72, "Serviços", "8"], [73, "Serviços terceirizados", "8"], [74, "Sistema de acesso", "8"], [75, "Sistema de gases", "8"],
    [77, "Automotiva", "8"], [78, "Reforma", "8"], [80, "Mobílias", "8"], [90, "Transporte", "8"]
  ];
  function opcoesOficinaApi(emp) {
    const nomeEmp = (id) => (EMPRESAS_API.find((e) => e[0] === id) || [])[1] || "";
    const lista = OFICINAS_API.filter((o) => !emp || emp === "0" || o[2] === emp).slice().sort((a, b) => a[1].localeCompare(b[1], "pt-BR") || a[2].localeCompare(b[2]));
    const semEmpresa = !emp || emp === "0";
    return [["", "Todas"]].concat(lista.map((o) => [String(o[0]), o[1] + (semEmpresa ? " · " + nomeEmp(o[2]) : "")]));
  }

  const ENDPOINTS = {
    os: {
      nome: "Listagem analítica de OS", resumo: "Ordens de serviço com filtros de período, tipo e situação",
      path: "/api/pbi/v1/listagem_analitica_das_os",
      campos: [
        { k: "tipoManutencao", r: "Tipo de manutenção", t: "select", o: OPC_TIPO, d: "Todos" },
        { k: "periodo", r: "Período", t: "select", o: PERIODOS, d: "MesAtual" },
        { k: "listaEmpresaId", r: "Empresa", t: "empresa", d: "0" },
        { k: "Oficinas", r: "Oficina", t: "oficina", d: "" },
        { k: "tiposManutencoes", r: "Tipos de manutenção (códigos, vírgula)", t: "list", d: "" },
        { k: "situacaoOs", r: "Situação da OS", t: "multi", o: OPC_SIT, d: ["0"] }
      ],
      presets: [
        ["Corretivas do ano", { tipoManutencao: "ApenasCorretiva", periodo: "AnoCorrente", listaEmpresaId: "0", situacaoOs: ["1", "2", "3"] }],
        ["Backlog", { tipoManutencao: "Todos", periodo: "Todos", situacaoOs: ["1", "2"] }],
        ["Produção planejada", { tipoManutencao: "Todos", periodo: "DoisAnosCorrente", tiposManutencoes: "2,6,17,18", situacaoOs: ["1", "2", "3"] }],
        ["Produção demandada", { tipoManutencao: "Todos", periodo: "DoisAnosCorrente", tiposManutencoes: "1,3,8,22,23,25,26", situacaoOs: ["1", "2", "3"] }]
      ]
    },
    equipamentos: {
      nome: "Equipamentos", resumo: "Cadastro de equipamentos, componentes e custo de substituição",
      path: "/api/pbi/v1/equipamentos",
      campos: [
        { k: "apenasAtivos", r: "Apenas ativos", t: "select", o: OPC_BOOL, d: "true" },
        { k: "incluirComponentes", r: "Incluir componentes", t: "select", o: OPC_BOOL, d: "false" },
        { k: "incluirCustoSubstituicao", r: "Incluir custo de substituição", t: "select", o: OPC_BOOL, d: "false" },
        { k: "listaEmpresaId", r: "Empresa", t: "empresa", d: "0" }
      ], presets: []
    },
    cronograma: {
      nome: "Cronograma de manutenção", resumo: "Manutenções planejadas em um intervalo de datas",
      path: "/api/pbi/v1/cronograma",
      campos: [
        { k: "dataInicio", r: "Data inicial", t: "date", d: "" },
        { k: "dataFim", r: "Data final", t: "date", d: "" },
        { k: "listaEmpresaId", r: "Empresa", t: "empresa", d: "0" }
      ], presets: []
    },
    tipos: {
      nome: "Tipos de manutenção", resumo: "Códigos e descrições dos tipos de manutenção",
      path: "/api/pbi/v1/tipo_manutencao",
      campos: [
        { k: "apenasAtivos", r: "Apenas ativos", t: "select", o: OPC_BOOL, d: "true" },
        { k: "tipo", r: "Tipo", t: "select", o: OPC_TIPO, d: "Todos" }
      ], presets: []
    },
    livre: {
      nome: "Consulta livre (endpoints novos)", resumo: "TMEF, TPM, disponibilidade e monitores: informe o caminho do manual",
      path: "", livre: true,
      campos: [
        { k: "__token", r: "Token a usar", t: "select", o: TOKENS.map((t) => [t[0], t[1]]), d: "API_PBI_REL_TMEF" },
        { k: "__caminho", r: "Caminho do endpoint (ex.: /api/pbi/v1/nome_do_endpoint)", t: "text", d: "/api/pbi/v1/" },
        { k: "__consulta", r: "Parâmetros (ex.: periodo=MesAtual&listaEmpresaId=0)", t: "text", d: "" }
      ], presets: []
    },
    anexosEq: {
      nome: "Anexos de equipamento", resumo: "Arquivos anexados aos equipamentos",
      path: "/api/pbi/v1/anexos_equipamento",
      campos: [
        { k: "filtros.empresaIds", r: "Empresa", t: "empresa", d: "0" },
        { k: "filtros.tiposDocumentosIds", r: "Tipos de documento (códigos)", t: "list", d: "" },
        { k: "filtros.setoresIds", r: "Setores (códigos)", t: "list", d: "", av: 1 },
        { k: "filtros.equipamentosId", r: "Equipamentos (códigos)", t: "list", d: "", av: 1 },
        { k: "filtros.familiaEquipamentosIds", r: "Famílias (códigos)", t: "list", d: "", av: 1 },
        { k: "filtros.modeloIds", r: "Modelos (códigos)", t: "list", d: "", av: 1 },
        { k: "filtros.fabricantesIds", r: "Fabricantes (códigos)", t: "list", d: "", av: 1 },
        { k: "filtros.tags", r: "Tags", t: "list", d: "", av: 1 },
        { k: "filtros.nSeries", r: "Números de série", t: "list", d: "", av: 1 },
        { k: "filtros.patrimonios", r: "Patrimônios", t: "list", d: "", av: 1 },
        { k: "filtros.dataCadastroEquipamentoInicio", r: "Cadastro do equipamento: de", t: "date", d: "", av: 1 },
        { k: "filtros.dataCadastroEquipamentoFim", r: "Cadastro do equipamento: até", t: "date", d: "", av: 1 },
        { k: "filtros.dataInclusaoInicio", r: "Inclusão do anexo: de", t: "date", d: "", av: 1 },
        { k: "filtros.dataInclusaoFim", r: "Inclusão do anexo: até", t: "date", d: "", av: 1 }
      ], presets: []
    },
    anexosOs: {
      nome: "Anexos de ordem de serviço", resumo: "Arquivos anexados às OS",
      path: "/api/pbi/v1/anexos_os",
      campos: [
        { k: "filtros.empresaIds", r: "Empresa", t: "empresa", d: "0" },
        { k: "filtros.oficinasIds", r: "Oficina", t: "oficina", d: "" },
        { k: "filtros.tiposDocumentosIds", r: "Tipos de documento (códigos)", t: "list", d: "" },
        { k: "filtros.tiposManutencoesIds", r: "Tipos de manutenção (códigos)", t: "list", d: "", av: 1 },
        { k: "filtros.situacaoOS", r: "Situação da OS (códigos)", t: "list", d: "", av: 1 },
        { k: "filtros.dataAberturaOSInicial", r: "Abertura da OS: de", t: "date", d: "", av: 1 },
        { k: "filtros.dataAberturaOSFim", r: "Abertura da OS: até", t: "date", d: "", av: 1 }
      ], presets: []
    }
  };

  function valoresPadrao(id) {
    const v = {};
    ENDPOINTS[id].campos.forEach((c) => { v[c.k] = Array.isArray(c.d) ? c.d.slice() : c.d; });
    return v;
  }

  function dataApi(iso) {
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? m[2] + "/" + m[3] + "/" + m[1] : iso;
  }

  function montarConsulta() {
    const e = ENDPOINTS[state.consulta.endpoint];
    const v = state.consulta.valores;
    if (e.livre) {
      let cam = String(v.__caminho || "").trim();
      if (cam && cam[0] !== "/") cam = "/" + cam;
      const q = String(v.__consulta || "").trim().replace(/^\?/, "");
      return cam + (q ? "?" + q : "");
    }
    const pares = [];
    e.campos.forEach((c) => {
      const val = v[c.k];
      if (c.t === "multi") (val || []).forEach((x) => pares.push([c.k, x]));
      else if (c.t === "list") String(val || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean).forEach((x) => pares.push([c.k, x]));
      else if (c.t === "date") { if (val) pares.push([c.k, dataApi(val)]); }
      else if (val !== "" && val != null) pares.push([c.k, val]);
    });
    return e.path + (pares.length ? "?" + qs(pares) : "");
  }

  function validarConsulta() {
    const id = state.consulta.endpoint, v = state.consulta.valores;
    if (id === "cronograma" && (!v.dataInicio || !v.dataFim)) return "Informe a data inicial e a data final do cronograma.";
    if (id === "livre" && !/^\/api\/pbi\/v1\/[A-Za-z0-9_\-\/]+/.test(String(v.__caminho || "").trim())) return "Informe o caminho completo do endpoint, começando por /api/pbi/v1/.";
    return null;
  }

  async function executarConsulta() {
    const q = state.consulta;
    const falta = validarConsulta();
    if (falta) { q.erro = falta; renderConsultaResultado(); return; }
    q.carregando = true; q.erro = null; q.pagina = 1; q.busca = ""; q.ordem = { chave: null, dir: 1 };
    q.url = montarConsulta();
    q.inicio = Date.now();
    q.abort = new AbortController();
    const limite = setTimeout(() => { if (q.abort) q.abort.abort(); }, 280000);
    clearInterval(q.tick);
    q.tick = setInterval(() => { const el = $("#consulta-seg"); if (el) el.textContent = Math.round((Date.now() - q.inicio) / 1000) + " s"; }, 500);
    renderConsultaResultado();
    const t0 = performance.now();
    try {
      let linhas;
      if (modoDemo()) {
        if (q.endpoint !== "os") throw new Error("No modo de demonstração só a listagem de OS tem dados. Conecte a API em Parâmetros para consultar os demais endpoints.");
        linhas = gerarDemo().slice(0, 400);
      } else {
        linhas = extrairLista(await chamarApi(q.url, ENDPOINTS[q.endpoint].livre ? q.valores.__token : null, q.abort.signal));
      }
      q.linhas = linhas;
      const set = new Set();
      linhas.slice(0, 200).forEach((l) => { if (l && typeof l === "object") Object.keys(l).forEach((k) => set.add(k)); });
      q.colunas = Array.from(set);
      q.rodou = true;
    } catch (e) {
      q.erro = e.message; q.linhas = []; q.colunas = []; q.rodou = true;
    }
    q.ms = performance.now() - t0;
    q.carregando = false;
    clearTimeout(limite); clearInterval(q.tick); q.abort = null;
    renderConsultaResultado();
  }

  function campoHtml(c) {
    const v = state.consulta.valores[c.k];
    const id = "q-" + c.k.replace(/\W/g, "_");
    if (c.t === "empresa" || c.t === "oficina") {
      let opcoes = EMPRESAS_API;
      if (c.t === "oficina") {
        const ef = ENDPOINTS[state.consulta.endpoint].campos.find((x) => x.t === "empresa");
        opcoes = opcoesOficinaApi(ef ? state.consulta.valores[ef.k] : "0");
      }
      return `<div class="campo"><label for="${id}">${c.r}</label><select id="${id}" data-change="q" data-k="${c.k}">${opcoes.map((o) => `<option value="${esc(o[0])}" ${String(v == null ? "" : v) === String(o[0]) ? "selected" : ""}>${esc(o[1])}</option>`).join("")}</select></div>`;
    }
    if (c.t === "select") return `<div class="campo"><label for="${id}">${c.r}</label><select id="${id}" data-change="q" data-k="${c.k}">${c.o.map((o) => `<option value="${o[0]}" ${String(v) === String(o[0]) ? "selected" : ""}>${o[1]}</option>`).join("")}</select></div>`;
    if (c.t === "multi") return `<div class="campo"><span>${c.r}</span><div class="marcas">${c.o.map((o) => `<label><input type="checkbox" data-change="qm" data-k="${c.k}" value="${o[0]}" ${(v || []).indexOf(o[0]) >= 0 ? "checked" : ""}> ${o[1]}</label>`).join("")}</div></div>`;
    if (c.t === "date") return `<div class="campo"><label for="${id}">${c.r}</label><input id="${id}" type="date" value="${esc(v)}" data-change="q" data-k="${c.k}"></div>`;
    return `<div class="campo"><label for="${id}">${c.r}</label><input id="${id}" type="text" value="${esc(v)}" data-change="q" data-k="${c.k}"></div>`;
  }

  function renderConsulta() {
    const q = state.consulta;
    if (!q.valores || !Object.keys(q.valores).length) q.valores = valoresPadrao(q.endpoint);
    const e = ENDPOINTS[q.endpoint];
    const comuns = e.campos.filter((c) => !c.av), avancados = e.campos.filter((c) => c.av);
    let h = "";
    if (modoDemo()) h += `<div class="aviso"><b>Modo de demonstração.</b>Só a listagem de OS retorna dados fictícios. Conecte a API em Parâmetros para consultar todos os endpoints.</div>`;
    h += `<div class="cartao"><h2>Escolha o que consultar</h2><p class="legenda">Cada opção é um endpoint da API de indicadores.</p>
      <div class="endpoints">${Object.keys(ENDPOINTS).map((id) => `<button type="button" class="endpoint ${id === q.endpoint ? "ativo" : ""}" data-acao="endpoint" data-id="${id}"><strong>${ENDPOINTS[id].nome}</strong><span>${ENDPOINTS[id].resumo}</span></button>`).join("")}</div></div>`;
    h += `<div class="cartao"><h2>${e.nome}</h2><p class="legenda">Preencha os filtros e execute a consulta.</p>`;
    if (e.presets.length) h += `<div class="presets"><span>Atalhos:</span>${e.presets.map((p, i) => `<button type="button" class="btn sec mini" data-acao="preset" data-i="${i}">${p[0]}</button>`).join("")}</div>`;
    h += `<div class="form-grade">${comuns.map(campoHtml).join("")}</div>`;
    if (avancados.length) h += `<details><summary>Filtros adicionais</summary><div class="form-grade" style="margin-top:12px">${avancados.map(campoHtml).join("")}</div></details>`;
    h += `<div style="margin-top:16px"><button class="btn" type="button" data-acao="rodarConsulta" ${q.carregando ? "disabled" : ""}>Executar consulta</button></div><div class="url-consulta" id="url-consulta">${esc(montarConsulta())}</div></div>`;
    h += `<div id="consulta-res"></div>`;
    $("#view").innerHTML = h;
    renderConsultaResultado();
  }

  function renderConsultaResultado() {
    const alvo = $("#consulta-res");
    if (!alvo) return;
    const q = state.consulta;
    const url = $("#url-consulta");
    if (url) url.textContent = montarConsulta();
    if (q.carregando) {
      const pesada = /(^|&)periodo=(Todos|DoisAnos)/.test(String(q.url).replace(/^[^?]*\?/, ""));
      alvo.innerHTML = `<div class="carregando">Consultando a API… <b id="consulta-seg">${Math.round((Date.now() - q.inicio) / 1000)} s</b>
        ${pesada ? "<br><small>Período longo: a API pode levar alguns minutos para responder.</small>" : ""}
        <div style="margin-top:10px"><button class="btn sec mini" type="button" data-acao="cancelarConsulta">Cancelar consulta</button></div></div>`;
      return;
    }
    if (q.erro) { alvo.innerHTML = `<div class="aviso erro"><b>A consulta não foi concluída.</b>${esc(q.erro)}</div>`; return; }
    if (!q.rodou) { alvo.innerHTML = ""; return; }
    if (!q.linhas.length) { alvo.innerHTML = `<div class="aviso"><b>A consulta não retornou registros.</b>Revise os filtros e tente novamente.</div>`; return; }
    alvo.innerHTML = `<div class="cartao"><h2>Resultado</h2><p class="legenda">${fmtN(q.linhas.length)} registros · ${(q.ms / 1000).toFixed(1).replace(".", ",")} s</p>
      <div class="barra-ferr"><input type="search" id="busca-consulta" placeholder="Buscar em todas as colunas" value="${esc(q.busca)}" data-input="buscaConsulta" style="min-width:280px"><span class="esp"></span><button class="btn sec mini" type="button" data-acao="exportarConsulta">Exportar CSV</button></div>
      <div id="consulta-tabela"></div></div>`;
    renderConsultaTabela();
  }

  function celulaTexto(v) {
    if (v == null) return "";
    if (typeof v === "object") return JSON.stringify(v);
    return String(v);
  }

  function consultaFiltrada() {
    const q = state.consulta;
    const b = norm(q.busca);
    let l = q.linhas;
    if (b) l = l.filter((r) => q.colunas.some((c) => norm(celulaTexto(r[c])).indexOf(b) >= 0));
    if (q.ordem.chave) {
      const k = q.ordem.chave, d = q.ordem.dir;
      l = l.slice().sort((x, y) => {
        const a = x[k], b2 = y[k];
        if (typeof a === "number" && typeof b2 === "number") return (a - b2) * d;
        return celulaTexto(a).localeCompare(celulaTexto(b2), "pt-BR", { numeric: true }) * d;
      });
    }
    return l;
  }

  function renderConsultaTabela() {
    const q = state.consulta;
    const alvo = $("#consulta-tabela");
    if (!alvo) return;
    const lista = consultaFiltrada();
    const tam = 50, paginas = Math.max(1, Math.ceil(lista.length / tam));
    if (q.pagina > paginas) q.pagina = paginas;
    const fatia = lista.slice((q.pagina - 1) * tam, q.pagina * tam);
    alvo.innerHTML = `<div class="rolagem"><table><thead><tr>${q.colunas.map((c) => `<th data-acao="ordenarConsulta" data-chave="${esc(c)}">${esc(c)}${q.ordem.chave === c ? `<span class="seta">${q.ordem.dir > 0 ? "▲" : "▼"}</span>` : ""}</th>`).join("")}</tr></thead>
      <tbody>${fatia.map((r) => `<tr>${q.colunas.map((c) => `<td>${esc(celulaTexto(r[c]))}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${q.colunas.length}">Nada encontrado para essa busca.</td></tr>`}</tbody></table></div>
      <div class="paginacao"><span>${fmtN(lista.length)} registros · página ${q.pagina} de ${paginas}</span><button class="btn sec mini" type="button" data-acao="pagina" data-d="-1" ${q.pagina <= 1 ? "disabled" : ""}>Anterior</button><button class="btn sec mini" type="button" data-acao="pagina" data-d="1" ${q.pagina >= paginas ? "disabled" : ""}>Próxima</button></div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Parâmetros                                                          */
  /* ------------------------------------------------------------------ */
  /* ---- Editor de unidades: regra de identificação + percentual de despesa na mesma linha ---- */
  function linhasEditorIniciais(regrasTxt) {
    const linhas = [];
    String(regrasTxt == null ? state.regrasTxt : regrasTxt).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l[0] !== "#").forEach((l) => {
      const i = l.indexOf(";");
      if (i < 1) return;
      linhas.push({ unidade: l.slice(0, i).trim(), termos: l.slice(i + 1).trim(), pct: "" });
    });
    state.despesas.forEach((d) => {
      const alvo = linhas.find((x) => norm(x.unidade) === norm(d.unidade));
      const valor = String(d.percentual).replace(".", ",");
      if (alvo) alvo.pct = valor; else linhas.push({ unidade: d.unidade, termos: "", pct: valor });
    });
    if (!linhas.some((x) => norm(x.unidade) === "outros")) linhas.push({ unidade: "Outros", termos: "", pct: "" });
    return linhas;
  }
  function lerEditorUnidades() {
    const linhas = $$("#ed-unidades tr[data-linha]").map((tr) => ({
      unidade: tr.querySelector(".u-nome").value.trim(),
      termos: tr.querySelector(".u-termos").value.trim(),
      pct: tr.querySelector(".u-pct").value.trim()
    }));
    if ($("#ed-unidades")) state.editor = linhas;
    return linhas;
  }
  function pctNum(s) { const n = parseFloat(String(s).replace("%", "").replace(",", ".")); return isNaN(n) ? null : n; }
  function totalPct(linhas) { return linhas.reduce((s, l) => s + (pctNum(l.pct) || 0), 0); }

  function secUnidades() {
    if (!state.editor) state.editor = linhasEditorIniciais();
    const L = state.editor, total = totalPct(L);
    const ro = !!state.conexao.remoto;
    const dis = ro ? "disabled" : "";
    const corpo = L.map((l, i) => `<tr data-linha="${i}">
        <td><input type="text" class="u-nome" value="${esc(l.unidade)}" placeholder="Nome da unidade" ${dis}></td>
        <td><input type="text" class="u-termos" value="${esc(l.termos)}" placeholder="ex.: ponta verde|1035*" ${dis}></td>
        <td><input type="text" class="u-pct" value="${esc(l.pct)}" inputmode="decimal" placeholder="0,0" data-input="pctTotal" style="text-align:right" ${dis}></td>
        <td class="u-ferr">${ro ? "" : `<button class="btn sec mini" type="button" data-acao="uSobe" data-i="${i}" title="Subir (maior prioridade)" ${i === 0 ? "disabled" : ""}>↑</button> <button class="btn sec mini" type="button" data-acao="uDesce" data-i="${i}" title="Descer" ${i === L.length - 1 ? "disabled" : ""}>↓</button> <button class="btn sec mini" type="button" data-acao="uRemove" data-i="${i}" title="Remover">✕</button>`}</td></tr>`).join("");
    return `<div class="cartao"><h2>Unidades e despesa operacional</h2>
      <p class="legenda">Cada linha é uma unidade. A coluna <b>Como identificar</b> diz quais termos do centro de custo ou do setor da OS pertencem a ela (separe por <code>|</code>; <code>1220*</code> casa por prefixo de código). A <b>primeira linha que casar vence</b>, então a ordem importa. A coluna <b>% da despesa</b> alimenta o índice de intensidade (% das OS ÷ % da despesa). O que não casar com nenhuma linha entra em "Outros".</p>
      <div class="rolagem"><table class="tab-editor"><thead><tr><th>Unidade</th><th>Como identificar</th><th style="width:110px">% da despesa</th><th style="width:150px"></th></tr></thead>
      <tbody id="ed-unidades">${corpo}</tbody>
      <tfoot><tr><td colspan="2" style="text-align:right"><b>Total informado</b></td><td style="text-align:right"><b id="u-total">${total.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%</b></td><td></td></tr></tfoot></table></div>
      ${ro ? `<p class="legenda" style="margin-top:12px">Somente leitura. Estas regras e percentuais valem para todos e só podem ser alterados no computador que hospeda o painel.</p>` : `<div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <button class="btn" type="button" data-acao="salvarUnidades">Salvar para todos</button>
        <button class="btn sec" type="button" data-acao="uAdd">Adicionar unidade</button>
        <label class="btn sec" style="display:inline-block">Importar % de um CSV<input type="file" id="p-arq-despesas" accept=".csv,.txt" hidden></label>
        <button class="btn sec" type="button" data-acao="restaurarRegras">Restaurar padrão</button>
        <span class="legenda" id="p-un-msg"></span></div>`}
      ${modoDemo() ? "<p class='legenda' style='margin-top:10px'>Na demonstração, as unidades e os percentuais são fictícios; este quadro vale para os dados reais.</p>" : ""}</div>`;
  }

  function renderParametros() {
    const c = state.conexao;
    const remoto = !!c.remoto;
    /* Quem acessa pela rede não vê nem altera a conexão com a API. */
    const sub = remoto && (state.subParam || "conexao") === "conexao" ? "unidades" : (state.subParam || "conexao");
    let h = `<div class="subabas">${[["conexao", "Conexão"], ["unidades", "Unidades e despesas"], ["colunas", "Colunas dos dados"]].filter((s) => !(remoto && s[0] === "conexao")).map((s) => `<button type="button" class="${sub === s[0] ? "ativa" : ""}" data-acao="subParam" data-sub="${s[0]}">${s[1]}</button>`).join("")}</div>`;
    if (sub === "unidades") { $("#view").innerHTML = h + secUnidades(); return; }
    if (sub === "colunas") {
      h += state.colunas.length
        ? `<div class="cartao"><h2>Mapeamento de colunas</h2><p class="legenda">O painel identifica automaticamente as colunas da API. Se alguma estiver errada, escolha a correta.</p>
        <div class="form-grade">${Object.keys(PAPEIS).map((p) => `<div class="campo"><label>${PAPEIS[p].rotulo}</label><select data-change="mapa" data-papel="${p}"><option value="">(não usar)</option>${state.colunas.map((k) => `<option value="${esc(k)}" ${state.campos[p] === k ? "selected" : ""}>${esc(k)}</option>`).join("")}</select></div>`).join("")}</div>
        <p class="legenda" style="margin-top:10px">Colunas recebidas: ${state.colunas.map((k) => "<code>" + esc(k) + "</code>").join(" ")}</p></div>`
        : `<div class="aviso"><b>Ainda não há dados carregados.</b>Abra a Visão executiva para o painel ler as colunas da API.</div>`;
      $("#view").innerHTML = h;
      return;
    }
    const toks = c.tokens || {};
    const gravados = TOKENS.filter((t) => toks[t[0]]).length;
    h += `<div class="cartao"><h2>Conexão com a API</h2><p class="legenda">Cada endpoint tem o seu próprio token (X-API-KEY). A URL e os tokens ficam gravados apenas no arquivo <code>.env</code> deste computador; o navegador nunca recebe os tokens.</p>
      <div class="form-grade">
        <div class="campo" style="grid-column: span 3"><label for="p-url">URL base do ambiente</label><input id="p-url" type="url" placeholder="https://servidor-do-cliente.exemplo.com.br" value="${esc(c.baseUrl)}"><small>Sem o trecho /api no final.</small></div>
      </div>
      <details ${gravados < TOKENS.length ? "open" : ""} style="margin-top:14px"><summary>Tokens por endpoint (${gravados} de ${TOKENS.length} gravados)</summary>
        <div class="form-grade" style="margin-top:12px">${TOKENS.map((t) => `<div class="campo"><label for="tk-${t[0]}">${t[1]} ${toks[t[0]] ? '<span class="pill">gravado</span>' : '<span class="pill neutro">pendente</span>'}</label><input id="tk-${t[0]}" type="password" autocomplete="off" data-token="${t[0]}" placeholder="${toks[t[0]] ? "Em branco para manter" : "Cole o token"}"><small><code>${t[0]}</code></small></div>`).join("")}</div></details>
      <div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap"><button class="btn" type="button" data-acao="salvarConexao">Salvar e testar conexão</button></div>
      <div id="p-resultado" style="margin-top:12px">${state.msgConexao || ""}</div></div>`;
    h += `<div class="cartao"><h2>Fonte dos dados</h2><p class="legenda">Use a demonstração para apresentar o painel com dados fictícios. A API real só é usada com a conexão configurada.</p>
      <div class="marcas"><label><input type="checkbox" data-change="demo" ${modoDemo() ? "checked" : ""} ${c.configurado ? "" : "disabled"}> Usar dados de demonstração</label></div>
      ${c.configurado ? "" : "<p class='legenda'>Sem conexão configurada, a demonstração fica ativa automaticamente.</p>"}</div>`;
    $("#view").innerHTML = h;
  }

  function parseDespesas(txt) {
    return txt.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l[0] !== "#" && !/^unidade\s*[;\t]/i.test(l)).map((l) => {
      const i = l.search(/[;\t]/);
      if (i < 1) return null;
      const pct = parseFloat(l.slice(i + 1).replace("%", "").replace(",", ".").trim());
      return isNaN(pct) ? null : { unidade: l.slice(0, i).trim(), percentual: pct };
    }).filter(Boolean);
  }

  /* ------------------------------------------------------------------ */
  /* Orquestração                                                        */
  /* ------------------------------------------------------------------ */
  function render() {
    selo();
    $$("#abas button").forEach((b) => b.classList.toggle("ativa", b.dataset.aba === state.aba));
    if (state.aba === "executiva") renderExecutiva();
    else if (state.aba === "consulta") renderConsulta();
    else renderParametros();
  }

  function atualizarTabelaUn() {
    const barra = $("#barra-un");
    if (barra) barra.innerHTML = htmlBarraUn();
    const el = $("#tabela-un");
    if (el) el.innerHTML = htmlTabelaUnidades();
  }

  const acoes = {
    aba(el) {
      state.aba = el.dataset.aba;
      if (state.aba !== "parametros") state.msgConexao = "";
      render();
      if (state.aba === "executiva" && !state.analise && !state.carregando && !state.erro) carregarExecutiva();
      window.scrollTo(0, 0);
    },
    imprimir() { window.print(); },
    async exportarRelatorio() {
      const a = state.analise;
      if (!a || !a.total) { toast("Carregue os dados da visão executiva antes de gerar o relatório."); return; }
      let css = "";
      try { css = await (await fetch("/styles.css")).text(); } catch (e) { /* sem estilo: o relatório sai sem formatação */ }
      const html = montarRelatorio(a, css);
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "relatorio-os-corretivas-" + new Date().toISOString().slice(0, 10) + ".html";
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast("Relatório gerado. Abra o arquivo baixado ou envie por e-mail.");
    },
    atualizar() { store.set("filtros", state.filtros); carregarExecutiva(); },
    ordenar(el) {
      const k = el.dataset.chave;
      if (state.ordem.chave === k) state.ordem.dir *= -1;
      else { state.ordem.chave = k; state.ordem.dir = (k === "nome" || k === "oficina" || k === "ocorrencia") ? 1 : -1; }
      atualizarTabelaUn();
    },
    limparFiltrosUn() { state.fUn = ""; state.fOf = ""; state.fOc = ""; atualizarTabelaUn(); },
    expandir(el) { const n = el.dataset.nome; state.expandidas[n] = !state.expandidas[n]; atualizarTabelaUn(); },
    exportarUnidades() {
      const a = state.analise;
      const cab = ["Unidade", "OS", "% das OS", "% da despesa", "Índice", "Oficina principal", "Ocorrência principal", "Abertas", "Pendentes", "Fechadas", "OS reincidentes"];
      baixarCsv("os-corretivas-por-unidade.csv", cab, linhasUnidades().map((u) => [u.nome, u.qtd, u.pOs.toFixed(1).replace(".", ","), u.pDesp == null ? "" : String(u.pDesp).replace(".", ","), u.indice == null ? "" : u.indice.toFixed(2).replace(".", ","), u.oficina, u.ocorrencia, u.abertas, u.pendentes, u.fechadas, u.reinc]));
      if (!a) return;
    },
    endpoint(el) {
      state.consulta = { endpoint: el.dataset.id, valores: valoresPadrao(el.dataset.id), linhas: [], colunas: [], carregando: false, erro: null, url: "", ms: 0, pagina: 1, busca: "", ordem: { chave: null, dir: 1 }, rodou: false };
      renderConsulta();
    },
    preset(el) {
      const e = ENDPOINTS[state.consulta.endpoint];
      state.consulta.valores = Object.assign(valoresPadrao(state.consulta.endpoint), e.presets[+el.dataset.i][1]);
      renderConsulta();
    },
    rodarConsulta() { executarConsulta(); },
    cancelarConsulta() { if (state.consulta.abort) state.consulta.abort.abort(); },
    ordenarConsulta(el) {
      const q = state.consulta, k = el.dataset.chave;
      if (q.ordem.chave === k) q.ordem.dir *= -1; else q.ordem = { chave: k, dir: 1 };
      renderConsultaTabela();
    },
    pagina(el) { state.consulta.pagina += +el.dataset.d; renderConsultaTabela(); },
    exportarConsulta() {
      const q = state.consulta;
      baixarCsv("consulta-" + q.endpoint + ".csv", q.colunas, consultaFiltrada().map((r) => q.colunas.map((c) => celulaTexto(r[c]))));
    },
    async salvarConexao() {
      const out = $("#p-resultado");
      out.innerHTML = `<div class="carregando" style="padding:12px">Salvando e testando…</div>`;
      try {
        const tokens = {};
        $$("[data-token]").forEach((i) => { if (i.value.trim()) tokens[i.dataset.token] = i.value.trim(); });
        const r = await fetch("/local/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ baseUrl: $("#p-url").value, tokens }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.erro || "Falha ao salvar.");
        await carregarConexao();
        const dados = await chamarApi("/api/pbi/v1/tipo_manutencao?" + qs([["apenasAtivos", "true"], ["tipo", "Todos"]]));
        const n = extrairLista(dados).length;
        state.usarDemo = false; store.set("usarDemo", false);
        state.analise = null; state.erro = null; state.linhas = [];
        state.msgConexao = `<div class="aviso ok"><b>Conexão estabelecida.</b>A API respondeu com ${fmtN(n)} tipos de manutenção. A visão executiva agora usa os dados reais.</div>`;
        render();
      } catch (e) {
        await carregarConexao().catch(() => { });
        state.msgConexao = `<div class="aviso erro"><b>Conexão não validada.</b>${esc(e.message)}</div>`;
        render();
      }
    },
    subParam(el) { state.subParam = el.dataset.sub; render(); window.scrollTo(0, 0); },
    uAdd() { lerEditorUnidades(); state.editor.splice(Math.max(0, state.editor.length - 1), 0, { unidade: "", termos: "", pct: "" }); render(); },
    uRemove(el) { lerEditorUnidades(); state.editor.splice(+el.dataset.i, 1); render(); },
    uSobe(el) { const i = +el.dataset.i; lerEditorUnidades(); if (i > 0) { const t = state.editor[i]; state.editor[i] = state.editor[i - 1]; state.editor[i - 1] = t; } render(); },
    uDesce(el) { const i = +el.dataset.i; lerEditorUnidades(); if (i < state.editor.length - 1) { const t = state.editor[i]; state.editor[i] = state.editor[i + 1]; state.editor[i + 1] = t; } render(); },
    async salvarUnidades() {
      if (state.conexao.remoto) return;
      const L = lerEditorUnidades().filter((l) => l.unidade);
      const invalida = L.find((l) => l.pct && pctNum(l.pct) == null);
      if (invalida) { $("#p-un-msg").textContent = "Percentual inválido em " + invalida.unidade + "."; return; }
      state.regrasTxt = ["# Unidade;termos (a primeira regra que casar vence)"].concat(L.filter((l) => l.termos).map((l) => l.unidade + ";" + l.termos)).join("\n");
      state.despesas = L.filter((l) => l.pct && pctNum(l.pct) != null).map((l) => ({ unidade: l.unidade, percentual: pctNum(l.pct) }));
      store.set("regrasUnidade", state.regrasTxt);
      store.set("despesas", state.despesas);
      state.editor = null;
      let compartilhado = true;
      try {
        const r = await fetch("/local/prefs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ regras: state.regrasTxt, despesas: state.despesas }) });
        compartilhado = r.ok;
      } catch (e) { compartilhado = false; }
      if (state.linhas.length) recalcular();
      render();
      toast(compartilhado ? "Unidades e despesas salvas para todos" : "Salvo só neste navegador (não foi possível gravar no servidor)");
    },
    restaurarRegras() {
      state.editor = linhasEditorIniciais(REGRAS_PADRAO);
      render();
      toast("Regras padrão carregadas. Clique em Salvar para aplicar.");
    }
  };

  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-acao]");
    if (el && acoes[el.dataset.acao]) acoes[el.dataset.acao](el, e);
  });

  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.input === "pctTotal") { const el = $("#u-total"); if (el) el.textContent = totalPct(lerEditorUnidades()).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%"; }
    if (t.dataset.input === "buscaConsulta") { state.consulta.busca = t.value; state.consulta.pagina = 1; renderConsultaTabela(); }
  });

  document.addEventListener("change", (e) => {
    const t = e.target, tipo = t.dataset.change;
    if (t.id === "p-arq-despesas" && t.files[0]) {
      const leitor = new FileReader();
      leitor.onload = () => {
        const lidas = parseDespesas(String(leitor.result).replace(/^\uFEFF/, ""));
        const L = lerEditorUnidades();
        lidas.forEach((d) => {
          const alvo = L.find((x) => norm(x.unidade) === norm(d.unidade));
          const v = String(d.percentual).replace(".", ",");
          if (alvo) alvo.pct = v; else L.splice(Math.max(0, L.length - 1), 0, { unidade: d.unidade, termos: "", pct: v });
        });
        state.editor = L; render();
        toast(lidas.length + " percentuais carregados. Clique em Salvar.");
      };
      leitor.readAsText(t.files[0], "utf-8");
      return;
    }
    if (!tipo) return;
    if (tipo === "periodo") state.filtros.periodo = t.value;
    else if (tipo === "empresa" || tipo === "oficina") {
      state.filtros[tipo] = t.value;
      /* Trocar a empresa pode deixar a oficina escolhida fora da lista. */
      if (tipo === "empresa" && state.filtros.oficina && !opcoesOficina().some((o) => chaveOf(o) === chaveOf(state.filtros.oficina))) state.filtros.oficina = "";
      store.set("filtros", state.filtros);
      if (state.linhas.length) { recalcular(); render(); }
    }
    else if (tipo === "fUn" || tipo === "fOf" || tipo === "fOc") { state[tipo] = t.value; atualizarTabelaUn(); }
    else if (tipo === "sit") { state.filtros.sit[t.dataset.sit] = t.checked; store.set("filtros", state.filtros); if (state.linhas.length) { recalcular(); renderExecutiva(); } }
    else if (tipo === "q") {
      state.consulta.valores[t.dataset.k] = t.value;
      const campos = ENDPOINTS[state.consulta.endpoint].campos;
      const camp = campos.find((x) => x.k === t.dataset.k);
      if (camp && camp.t === "empresa") {
        /* A lista de oficinas depende da empresa. */
        campos.filter((x) => x.t === "oficina").forEach((x) => { state.consulta.valores[x.k] = ""; });
        renderConsulta();
      } else { const u = $("#url-consulta"); if (u) u.textContent = montarConsulta(); }
    }
    else if (tipo === "qm") {
      const k = t.dataset.k, atual = state.consulta.valores[k] || [];
      state.consulta.valores[k] = t.checked ? atual.concat([t.value]) : atual.filter((x) => x !== t.value);
      const u = $("#url-consulta"); if (u) u.textContent = montarConsulta();
    } else if (tipo === "demo") {
      state.usarDemo = t.checked; store.set("usarDemo", t.checked);
      state.analise = null; state.erro = null; state.linhas = [];
      render();
    } else if (tipo === "mapa") {
      const salvo = store.get("mapeamento", {});
      salvo[t.dataset.papel] = t.value || null;
      store.set("mapeamento", salvo);
      state.campos[t.dataset.papel] = t.value || null;
      recalcular();
      toast("Mapeamento atualizado");
    }
  });

  async function carregarConexao() {
    try {
      const r = await fetch("/local/config");
      state.conexao = await r.json();
    } catch (e) {
      state.conexao = { configurado: false, baseUrl: "", temChave: false };
    }
  }

  /* Regras de unidade e % de despesa ficam no servidor, para todos verem os mesmos números. */
  async function carregarPrefs() {
    try {
      const r = await fetch("/local/prefs");
      if (!r.ok) return;
      const p = await r.json();
      if (typeof p.regras === "string" && p.regras.trim()) { state.regrasTxt = p.regras; store.set("regrasUnidade", p.regras); }
      if (Array.isArray(p.despesas) && p.despesas.length) {
        state.despesas = p.despesas.map((d) => ({ unidade: String(d.unidade), percentual: Number(d.percentual) })).filter((d) => d.unidade && !isNaN(d.percentual));
        store.set("despesas", state.despesas);
      }
    } catch (e) { /* segue com o que está salvo neste navegador */ }
  }

  const logo = $("#logo");
  logo.addEventListener("load", () => { logo.hidden = false; $("#wordmark").hidden = true; });

  (async function iniciar() {
    await carregarConexao();
    await carregarPrefs();
    if (state.conexao.configurado && state.usarDemo === null) state.usarDemo = false;
    render();
    carregarExecutiva();
  })();
})();
