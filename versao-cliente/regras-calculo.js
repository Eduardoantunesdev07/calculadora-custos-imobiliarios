/* =====================================================================
 * RTx · REGRAS DE CÁLCULO (motor compartilhado)
 * ---------------------------------------------------------------------
 * O BLOCO 1 abaixo é cópia LITERAL das regras do sistema interno
 * (script.js, linhas 1–262): ITBI_PADROES, calcularITBI,
 * REGISTRO_TABELAS, SELOS_RS, ISS_INFORMADO, CURITIBA_REGISTRO,
 * calcularRegistro. Ao atualizar uma tabela no sistema interno, copie
 * o mesmo bloco para cá (ou importe este arquivo nos dois sites).
 *
 * O BLOCO 2 traz as regras que no sistema interno ficavam na camada de
 * tela (taxa bancária e despachante) e a função calcularEstimativa(),
 * que junta tudo com os padrões da versão cliente/corretor.
 * ===================================================================== */

/* ===================== BLOCO 1 · cópia literal ===================== */
"use strict";

const integerMoneyFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

function parseMoneyInput(text) {
  const value = String(text).trim().replace(/^R\$\s*/i, "").replace(/\s/g, "");
  if (value === "") return null;
  let integer;
  let fraction;
  if (/^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)(?:,\d{0,2})?$/.test(value)) {
    [integer, fraction = ""] = value.split(",");
    integer = integer.replace(/\./g, "");
  } else if (/^\d+\.\d{1,2}$/.test(value)) {
    [integer, fraction] = value.split(".");
  } else {
    throw new Error("Informe um valor em reais válido, não negativo, com até duas casas decimais.");
  }
  const cents = BigInt(integer) * 100n + BigInt(fraction.padEnd(2, "0") || "0");
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("O valor excede o limite de cálculo.");
  return Number(cents);
}

function formatMoneyInput(cents) {
  if (cents === null) return "";
  const value = BigInt(cents);
  return `${integerMoneyFormat.format(value / 100n)},${String(value % 100n).padStart(2, "0")}`;
}

// Padrões RS fornecidos pela RTx em 13/10/2026; alíquotas em pontos-base.
const ITBI_PADROES = {
  "RS/Porto Alegre": { financiamento: 50, fgts: 50, proprios: 300, limite: 41079480 },
  "RS/Canoas": { financiamento: 50, fgts: 300, proprios: 300, limite: null },
  "RS/Novo Hamburgo": { financiamento: 100, fgts: 200, proprios: 200, limite: null },
  "RS/São Leopoldo": { financiamento: 50, fgts: 50, proprios: 200, limite: null },
  "RS/Alvorada": { financiamento: 100, fgts: 300, proprios: 300, limite: null },
  // Viamão: informado pela RTx em 23/12/2026 (financiamento sem limitador).
  "RS/Viamão": { financiamento: 50, fgts: 200, proprios: 200, limite: null }
};
// Isenção RTx (30/11/2026): Porto Alegre + Caixa + MCMV, valor de compra até R$ 332.260,50 → ITBI R$ 0,00.
const ITBI_ISENCAO_MCMV_POA = { chave: "RS/Porto Alegre", banco: "caixa", modalidade: "mcmv", limiteCompra: 33226050 };
const ITBI_CURITIBA_FONTE = "https://legisladocexterno.curitiba.pr.gov.br/VisualizarHTML.aspx?id=454104";

function impostoEmCentavos(base, aliquotaBP) {
  return Number((BigInt(base) * BigInt(aliquotaBP) + 5000n) / 10000n);
}

function calcularITBI({ uf, municipio, compra, financiado, fgts, subsidio, valorVenal = null, banco = null, modalidade = null }) {
  const key = `${uf}/${municipio}`;
  const profile = ITBI_PADROES[key];
  if (!profile && key !== "PR/Curitiba") throw new Error("Não há padrão de ITBI para este município.");
  if ([compra, financiado, fgts, subsidio].some((value) => value === null)) {
    return { total: null, linhas: [], motivo: "Preencha os valores da operação para estimar o ITBI.", profile };
  }
  if (![compra, financiado, fgts, subsidio].every((value) => Number.isSafeInteger(value) && value >= 0) || compra === 0) {
    throw new Error("Informe valores válidos da operação e um valor de compra maior que zero.");
  }
  const recursos = BigInt(compra) - BigInt(financiado) - BigInt(fgts) - BigInt(subsidio);
  if (recursos < 0n) throw new Error("A soma do financiamento, FGTS e subsídio não pode superar o valor de compra.");
  const proprios = Number(recursos);
  const isencao = ITBI_ISENCAO_MCMV_POA;
  if (key === isencao.chave && banco === isencao.banco && modalidade === isencao.modalidade && compra <= isencao.limiteCompra) {
    return { total: 0, isento: true, proprios, subsidio, excedente: 0, profile,
      linhas: [{ descricao: "Isenção MCMV (Caixa), imóvel até R$ 332.260,50", base: compra, aliquotaBP: 0, imposto: 0 }],
      motivo: "Isenção de ITBI: Porto Alegre, Caixa MCMV, valor de compra até R$ 332.260,50 (padrão RTx)." };
  }
  const linhas = [];
  const add = (descricao, base, aliquotaBP) => linhas.push({ descricao, base, aliquotaBP, imposto: impostoEmCentavos(base, aliquotaBP) });
  let excedente = 0;
  if (profile) {
    let baseFinanciada = financiado;
    let baseFGTS = fgts;
    if (profile.limite !== null) {
      baseFinanciada = Math.min(financiado, profile.limite);
      baseFGTS = Math.min(fgts, Math.max(0, profile.limite - baseFinanciada));
      excedente = financiado - baseFinanciada + fgts - baseFGTS;
    }
    add("Financiamento bancário", baseFinanciada, profile.financiamento);
    add("FGTS utilizado", baseFGTS, profile.fgts);
    if (profile.limite !== null) add("Excedente do limite de financiamento + FGTS", excedente, profile.proprios);
    add("Recursos próprios", proprios, profile.proprios);
  } else {
    if (valorVenal !== null && (!Number.isSafeInteger(valorVenal) || valorVenal <= 0)) throw new Error("O valor venal deve ser maior que zero.");
    const base = valorVenal ?? compra;
    let aliquota = 270;
    if (base <= 17600000) aliquota = 0;
    else if (base <= 20500000) aliquota = 50;
    else if (base <= 22000000) aliquota = 160;
    add("Valor venal / base de referência", base, aliquota);
  }
  const total = linhas.reduce((sum, line) => sum + line.imposto, 0);
  if (!Number.isSafeInteger(total)) throw new Error("O ITBI excede o limite de cálculo.");
  return { total, linhas, proprios, subsidio, excedente, profile,
    motivo: profile ? "Padrão de estimativa informado pela RTx. Subsídio excluído da base de recursos próprios."
      : `Padrão RTx de Curitiba: faixas aplicadas automaticamente, sem confirmação de enquadramento. Base: ${valorVenal === null ? "valor de compra como referência" : "valor venal informado"}. Estimativa, não guia municipal.` };
}

// Valores em reais transcritos das tabelas oficiais. Atualização: veja REGISTRO.md.
const REGISTRO_TABELAS = {
  RS: {
    versao: "TJRS 2026, item 1 de Registro de Imóveis",
    fonte: "https://www.tjrs.jus.br/static/2025/12/Tabela_de_Emolumentos_2026.pdf",
    revisadoEm: "2026-10-13", revisarAte: "2026-12-31", fatorGarantia: 1,
    teto: 5482.90,
    faixas: [
      [2481.80, 226.10], [4963.40, 230.80], [7445.20, 241.00],
      [9927.00, 251.10], [12408.70, 260.90], [14890.10, 271.00],
      [17371.50, 281.30], [19853.70, 291.30], [22335.10, 300.70],
      [24816.80, 310.40], [37225.20, 340.90], [49633.80, 390.80],
      [74451.00, 465.90], [99267.80, 565.50], [124085.00, 664.90],
      [148901.60, 764.70], [173718.60, 864.60], [198535.70, 964.20],
      [223352.70, 1064.20], [248169.50, 1163.90], [297803.60, 1313.30],
      [347437.30, 1512.30], [397071.00, 1712.00], [446705.00, 1911.30],
      [496338.90, 2111.70], [620424.00, 2460.80], [744508.50, 2958.90],
      [868593.30, 3458.00], [992677.90, 3956.20], [1116762.80, 4454.90],
      [1240847.60, 4953.60]
    ]
  },
  PR: {
    versao: "TJPR, Lei 21.869/2023, Tabela XIII",
    fonte: "https://extrajudicial.tjpr.jus.br/documents/d/foro-extrajudicial/lei-e-tabela-atualizada-2024-publicada-10-pdf",
    revisadoEm: "2026-10-13", revisarAte: "2026-12-31", fatorGarantia: 0.5,
    // Usar a coluna R$, não a coluna VRCext. CPC já incluída; sem somá-la novamente.
    teto: 1194.42,
    faixas: [
      [15512.00, 349.02], [18282.00, 411.34], [21052.00, 473.67],
      [23822.00, 535.99], [26592.00, 598.32], [29362.00, 660.64],
      [32132.00, 722.97], [34902.00, 785.29], [37672.00, 847.62],
      [40442.00, 909.94], [43212.00, 972.27], [45982.00, 1011.60],
      [48752.00, 1072.54], [51522.00, 1133.48], [54292.00, 1194.42]
    ]
  }
};

// Referencia observada no formulario publico RIB em 13/10/2026; nao substitui a Tabela XIII.
const REGISTRO_REFERENCIA_RIB = {
  ...REGISTRO_TABELAS.PR,
  versao: "Referência calculadora RIB, PR, conferida em 13/10/2026",
  fonte: "https://www.registrodeimoveis.org.br/calculadora",
  teto: 1377.24,
  faixas: [...REGISTRO_TABELAS.PR.faixas, [57062.00, 1255.36], [59832.00, 1316.30], [62602.00, 1377.24]]
};

function emolumentoPorFaixa(uf, baseCentavos) {
  const table = REGISTRO_TABELAS[uf];
  if (!table || !Number.isSafeInteger(baseCentavos) || baseCentavos <= 0) {
    throw new Error("Estado ou base de cálculo inválidos.");
  }
  const bracket = table.faixas.find(([limit]) => baseCentavos <= Math.round(limit * 100));
  return Math.round((bracket ? bracket[1] : table.teto) * 100);
}

const SELOS_RS = {
  pequenos: [[8.80, 2.20], [12.10, 3.10], [33.70, 4.40], [70.00, 5.50]],
  atos: [[1000.00, 19.90], [50000.00, 39.00], [150000.00, 59.80], [300000.00, 80.80]],
  teto: 100.20
};
// ISS repassado pelo cartório sobre os emolumentos (%), informado pela RTx em 30/11/2026.
// Curitiba/PR usa CURITIBA_REGISTRO.iss (5%).
const ISS_INFORMADO = {
  "RS/Porto Alegre": 5.26,
  "RS/Canoas": 3,
  "RS/São Leopoldo": 3,
  "RS/Novo Hamburgo": 3,
  "RS/Alvorada": 0.5,
  "RS/Viamão": 5 // conferido com a Calculadora do RI Digital em 23/12/2026
};
const CURITIBA_REGISTRO = {
  iss: 5, fundepBP: 500, funrejusBP: 20,
  seloRegistro: 800, seloPequeno: 100, seloPrenotacao: 25,
  // UPF/PR em centavos, por mês. Sem UPF do mês corrente, usa a última cadastrada (ver calcularRegistro).
  upfPorMes: { "2026-10": 15225, "2026-11": 15350 }, multiplicadorTeto: 53
};

function seloRS(baseCentavos, emolumentoOriginal) {
  const faixas = emolumentoOriginal <= 7000 ? SELOS_RS.pequenos : SELOS_RS.atos;
  const referencia = emolumentoOriginal <= 7000 ? emolumentoOriginal : baseCentavos;
  const faixa = faixas.find(([limite]) => referencia <= Math.round(limite * 100));
  return Math.round((faixa ? faixa[1] : SELOS_RS.teto) * 100);
}

function calcularRegistro({ uf, municipio = null, base, divida, sfh = false, issPercentual = null, referenciaPR = "rib",
  seloCompra = null, seloGarantia = null, selosPR = null, fundosPR = null, funrejusPR = null,
  emolCompraPR = null, emolGarantiaPR = null, contrato = "urbano", data = new Date() }) {
  const padraoCuritiba = uf === "PR" && municipio === "Curitiba";
  if (padraoCuritiba && !["rib", "tjpr"].includes(referenciaPR)) throw new Error("Selecione uma referência válida para os emolumentos.");
  const referenciaRIB = padraoCuritiba && referenciaPR === "rib";
  const table = referenciaRIB ? REGISTRO_REFERENCIA_RIB : REGISTRO_TABELAS[uf];
  if (!table) throw new Error("Não há tabela cadastrada para este estado.");
  const pending = (reason) => ({ total: null, completo: false, motivo: reason, pendencias: ["Registro"], tabela: table, linhas: [] });
  const today = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, "0")}-${String(data.getDate()).padStart(2, "0")}`;
  if (today > table.revisarAte) return pending("Tabela pendente de revisão. Atualize a tabela ou informe o valor do cartório.");
  if (contrato !== "urbano") return pending("Cálculo local disponível para a compra de um imóvel urbano, à vista ou com alienação fiduciária. Informe o valor do cartório para outros atos.");
  if (base === null || divida === null) return pending("Base de cálculo ou dívida pendente. Informe 0 na dívida quando a compra for à vista.");
  if (!Number.isSafeInteger(base) || base <= 0 || !Number.isSafeInteger(divida) || divida < 0 || divida > base) throw new Error("A base deve ser positiva e a dívida deve estar entre zero e a base de cálculo.");
  if (sfh && divida === 0) throw new Error("1ª aquisição SFH exige financiamento. Confira o enquadramento da operação.");
  if (issPercentual !== null && (!Number.isFinite(issPercentual) || issPercentual < 0 || issPercentual > 100)) throw new Error("O percentual de ISS deve estar entre 0 e 100.");
  for (const valor of [seloCompra, seloGarantia, selosPR, fundosPR, funrejusPR, emolCompraPR, emolGarantiaPR]) {
    if (valor !== null && (!Number.isSafeInteger(valor) || valor < 0)) throw new Error("Informe taxas válidas em reais, com até duas casas decimais.");
  }
  const desconto = sfh ? 50 : 0;
  const factor = (100 - desconto) / 100;
  const faixaRIB = table.faixas.find(([limit]) => base <= Math.round(limit * 100));
  const compraIntegral = padraoCuritiba && emolCompraPR !== null ? emolCompraPR : referenciaRIB
    ? Math.round((faixaRIB ? faixaRIB[1] : table.teto) * 100) : emolumentoPorFaixa(uf, base);
  const compra = Math.round(compraIntegral * factor);
  const garantia = divida === 0 ? 0 : Math.round((padraoCuritiba && emolGarantiaPR !== null ? emolGarantiaPR
    : referenciaRIB ? compraIntegral * 0.5 : emolumentoPorFaixa(uf, divida) * table.fatorGarantia) * factor);
  const quantidade = divida === 0 ? 1 : 2;
  const processamento = uf === "RS" ? quantidade * Math.round(730 * factor) : 0;
  const prenotacao = uf === "PR" ? Math.round(277 * factor) : 0;
  const arquivamento = padraoCuritiba ? Math.round(194 * factor) : 0;
  const emolumentos = compra + garantia + processamento + prenotacao + arquivamento;
  const selosAjustados = selosPR !== null;
  const fundosAjustados = fundosPR !== null;
  const funrejusAjustado = funrejusPR !== null;
  let tetoFunrejus = null;
  let mesUPF = null;
  if (padraoCuritiba) {
    // Usa a UPF do mês; se ainda não cadastrada, a mais recente anterior (o detalhamento informa o mês usado).
    mesUPF = Object.keys(CURITIBA_REGISTRO.upfPorMes).filter((mes) => mes <= today.slice(0, 7)).sort().pop() ?? null;
    const upf = mesUPF === null ? undefined : CURITIBA_REGISTRO.upfPorMes[mesUPF];
    tetoFunrejus = upf === undefined ? null : upf * CURITIBA_REGISTRO.multiplicadorTeto;
    const selo = (valor) => valor > 3200 ? CURITIBA_REGISTRO.seloRegistro : CURITIBA_REGISTRO.seloPequeno;
    selosPR ??= selo(compra) + (divida > 0 ? selo(garantia) : 0) + 2 * CURITIBA_REGISTRO.seloPrenotacao;
    fundosPR ??= [compra, garantia, prenotacao, arquivamento].reduce((sum, valor) => sum + impostoEmCentavos(valor, CURITIBA_REGISTRO.fundepBP), 0);
    if (funrejusPR === null && tetoFunrejus !== null) funrejusPR = Math.min(impostoEmCentavos(base, CURITIBA_REGISTRO.funrejusBP), tetoFunrejus);
    issPercentual ??= CURITIBA_REGISTRO.iss;
  }
  const pendencias = [];
  const linhas = [];
  function add(descricao, emolumento, selo, subtotal, agrupado = false) {
    linhas.push({ descricao, emolumento, selo, subtotal, agrupado });
  }
  let selos;
  let fundos = 0;
  let taxaJudiciaria = 0;
  if (uf === "RS") {
    const seloDaCompra = seloCompra ?? seloRS(base, emolumentoPorFaixa(uf, base));
    const seloDaGarantia = divida === 0 ? 0 : (seloGarantia ?? seloRS(divida, emolumentoPorFaixa(uf, divida)));
    add("Registro da compra e venda" + (seloCompra === null ? "" : " (selo ajustado)"), compra, seloDaCompra, compra + seloDaCompra);
    if (divida > 0) add("Registro da garantia" + (seloGarantia === null ? "" : " (selo ajustado)"), garantia, seloDaGarantia, garantia + seloDaGarantia);
    add(`Processamento eletrônico de dados (${quantidade}×)`, processamento, quantidade * 220, processamento + quantidade * 220);
    selos = seloDaCompra + seloDaGarantia + quantidade * 220;
  } else if (padraoCuritiba) {
    const selo = (valor) => valor > 3200 ? CURITIBA_REGISTRO.seloRegistro : CURITIBA_REGISTRO.seloPequeno;
    const ato = (descricao, emolumento, seloValor, taxaBP = 0) => {
      const fundep = fundosAjustados ? 0 : impostoEmCentavos(emolumento, CURITIBA_REGISTRO.fundepBP);
      const seloAto = selosAjustados ? 0 : seloValor;
      const taxa = impostoEmCentavos(emolumento, taxaBP);
      taxaJudiciaria += taxa;
      linhas.push({ descricao, emolumento, fundep, selo: seloAto, taxa, subtotal: emolumento + fundep + seloAto + taxa });
    };
    ato("Registro da compra e venda" + (emolCompraPR === null ? "" : " (emolumento ajustado)"), compra, selo(compra));
    if (divida > 0) ato("Registro da garantia" + (emolGarantiaPR === null ? "" : " (emolumento ajustado)"), garantia, selo(garantia));
    ato("Prenotação", prenotacao, 25, 2500);
    ato("Arquivamento", arquivamento, 25, 2500);
    if (selosAjustados) linhas.push({ descricao: "Selos FUNARPEN (total ajustado)", emolumento: 0, fundep: 0, selo: selosPR, taxa: 0, subtotal: selosPR });
    if (fundosAjustados) linhas.push({ descricao: "FUNDEP (total ajustado)", emolumento: 0, fundep: fundosPR, selo: 0, taxa: 0, subtotal: fundosPR });
    selos = selosPR;
    fundos = fundosPR;
    if (funrejusPR === null) pendencias.push("FUNREJUS: cadastrar UPF/PR ou informar a guia");
  } else {
    add("Registro da compra e venda", compra, null, compra, true);
    if (divida > 0) add("Registro da garantia", garantia, null, garantia, true);
    add("Prenotação do título", prenotacao, null, prenotacao, true);
    add(padraoCuritiba ? selosAjustados ? "Selos FUNARPEN (total ajustado)" : `Selos FUNARPEN (${quantidade} registro(s) + 1 prenotação)` : "Selos de fiscalização (total informado)", 0, selosPR, selosPR);
    add(padraoCuritiba && !funrejusAjustado ? "FUNREJUS (0,2% sobre a compra, com teto)" : "FUNREJUS (valor informado)", 0, 0, funrejusPR);
    add(padraoCuritiba ? fundosAjustados ? "FUNDEP (valor ajustado)" : "FUNDEP (5% sobre emolumentos)" : "Outros fundos e taxas do cartório (sem FUNREJUS)", 0, 0, fundosPR);
    selos = selosPR;
    fundos = fundosPR;
    if (selos === null) pendencias.push("Selos de fiscalização");
    if (fundos === null) pendencias.push("Fundos e taxas do cartório");
    if (funrejusPR === null) pendencias.push(padraoCuritiba ? "FUNREJUS: atualizar UPF/PR do mês ou informar a guia" : "FUNREJUS");
  }
  const funrejus = uf === "PR" ? funrejusPR : 0;
  const subtotal = emolumentos + (selos ?? 0) + (fundos ?? 0) + taxaJudiciaria + (padraoCuritiba ? 0 : funrejus ?? 0);
  const iss = issPercentual === null ? null : Math.round(emolumentos * issPercentual / 100);
  if (iss === null) pendencias.push("ISS do registro");
  const total = subtotal + (iss ?? 0) + (padraoCuritiba ? funrejus ?? 0 : 0);
  if (!Number.isSafeInteger(total)) throw new Error("O total do registro excede o limite de cálculo.");
  return { total, compra, garantia, base, divida, desconto, processamento, prenotacao, emolumentos, selos,
    subtotal, iss, issPercentual, funrejus, fundos, arquivamento, taxaJudiciaria, padraoCuritiba, referenciaRIB, tetoFunrejus, mesUPF, linhas, pendencias, completo: pendencias.length === 0,
    motivo: pendencias.length ? `Registro parcial. Pendente: ${pendencias.join(", ")}.` : "Registro estimado com despesas calculadas.", tabela: table };
}


/* ===================== BLOCO 2 · versão cliente ===================== */

// Taxa bancária: mesma regra de suggestedFee() do sistema interno.
const TAXAS_BANCARIAS = {
  caixa: { mcmv: { percentualBP: 150 }, sbpe: { fixo: 95500 } },
  itau: { imobiliario: { fixo: 195000 } },
  santander: { imobiliario: { fixo: 185000 } },
  bradesco: { imobiliario: { fixo: 211400, teto: true } }
};
const MODALIDADES = {
  caixa: [["mcmv", "MCMV"], ["sbpe", "SBPE"]],
  itau: [["imobiliario", "Financiamento imobiliário"]],
  santander: [["imobiliario", "Financiamento imobiliário"]],
  bradesco: [["imobiliario", "Financiamento imobiliário"]]
};
const MUNICIPIOS = {
  RS: ["Porto Alegre", "Canoas", "São Leopoldo", "Novo Hamburgo", "Alvorada", "Viamão"],
  PR: ["Curitiba"]
};
// Despachante: valor de referência do sistema interno (R$ 1.200,00).
const DESPACHANTE_PADRAO = 120000;

function taxaBancaria(banco, modalidade, financiado) {
  const regra = TAXAS_BANCARIAS[banco]?.[modalidade];
  if (!regra) return null;
  // Caixa MCMV: 1,5% somente do valor financiado (sem FGTS ou subsídio).
  if (regra.percentualBP) return financiado === null ? null : Math.round(financiado * regra.percentualBP / 10000);
  return regra.fixo;
}

function descricaoTaxa(banco, modalidade) {
  if (banco === "caixa") return modalidade === "mcmv" ? "1,5% do valor financiado (Caixa MCMV)" : "Tarifa Caixa SBPE";
  if (banco === "bradesco") return "Teto estimado Bradesco";
  return "Tarifa de avaliação e contrato";
}

/**
 * Calcula a estimativa completa da versão cliente/corretor.
 * Valores monetários em CENTAVOS inteiros.
 * @param {object} d { uf, municipio, compra, financiado, fgts, subsidio, banco, modalidade,
 *                     primeiraAquisicao (boolean), data? }
 */
function calcularEstimativa(d) {
  const erro = (id, message) => { throw { id, message }; };
  if (!MUNICIPIOS[d.uf]?.includes(d.municipio)) erro("municipio", "Selecione um município válido para o estado.");
  for (const id of ["compra", "financiado", "fgts", "subsidio"]) {
    if (d[id] === null) erro(id, "Preencha os valores da operação. Informe 0 quando não houver financiamento, FGTS ou subsídio.");
  }
  if (d.compra <= 0) erro("compra", "O valor de compra deve ser maior que zero.");
  if (d.financiado + d.fgts + d.subsidio > d.compra) erro("financiado", "A soma do financiamento, FGTS e subsídio não pode superar o valor de compra.");
  if (!TAXAS_BANCARIAS[d.banco]) erro("banco", "Selecione o banco.");
  if (!TAXAS_BANCARIAS[d.banco][d.modalidade]) erro("modalidade", "Selecione uma modalidade válida para o banco.");

  // >>> FLAG 1ª AQUISIÇÃO: vira o parâmetro `sfh` de calcularRegistro (−50% nos emolumentos).
  if (d.primeiraAquisicao && d.financiado === 0) erro("primeira-sim", "A redução de 1ª aquisição exige financiamento. Marque “Não” ou informe o valor financiado.");

  let itbi, registro;
  try { itbi = calcularITBI({ uf: d.uf, municipio: d.municipio, compra: d.compra, financiado: d.financiado, fgts: d.fgts, subsidio: d.subsidio,
      banco: d.banco, modalidade: d.modalidade }); }
  catch (e) { erro("compra", e.message); }
  try {
    registro = calcularRegistro({
      uf: d.uf, municipio: d.municipio,
      base: d.compra, divida: d.financiado,       // mesmas bases do sistema interno
      sfh: Boolean(d.primeiraAquisicao),          // <<< regra de 1ª aquisição
      issPercentual: ISS_INFORMADO[`${d.uf}/${d.municipio}`] ?? null, // Curitiba: padrão interno de 5%
      referenciaPR: "rib", contrato: "urbano",
      data: d.data || new Date()
    });
  } catch (e) { erro("primeira-sim", e.message); }

  const taxa = taxaBancaria(d.banco, d.modalidade, d.financiado);
  const despachante = DESPACHANTE_PADRAO;
  const itens = [
    { id: "itbi", nome: "ITBI", valor: itbi.total, nota: itbi.isento ? "Isento: Caixa MCMV em Porto Alegre, imóvel até R$ 332.260,50" : d.uf === "PR" ? "Faixas do município sobre o valor de compra" : "Alíquotas do município por origem do recurso" },
    { id: "registro", nome: "Registro do imóvel", valor: registro.total, parcial: !registro.completo,
      nota: registro.total === null ? "A confirmar com o cartório" : (registro.desconto ? "Com redução de 50% nos emolumentos (1ª aquisição)" : d.uf === "PR" ? "Emolumentos, selos, FUNDEP, FUNREJUS e ISS" : "Emolumentos, selos e ISS do cartório") },
    { id: "taxa", nome: "Taxa bancária", valor: taxa, nota: descricaoTaxa(d.banco, d.modalidade) },
    { id: "despachante", nome: "Despachante", valor: despachante, nota: "Valor de referência" }
  ];
  const conhecidos = itens.filter((i) => i.valor !== null);
  const total = conhecidos.reduce((s, i) => s + i.valor, 0);
  const pendencias = [];
  if (registro.total === null) pendencias.push("valor do registro");
  else if (!registro.completo) pendencias.push(...registro.pendencias.map((p) => p.replace(/:.*/, "")));
  return {
    itens, total,
    completo: pendencias.length === 0 && conhecidos.length === itens.length,
    pendencias,
    recursosProprios: d.compra - d.financiado - d.fgts - d.subsidio,
    primeiraAquisicao: Boolean(d.primeiraAquisicao),
    detalhes: { itbi, registro }
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { REGISTRO_TABELAS, SELOS_RS, ITBI_PADROES, emolumentoPorFaixa, seloRS, calcularRegistro, calcularITBI,
    parseMoneyInput, formatMoneyInput, taxaBancaria, calcularEstimativa, DESPACHANTE_PADRAO, MUNICIPIOS, MODALIDADES };
}
