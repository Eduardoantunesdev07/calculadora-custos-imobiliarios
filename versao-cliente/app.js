"use strict";
/* =====================================================================
 * RTx · Interface da versão cliente/corretor
 * Só cuida de tela: lê o formulário, chama calcularEstimativa()
 * (regras-calculo.js) e mostra o resultado. Nenhuma regra fica aqui.
 * ===================================================================== */
(() => {
  const get = (id) => document.getElementById(id);
  const form = get("estimador");
  const erro = get("erro");
  const moneyIds = ["compra", "financiado", "fgts", "subsidio"];
  const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const fmt = (cents) => (cents === null ? "A confirmar" : currency.format(cents / 100));
  let ultimoResultado = false;

  /* ---------- Tema (mesmo comportamento do sistema interno) ---------- */
  const THEME_KEY = "rtx-theme";
  function applyTheme(theme, persist = true) {
    const next = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    const light = next === "light";
    get("theme-toggle").setAttribute("aria-pressed", String(light));
    get("theme-toggle-label").textContent = light ? "Tema escuro" : "Tema claro";
    if (persist) { try { localStorage.setItem(THEME_KEY, next); } catch { /* opcional */ } }
  }
  get("theme-toggle").addEventListener("click", () => applyTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light"));
  applyTheme(document.documentElement.dataset.theme, false);

  /* ---------- Máscara de moeda (mesma lógica do sistema interno) ---------- */
  function formatMoneyField(field) {
    const raw = field.value;
    const start = field.selectionStart ?? raw.length;
    const comma = raw.indexOf(",");
    let candidate = comma >= 0 ? raw.replace(/\./g, "") : raw;
    if (/^,0{0,2}$/.test(candidate)) candidate = "";
    else if (/^,\d{1,2}$/.test(candidate)) candidate = "0" + candidate;
    let cents;
    try { cents = parseMoneyInput(candidate); } catch { return; }
    const formatted = formatMoneyInput(cents);
    if (raw === formatted) return;
    const separator = comma >= 0 ? comma : /^\d+\.\d{1,2}$/.test(raw) ? raw.indexOf(".") : -1;
    let cursor = 0;
    if (separator >= 0 && start > separator) {
      const decimals = raw.slice(separator + 1, start).replace(/\D/g, "").length;
      cursor = formatted.indexOf(",") + 1 + Math.min(decimals, 2);
    } else {
      const digits = raw.slice(0, start).replace(/\D/g, "").length;
      let seen = 0;
      while (cursor < formatted.indexOf(",") && seen < digits) { if (/\d/.test(formatted[cursor])) seen++; cursor++; }
    }
    field.value = formatted;
    if (document.activeElement === field) field.setSelectionRange(cursor, cursor);
  }
  form.addEventListener("beforeinput", (event) => {
    const field = event.target;
    if (!moneyIds.includes(field.id)) return;
    const start = field.selectionStart, end = field.selectionEnd, comma = field.value.indexOf(",");
    if (event.inputType === "insertText" && [",", "."].includes(event.data)) {
      event.preventDefault();
      if (field.value === "") field.value = "0,00";
      const decimalStart = field.value.indexOf(",") + 1;
      if (decimalStart > 0) field.setSelectionRange(decimalStart, field.value.length);
      return;
    }
    if (comma < 0 || start !== end) return;
    if (event.inputType === "insertText" && /^\d$/.test(event.data) && start > comma) {
      if (start >= field.value.length) event.preventDefault(); else field.setSelectionRange(start, start + 1);
    }
    if (event.inputType === "deleteContentBackward" && start === comma + 1) { event.preventDefault(); field.setSelectionRange(comma, comma); }
    if (event.inputType === "deleteContentForward" && start === comma) { event.preventDefault(); field.setSelectionRange(comma + 1, comma + 1); }
  });

  function readCents(id) {
    const value = get(id).value;
    try { return parseMoneyInput(value); } catch (e) { throw { id, message: e.message }; }
  }

  /* ---------- Selects dinâmicos ---------- */
  const fill = (id, options) => get(id).replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  function atualizarMunicipios() { fill("municipio", MUNICIPIOS[get("uf").value].map((c) => [c, c])); }
  function atualizarModalidades() {
    const banco = get("banco").value;
    fill("modalidade", banco ? MODALIDADES[banco] : [["", "Selecione o banco"]]);
    get("modalidade").disabled = !banco;
  }

  /* ---------- Leitura do formulário ---------- */
  function lerDados() {
    const dados = Object.fromEntries(moneyIds.map((id) => [id, readCents(id)]));
    return {
      ...dados,
      uf: get("uf").value,
      municipio: get("municipio").value,
      banco: get("banco").value,
      modalidade: get("modalidade").value,
      // >>> FLAG 1ª AQUISIÇÃO (Sim/Não) → calcularEstimativa → calcularRegistro({ sfh })
      primeiraAquisicao: get("primeira-sim").checked
    };
  }

  /* ---------- Resultado ---------- */
  function linha(dt, nota, dd, pendente = false) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = dt;
    if (nota) { const s = document.createElement("span"); s.className = "item-note"; s.textContent = nota; term.append(s); }
    const detail = document.createElement("dd");
    detail.textContent = dd;
    if (pendente) detail.className = "pending";
    row.append(term, detail);
    return row;
  }

  function limpar() {
    erro.hidden = true;
    form.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
    get("resultado").hidden = true;
    get("vazio").hidden = false;
    get("imprimir").disabled = true;
    ultimoResultado = false;
  }

  function calcular() {
    limpar();
    try {
      const d = lerDados();
      const r = calcularEstimativa(d);
      const banco = get("banco").selectedOptions[0].textContent;
      const modalidade = get("modalidade").selectedOptions[0].textContent;

      get("local-resumo").textContent = `${d.municipio} / ${d.uf}`;
      get("operacao-linha").textContent = `${banco} · ${modalidade} · imóvel de ${fmt(d.compra)}`;
      get("selo-primeira").hidden = !r.primeiraAquisicao;
      get("custos").replaceChildren(...r.itens.map((i) =>
        linha(i.nome, i.nota, fmt(i.valor) + (i.parcial && i.valor !== null ? "*" : ""), i.valor === null || i.parcial)));

      get("total-label").textContent = r.completo ? "Total estimado dos custos" : "Total aproximado dos custos";
      get("total").textContent = fmt(r.total);
      get("pendencias").hidden = r.completo;
      get("pendencias").textContent = r.completo ? "" : `* Ainda a confirmar com o cartório: ${r.pendencias.join(", ")}. O total pode variar.`;

      get("entrada").textContent = fmt(r.recursosProprios);
      get("desembolso").textContent = fmt(r.recursosProprios + r.total);
      get("data-impressao").textContent = `Simulação gerada em ${new Date().toLocaleString("pt-BR")}.`;

      get("vazio").hidden = true;
      get("resultado").hidden = false;
      get("imprimir").disabled = false;
      ultimoResultado = true;
      if (window.matchMedia("(max-width: 780px)").matches) get("resultado-titulo").scrollIntoView({ behavior: "smooth", block: "start" });
      return true;
    } catch (issue) {
      erro.textContent = issue.message || "Não foi possível calcular. Confira os dados.";
      erro.hidden = false;
      const campo = issue.id && get(issue.id);
      if (campo) { campo.setAttribute("aria-invalid", "true"); campo.focus(); }
      return false;
    }
  }

  /* ---------- Eventos ---------- */
  form.addEventListener("input", (event) => { if (moneyIds.includes(event.target.id)) formatMoneyField(event.target); limpar(); });
  form.addEventListener("change", (event) => {
    if (event.target.id === "uf") atualizarMunicipios();
    if (event.target.id === "banco") atualizarModalidades();
    limpar();
  });
  form.addEventListener("submit", (event) => { event.preventDefault(); calcular(); });
  get("imprimir").addEventListener("click", () => { if (ultimoResultado || calcular()) window.print(); });

  atualizarMunicipios();
  atualizarModalidades();
})();
