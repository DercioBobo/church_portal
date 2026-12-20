/* global frappe, $ */
// Link "← Painel da Catequese" em todas as páginas da app portal.
// A lista de páginas vem do boot (frappe.boot.catequese.paginas), por isso
// qualquer página nova da app recebe o link sem mais código.

(function () {
  const PAINEL = 'painel-catequese';

  function adicionarLink() {
    const route = frappe.get_route && frappe.get_route();
    if (!route || !route.length) return;
    const nome = route[0];
    const paginas = (frappe.boot.catequese && frappe.boot.catequese.paginas) || [];
    if (nome === PAINEL || !paginas.includes(nome)) return;

    const wrapper = frappe.pages && frappe.pages[nome];
    const page = wrapper && wrapper.page;
    if (!page) return false;  // página ainda a carregar
    if (wrapper.dataset && wrapper.dataset.painelLink) return true;
    if (wrapper.dataset) wrapper.dataset.painelLink = '1';

    // Botão à esquerda do título da página
    const $link = $(`<a class="btn btn-default btn-sm painel-catequese-link" href="/app/${PAINEL}"
                       title="${__('Painel da Catequese')}" style="margin-right: 10px; flex-shrink: 0;">← ${__('Painel')}</a>`);
    const $titulo = page.$title_area || $(wrapper).find('.page-head .title-area');
    if ($titulo && $titulo.length) {
      $titulo.prepend($link);
    } else {
      page.add_inner_button(`← ${__('Painel da Catequese')}`, () => frappe.set_route(PAINEL));
    }
    return true;
  }

  function tentar(n) {
    if (adicionarLink() === false && n > 0) setTimeout(() => tentar(n - 1), 250);
  }

  // O workspace "Painel" (na barra lateral) abre o Painel da Catequese.
  // replaceState: o "voltar" do browser não regressa ao workspace (senão voltava a saltar para aqui).
  function workspacePainel() {
    const route = (frappe.get_route && frappe.get_route()) || [];
    const noWorkspace = (route[0] === 'Workspaces' && String(route[1] || '').toLowerCase() === 'painel')
      || window.location.pathname.replace(/\/+$/, '').toLowerCase() === '/app/painel';
    if (!noWorkspace) return false;
    if (frappe.router && typeof frappe.router.route === 'function') {
      window.history.replaceState(null, null, `/app/${PAINEL}`);
      frappe.router.route();
    } else {
      frappe.set_route(PAINEL);
    }
    return true;
  }

  // Clique no "Painel" da barra lateral (ou em qualquer link para /app/painel): vai directo ao painel
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest && ev.target.closest('a[href]');
    if (!a || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const href = (a.getAttribute('href') || '').replace(window.location.origin, '').replace(/\/+$/, '').toLowerCase();
    if (href !== '/app/painel') return;
    ev.preventDefault();
    ev.stopPropagation();
    frappe.set_route(PAINEL);
  }, true);

  // Coordenação: abrir uma Turma (lista, links, pesquisa) abre a página Turmas nessa turma.
  // O botão "↗ Formulário" da página marca a turma em sessionStorage para abrir o formulário nativo.
  // Turmas novas (new-turma-…) e os catequistas continuam no formulário.
  function turmaNaPagina() {
    const route = (frappe.get_route && frappe.get_route()) || [];
    if (route[0] !== 'Form' || route[1] !== 'Turma' || !route[2]) return false;
    const nome = route.slice(2).join('/');
    if (/^new-turma/i.test(nome)) return false;
    const roles = frappe.user_roles || [];
    if (!roles.includes('System Manager') && !roles.includes('Coordenador Catequese')) return false;
    if (!(frappe.boot.catequese && (frappe.boot.catequese.paginas || []).includes('turmas'))) return false;
    if (sessionStorage.getItem('cq-turma-nativo') === nome) return false;
    window.history.replaceState(null, null, '/app/turmas/' + encodeURIComponent(nome));
    frappe.router.route();
    return true;
  }

  function aoMudar() {
    if (turmaNaPagina()) return;
    if (!workspacePainel()) tentar(8);
  }

  $(document).on('page-change', aoMudar);
  $(() => {
    aoMudar();
    // De um workspace para outro o Frappe fica na mesma página ("Workspaces") e não dispara
    // o page-change; o "change" do router dispara em todas as mudanças de rota
    if (frappe.router && typeof frappe.router.on === 'function') {
      frappe.router.on('change', () => setTimeout(() => { if (!turmaNaPagina()) workspacePainel(); }, 0));
    }
  });
})();
