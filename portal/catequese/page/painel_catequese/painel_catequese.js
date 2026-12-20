/* global frappe */
// Painel da Catequese — página inicial com todas as páginas da app.
// A lista vem do servidor (todas as Pages da app a que o utilizador tem acesso),
// por isso páginas novas aparecem sozinhas.
//
// Como o ecrã inicial do telemóvel: separadores por área e ícones com o nome por baixo.
// Procurar no topo (tecla "/"); o separador escolhido fica guardado.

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
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const ler = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? def : v; } catch (e) { return def; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* modo privado */ } };

  const TUDO = 'Tudo';
  // no telemóvel não há separadores (nem números): mostra-se sempre "Tudo"
  const telemovel = window.matchMedia('(max-width: 760px)');
  telemovel.addEventListener('change', () => { if (areas.length) mostrar(); });
  let areas = [];        // [{ nome, itens: [{ href, titulo, icone, area }] }]
  let separador = ler('pc-separador', TUDO);

  function guardarRecente(href) {
    gravar('pc-recentes', [href].concat(ler('pc-recentes', []).filter((h) => h !== href)).slice(0, 8));
  }

  // ── Ordem dos ícones (arrastar para organizar) ────────────────────────────
  // Uma só lista de hrefs para todo o painel: guardada no browser e nas definições do utilizador
  // (para valer também noutro computador). Ícones novos, que não estão na lista, ficam no fim.
  const DT_DEFS = 'Catequese Settings';
  let ordem = ler('pc-ordem', []);
  let editar = false;

  // Ícones escondidos (botão 👁 ao organizar): mesma forma de guardar que a ordem.
  // Continuam a aparecer na procura, para nunca se perderem.
  let ocultos = ler('pc-ocultos', []);

  frappe.call({ method: 'frappe.model.utils.user_settings.get', args: { doctype: DT_DEFS },
    callback: (r) => {
      try {
        const defs = JSON.parse(r.message || '{}');
        let mudou = false;
        if (Array.isArray(defs.pc_ordem) && JSON.stringify(defs.pc_ordem) !== JSON.stringify(ordem)) {
          ordem = defs.pc_ordem;
          gravar('pc-ordem', ordem);
          mudou = true;
        }
        if (Array.isArray(defs.pc_ocultos) && JSON.stringify(defs.pc_ocultos) !== JSON.stringify(ocultos)) {
          ocultos = defs.pc_ocultos;
          gravar('pc-ocultos', ocultos);
          mudou = true;
        }
        if (mudou && areas.length && !editar) mostrar();
      } catch (e) { /* preferência inválida: fica a do browser */ }
    } });

  const visivel = (e) => !ocultos.includes(e.href);
  function guardarOcultos(lista) {
    ocultos = lista;
    gravar('pc-ocultos', lista);
    frappe.call({ method: 'frappe.model.utils.user_settings.save',
      args: { doctype: DT_DEFS, user_settings: JSON.stringify({ pc_ocultos: lista }) } });
  }
  const alternarOculto = (href) =>
    guardarOcultos(ocultos.includes(href) ? ocultos.filter((h) => h !== href) : ocultos.concat(href));

  function ordenar(itens) {
    const pos = new Map(ordem.map((h, i) => [h, i]));
    return itens.map((e, i) => ({ e, k: pos.has(e.href) ? pos.get(e.href) : 100000 + i }))
      .sort((a, b) => a.k - b.k).map((x) => x.e);
  }

  function guardarOrdem(nova) {
    ordem = nova;
    gravar('pc-ordem', nova);
    frappe.call({ method: 'frappe.model.utils.user_settings.save',
      args: { doctype: DT_DEFS, user_settings: JSON.stringify({ pc_ordem: nova }) } });
  }

  // Depois de arrastar numa grelha: a nova ordem desses ícones, nos mesmos lugares da lista completa
  // (num separador só se mexe nos ícones dessa área; os outros ficam onde estavam)
  function aplicarOrdem(subconjunto) {
    const completa = ordenar(areas.flatMap((a) => a.itens)).map((e) => e.href);
    const lugares = completa.map((h, i) => (subconjunto.includes(h) ? i : -1)).filter((i) => i >= 0);
    lugares.forEach((lugar, n) => { completa[lugar] = subconjunto[n]; });
    guardarOrdem(completa);
  }

  // Arrastar com o rato ou com o dedo (pointer events), só no modo "Organizar"
  function ligarArrastar(grid) {
    let arr = null;
    grid.addEventListener('pointerdown', (ev) => {
      if (!editar || ev.target.closest('.pc-olho')) return;   // o botão 👁 não arrasta
      const el = ev.target.closest('.pc-app');
      if (!el || el.parentNode !== grid) return;
      ev.preventDefault();
      arr = el;
      el.classList.add('pc-arrastar');
      try { grid.setPointerCapture(ev.pointerId); } catch (e) { /* sem captura: continua a funcionar dentro da grelha */ }
    });
    grid.addEventListener('pointermove', (ev) => {
      if (!arr) return;
      const alvo = document.elementsFromPoint(ev.clientX, ev.clientY)
        .map((x) => x.closest && x.closest('.pc-app')).find((x) => x && x !== arr && x.parentNode === grid);
      if (!alvo) return;
      const r = alvo.getBoundingClientRect();
      grid.insertBefore(arr, ev.clientX > r.left + r.width / 2 ? alvo.nextSibling : alvo);
    });
    const fim = () => {
      if (!arr) return;
      arr.classList.remove('pc-arrastar');
      arr = null;
      aplicarOrdem([...grid.querySelectorAll('.pc-app')].map((a) => a.getAttribute('href')));
    };
    grid.addEventListener('pointerup', fim);
    grid.addEventListener('pointercancel', fim);
  }

  function alternarEditar(v) {
    editar = v;
    // organiza-se sempre em "Tudo" (os separadores e os números ficam escondidos enquanto se organiza)
    if (editar && separador !== TUDO) {
      separador = TUDO;
      gravar('pc-separador', separador);
      $root.find('.pc-tab').removeClass('on').filter((_, b) => $(b).data('area') === TUDO).addClass('on');
    }
    $root.toggleClass('pc-editar', editar);
    $root.find('.pc-q').val('').prop('disabled', editar);
    $root.find('.pc-org').text(editar ? __('Concluído') : __('Organizar'));
    $root.find('.pc-repor').prop('hidden', !editar);
    mostrar();
  }

  function saudacao() {
    const h = new Date().getHours();
    return h < 12 ? __('Bom dia') : h < 19 ? __('Boa tarde') : __('Boa noite');
  }

  const icone = (e, sel) => {
    const oculto = !visivel(e);
    return `
    <a class="pc-app${sel ? ' pc-sel' : ''}${oculto ? ' pc-oculto' : ''}" href="${esc(e.href)}">
      <span class="pc-app-i">${esc(e.icone)}${e.contagem ? `<span class="pc-contagem">${esc(e.contagem > 99 ? '99+' : e.contagem)}</span>` : ''}</span>
      <span class="pc-app-n">${esc(e.titulo)}</span>
      ${editar ? `<button type="button" class="pc-olho" data-href="${esc(e.href)}"
         title="${oculto ? __('Mostrar no painel') : __('Esconder do painel')}">${oculto ? '👁' : '✕'}</button>` : ''}
    </a>`;
  };
  const grelha = (itens, ordenavel) =>
    `<div class="pc-grelha${ordenavel ? ' pc-ordenavel' : ''}">${itens.map((e) => icone(e)).join('')}</div>`;

  function render(d) {
    editar = false;
    $root.removeClass('pc-editar');
    areas = (d.grupos || []).map((g) => ({
      nome: g.nome,
      itens: g.paginas.map((p) => ({ href: '/app/' + p.name, titulo: p.titulo, icone: p.icone, area: g.nome, contagem: p.contagem })),
    }));
    // Atalhos dos registos: no separador do seu grupo (junto das páginas desse grupo) ou num novo
    (d.registos || []).forEach((r) => {
      const nome = __(r.grupo || 'Registos');
      let a = areas.find((x) => x.nome === nome);
      if (!a) areas.push(a = { nome, itens: [] });
      a.itens.push({ href: r.rota, titulo: r.rotulo, icone: r.icone, area: nome });
    });
    if (separador !== TUDO && !areas.some((a) => a.nome === separador)) separador = TUDO;

    const resumo = (d.resumo || []).map((r) => `
      <a class="pc-stat" href="${esc(r.rota)}"><b>${esc(r.valor)}</b><span>${esc(r.rotulo)}</span></a>`).join('');

    $root.html(`
      <header class="pc-topo">
        <div class="pc-ola">
          <small>${esc(saudacao())}${d.utilizador ? ', ' + esc(d.utilizador) : ''}</small>
          <h1>${__('Catequese')}</h1>
        </div>
        <div class="pc-topo-dir">
          <label class="pc-procura">
            <span>🔍</span>
            <input type="search" class="pc-q" placeholder="${__('Procurar')}" autocomplete="off">
            <kbd>/</kbd>
          </label>
          ${d.ano ? `<a class="pc-ano" href="/app/abrir-encerrar-ano" title="${__('Abrir e Encerrar Ano')}">${esc(d.ano)}</a>` : ''}
        </div>
      </header>

      ${resumo ? `<div class="pc-stats">${resumo}</div>` : ''}

      <div class="pc-barra">
        <nav class="pc-tabs">
          ${[TUDO].concat(areas.map((a) => a.nome)).map((n) =>
            `<button class="pc-tab${n === separador ? ' on' : ''}" data-area="${esc(n)}">${esc(n)}</button>`).join('')}
        </nav>
        <div class="pc-org-accoes">
          <button class="pc-repor" hidden>${__('Repor')}</button>
          <button class="pc-org" title="${__('Mudar a ordem dos ícones e esconder os que não usa')}">${__('Organizar')}</button>
        </div>
      </div>
      <p class="pc-org-dica">${__('Arraste os ícones para mudar a ordem; ✕ esconde um ícone, 👁 volta a mostrá-lo. Os escondidos continuam a aparecer na procura. Carregue em "Concluído" no fim.')}</p>

      <div class="pc-corpo"></div>
    `);

    mostrar();
    ligar();
  }

  // Conteúdo do separador escolhido (ou os resultados da procura)
  function mostrar() {
    const $c = $root.find('.pc-corpo');
    const q = norm($root.find('.pc-q').val() || '').trim();

    if (q) {
      const palavras = q.split(/\s+/);
      const todos = areas.flatMap((a) => a.itens);
      const achados = todos
        .filter((e) => palavras.every((p) => `${norm(e.titulo)} ${norm(e.area)}`.includes(p)))
        .sort((a, b) => (norm(a.titulo).startsWith(palavras[0]) ? 0 : 1) - (norm(b.titulo).startsWith(palavras[0]) ? 0 : 1)
          || a.titulo.localeCompare(b.titulo));
      $c.html(achados.length
        ? `<div class="pc-grelha">${achados.map((e, i) => icone(e, i === 0)).join('')}</div>
           <p class="pc-dica">${__('Enter abre o primeiro · Esc limpa')}</p>`
        : `<p class="pc-vazio">${__('Nada encontrado.')}</p>`);
      return;
    }

    // Fora do "Organizar" os ícones escondidos não aparecem (nem os separadores que ficam vazios)
    const ver = (itens) => (editar ? itens : itens.filter(visivel));
    $root.find('.pc-tab').each((_, b) => {
      const a = areas.find((x) => x.nome === $(b).data('area'));
      $(b).toggle(!a || ver(a.itens).length > 0);
    });
    if (separador !== TUDO && !areas.some((x) => x.nome === separador && ver(x.itens).length)) separador = TUDO;

    if (separador !== TUDO && !telemovel.matches) {
      const a = areas.find((x) => x.nome === separador);
      $c.html(a ? grelha(ordenar(ver(a.itens)), true) : '');
    } else {
      const porHref = Object.fromEntries(areas.flatMap((a) => a.itens).map((e) => [e.href, e]));
      const recentes = ler('pc-recentes', []).map((h) => porHref[h]).filter((e) => e && visivel(e)).slice(0, 8);
      // "Tudo": os recentes numa faixa em cima (escondida ao organizar), depois todos os ícones juntos
      const todos = ordenar(ver(areas.flatMap((a) => a.itens)));
      const nOcultos = areas.flatMap((a) => a.itens).filter((e) => !visivel(e)).length;
      $c.html((recentes.length && !editar ? `<section class="pc-recentes"><h2>${__('Recentes')}</h2>${grelha(recentes)}</section>` : '')
        + (todos.length ? grelha(todos, true) : `<p class="pc-vazio">${__('Não tem acesso a nenhuma página da catequese.')}</p>`)
        + (nOcultos && !editar ? `<p class="pc-dica">${__('{0} ícone(s) escondido(s): "Organizar" para os voltar a mostrar.', [nOcultos])}</p>` : ''));
    }
    $root.find('.pc-tab').removeClass('on').filter((_, b) => $(b).data('area') === separador).addClass('on');
    $c.find('.pc-ordenavel').each((_, g) => ligarArrastar(g));
  }

  function ligar() {
    const $q = $root.find('.pc-q');
    $root.find('.pc-tabs').on('click', '.pc-tab', function () {
      separador = $(this).data('area');
      gravar('pc-separador', separador);
      $q.val('');
      $root.find('.pc-tab').removeClass('on');
      $(this).addClass('on');
      mostrar();
    });
    $root.find('.pc-org').on('click', () => alternarEditar(!editar));
    $root.find('.pc-repor').on('click', () => {
      frappe.confirm(__('Voltar à ordem original e mostrar outra vez todos os ícones?'), () => {
        guardarOrdem([]);
        guardarOcultos([]);
        mostrar();
      });
    });
    $q.on('input', mostrar);
    $q.on('keydown', (ev) => {
      if (ev.key === 'Enter') {
        // um clique no primeiro: o Frappe muda de página sem recarregar (e conta para os Recentes)
        const a = $root.find('.pc-corpo .pc-app').get(0);
        if (a) a.click();
      } else if (ev.key === 'Escape') {
        $q.val('');
        mostrar();
      }
    });
  }

  // Ao organizar: ✕ esconde o ícone, 👁 volta a mostrá-lo
  $root.on('click', '.pc-olho', function (ev) {
    ev.preventDefault();
    ev.stopPropagation();
    alternarOculto($(this).data('href'));
    mostrar();
  });
  // Cada clique num ícone conta para os "Recentes"; ao organizar, os ícones não abrem
  $root.on('click', 'a.pc-app', function (ev) {
    if (editar) { ev.preventDefault(); ev.stopPropagation(); return; }
    guardarRecente($(this).attr('href'));
  });
  // sem o "arrastar link" nativo do browser (atrapalha o arrastar dos ícones)
  $root.on('dragstart', 'a.pc-app', (ev) => ev.preventDefault());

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
      error: () => $root.html(`<p class="pc-vazio">${__('Não foi possível carregar o painel.')}</p>`),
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
