/* global frappe */
// Painel da Catequese — página inicial com todas as páginas da app.
// A lista vem do servidor (todas as Pages da app a que o utilizador tem acesso),
// por isso páginas novas aparecem sozinhas.
//
// Navegação: procurar (tecla "/"), os mais recentes no topo, e cada área numa caixa
// com uma lista curta, para caber tudo num ecrã sem andar para baixo.

frappe.pages['painel-catequese'].on_page_load = function (wrapper) {
  frappe.ui.make_app_page({
    parent: wrapper,
    title: __('Painel da Catequese'),
    single_column: true,
  });

  const $root = $('<div id="pc-app"><div class="pc-loading"><div class="pc-spinner"></div></div></div>')
    .appendTo($(wrapper).find('.page-content'));

  const esc = (s) => frappe.utils.escape_html(s == null ? '' : String(s));
  // sem acentos e em minúsculas, para "catecumeno" encontrar "Catecúmenos"
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  const CHAVE_RECENTES = 'pc-recentes';
  const lerRecentes = () => { try { return JSON.parse(localStorage.getItem(CHAVE_RECENTES)) || []; } catch (e) { return []; } };
  function guardarRecente(href) {
    const l = [href].concat(lerRecentes().filter((h) => h !== href)).slice(0, 6);
    try { localStorage.setItem(CHAVE_RECENTES, JSON.stringify(l)); } catch (e) { /* modo privado: sem recentes */ }
  }

  function saudacao() {
    const h = new Date().getHours();
    return h < 12 ? __('Bom dia') : h < 19 ? __('Boa tarde') : __('Boa noite');
  }

  let entradas = [];   // todas as páginas e registos, para procurar e para os recentes

  // op.sel: o primeiro resultado (abre com Enter); op.grupo: mostrar a área (nos resultados da procura)
  function item(e, op = {}) {
    return `<a class="pc-item${op.sel ? ' pc-sel' : ''}" href="${esc(e.href)}" title="${esc(e.descricao || e.titulo)}">
      <span class="pc-i">${esc(e.icone)}</span>
      <span class="pc-item-txt"><b>${esc(e.titulo)}</b>${e.descricao ? `<small>${esc(e.descricao)}</small>` : ''}</span>
      ${op.grupo ? `<em>${esc(e.grupo)}</em>` : ''}
    </a>`;
  }

  function render(d) {
    entradas = [];
    const blocos = (d.grupos || []).map((g) => {
      const itens = g.paginas.map((p) => ({ href: '/app/' + p.name, titulo: p.titulo, icone: p.icone, descricao: p.descricao, grupo: g.nome }));
      entradas.push(...itens);
      return { nome: g.nome, itens };
    });
    const registos = (d.registos || []).map((r) => ({ href: r.rota, titulo: r.rotulo, icone: r.icone, descricao: '', grupo: __('Registos') }));
    entradas.push(...registos);
    if (registos.length) blocos.push({ nome: __('Registos'), itens: registos, registos: true });

    const resumo = (d.resumo || []).map((r) => `
      <a class="pc-stat" href="${esc(r.rota)}"><b>${esc(r.valor)}</b><span>${esc(r.rotulo)}</span></a>`).join('');

    $root.html(`
      <header class="pc-hero">
        <div class="pc-hero-txt">
          <p class="pc-hello">${esc(saudacao())}${d.utilizador ? ', ' + esc(d.utilizador) : ''}</p>
          <h1>${__('Catequese')}<span>${esc(d.paroquia || '')}</span></h1>
        </div>
        ${d.ano ? `<a class="pc-year" href="/app/abrir-encerrar-ano" title="${__('Abrir e Encerrar Ano')}">
          <small>${__('Ano lectivo')}</small><b>${esc(d.ano)}</b></a>` : ''}
      </header>

      <div class="pc-procura">
        <span class="pc-lupa">🔍</span>
        <input type="search" class="pc-q" placeholder="${__('Procurar página ou registo… (ex.: pauta, turmas, fichas)')}" autocomplete="off">
        <kbd title="${__('Carregue em / para procurar')}">/</kbd>
      </div>

      <div class="pc-resultados" hidden></div>

      <div class="pc-inicio">
        <div class="pc-recentes" hidden></div>
        ${resumo ? `<div class="pc-stats">${resumo}</div>` : ''}
        ${blocos.length ? `<div class="pc-blocos">${blocos.map((b) => `
          <section class="pc-bloco${b.registos ? ' pc-bloco-reg' : ''}">
            <h2>${esc(b.nome)}</h2>
            <div class="pc-lista">${b.itens.map(item).join('')}</div>
          </section>`).join('')}</div>`
          : `<p class="pc-empty">${__('Não tem acesso a nenhuma página da catequese.')}</p>`}
      </div>
    `);

    mostrarRecentes();
    ligarProcura();
  }

  function mostrarRecentes() {
    const porHref = Object.fromEntries(entradas.map((e) => [e.href, e]));
    const rec = lerRecentes().map((h) => porHref[h]).filter(Boolean).slice(0, 5);
    const $r = $root.find('.pc-recentes');
    if (!rec.length) { $r.attr('hidden', true); return; }
    $r.html(`<span class="pc-rec-t">${__('Recentes')}</span>${rec.map((e) =>
      `<a class="pc-chip" href="${esc(e.href)}"><span>${esc(e.icone)}</span>${esc(e.titulo)}</a>`).join('')}`).removeAttr('hidden');
  }

  function ligarProcura() {
    const $q = $root.find('.pc-q');
    const $res = $root.find('.pc-resultados');
    const $inicio = $root.find('.pc-inicio');

    function filtrar() {
      const q = norm($q.val().trim());
      if (!q) { $res.attr('hidden', true).empty(); $inicio.removeAttr('hidden'); return; }
      const palavras = q.split(/\s+/);
      const achados = entradas
        .map((e) => {
          const titulo = norm(e.titulo);
          const tudo = `${titulo} ${norm(e.descricao)} ${norm(e.grupo)}`;
          if (!palavras.every((p) => tudo.includes(p))) return null;
          return { e, peso: titulo.startsWith(palavras[0]) ? 0 : titulo.includes(palavras[0]) ? 1 : 2 };
        })
        .filter(Boolean)
        .sort((a, b) => a.peso - b.peso || a.e.titulo.localeCompare(b.e.titulo))
        .map((x) => x.e);
      $inicio.attr('hidden', true);
      $res.removeAttr('hidden').html(achados.length
        ? `<div class="pc-lista pc-lista-res">${achados.map((e, i) => item(e, { sel: i === 0, grupo: true })).join('')}</div>
           <p class="pc-dica">${__('Enter abre o primeiro · Esc limpa')}</p>`
        : `<p class="pc-empty">${__('Nada encontrado para "{0}".', [esc($q.val().trim())])}</p>`);
    }

    $q.on('input', filtrar);
    $q.on('keydown', (ev) => {
      if (ev.key === 'Enter') {
        const href = $res.find('.pc-item').first().attr('href');
        if (href) { guardarRecente(href); frappe.set_route(href.replace(/^\/app\//, '').split('?')[0]); }
      } else if (ev.key === 'Escape') {
        $q.val(''); filtrar();
      }
    });
  }

  // Cada clique num atalho conta para os "Recentes"
  $root.on('click', 'a[href^="/app/"]', function () { guardarRecente($(this).attr('href')); });

  // "/" em qualquer sítio do painel vai para a procura
  $(document).on('keydown.painel_catequese', (ev) => {
    if (ev.key !== '/' || frappe.get_route()[0] !== 'painel-catequese') return;
    if ($(ev.target).is('input, textarea, select, [contenteditable]')) return;
    ev.preventDefault();
    $root.find('.pc-q').trigger('focus');
  });

  function carregar() {
    frappe.call({
      method: 'portal.catequese.page.painel_catequese.painel_catequese.get_painel',
      callback: (r) => render(r.message || {}),
      error: () => $root.html(`<p class="pc-empty">${__('Não foi possível carregar o painel.')}</p>`),
    });
  }

  wrapper.painel_carregar = carregar;
  carregar();
};

// Ao voltar ao painel, actualiza os números
frappe.pages['painel-catequese'].on_page_show = function (wrapper) {
  if (wrapper.painel_carregar && wrapper.painel_visto) wrapper.painel_carregar();
  wrapper.painel_visto = true;
};
