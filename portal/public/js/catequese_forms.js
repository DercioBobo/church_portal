/* global frappe, $ */
// Tema dos formulários da catequese (estilo próprio, não o formulário nativo do Frappe).
// Cada DocType estilizado chama cq.estilizar(frm) no refresh e usa os blocos abaixo
// (cartão de resumo, pílulas de estado, telefones). Estilos em public/css/catequese_forms.css.

(function () {
  const esc = (s) => frappe.utils.escape_html(s == null ? '' : String(s));

  // "84 123 4567 / 82…" → primeiro número só com dígitos
  function digitos(n) {
    return String(n || '').split(/[\/,;|]| e /)[0].replace(/\D/g, '');
  }

  const ESTADOS = {
    activo: 'ok', activa: 'ok', 'em curso': 'ok', realizada: 'ok', crismado: 'info', submetida: 'ok', final: 'ok',
    pendente: 'aviso', planeado: 'aviso', rascunho: 'aviso', adiada: 'aviso', 'em progresso': 'aviso',
    inactivo: 'off', inativo: 'off', inactiva: 'off', encerrado: 'off', transferido: 'off', cancelada: 'erro',
  };

  // Para pesquisas: minúsculas e sem acentos ("Glória" → "gloria"), para "Gloria" encontrar "Glória"
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

  window.cq = {
    esc,
    norm,
    // Algum dos valores contém o texto pesquisado (ignora maiúsculas e acentos)?
    contem(valores, q) {
      const n = norm(q);
      return !n || (valores || []).some((v) => norm(v).includes(n));
    },

    // Sugestões clicáveis por cima de um campo de texto (ex.: motivo da pauta). O campo continua
    // texto livre: um clique escreve a sugestão (ou troca a que foi escolhida antes, ou junta-a com
    // "; " ao que foi escrito à mão); ao escrever, ficam só as que batem com o que se escreve.
    // `campo` é o controlo do Frappe (dialog.fields_dict.x ou frm.fields_dict.x).
    sugerir(campo, lista) {
      if (!campo || !campo.$input || !(lista || []).length) return;
      const $input = campo.$input;
      $input.closest('.frappe-control').find('.cq-sugestoes').remove();
      const $box = $('<div class="cq-sugestoes"></div>');
      lista.forEach((s) => {
        $('<button type="button" class="cq-sugestao"></button>').text(s).attr('data-s', s).appendTo($box);
      });
      $input.before($box);
      let escolhida = null;   // texto que veio de um clique (para o próximo clique o trocar)
      const ler = () => String($input.val() || '').trim();
      const filtrar = () => {
        const v = ler();
        const ultimo = v === escolhida ? '' : v.split(';').pop().trim();
        const bate = (s) => !ultimo || norm(s).includes(norm(ultimo));
        const algum = lista.some(bate);
        $box.children().each(function () {
          const s = this.getAttribute('data-s');
          $(this).toggle(!algum || bate(s)).toggleClass('activa', norm(s) === norm(v));
        });
      };
      $box.on('click', '.cq-sugestao', function (ev) {
        ev.preventDefault();
        const s = this.getAttribute('data-s');
        const v = ler();
        let novo;
        if (!v || v === escolhida) novo = s;
        else if (norm(v).split(';').map((x) => x.trim()).includes(norm(s))) novo = v;   // já lá está
        else {
          // a última parte escrita é o começo desta sugestão ("falt" → "Falta de comparência"): completa-a
          const partes = v.split(';').map((x) => x.trim());
          const ult = partes[partes.length - 1];
          if (ult && norm(s).includes(norm(ult)) && ult.length < s.length) partes[partes.length - 1] = s;
          else partes.push(s);
          novo = partes.filter(Boolean).join('; ');
        }
        escolhida = novo === s ? s : null;
        $input.val(novo).trigger('input').trigger('change');
        if (campo.set_value) campo.set_value(novo);
        filtrar();
        $input.trigger('focus');
      });
      $input.on('input', filtrar);
      filtrar();
    },

    // Liga o tema no formulário (só nos DocTypes que o chamam)
    estilizar(frm) {
      const $w = frm.page && frm.page.wrapper;
      if (!$w) return;
      $w.addClass('cq-form').addClass('cq-form--' + frappe.scrub(frm.doctype));
    },

    pill(estado) {
      if (!estado) return '';
      const tom = ESTADOS[String(estado).toLowerCase()] || 'info';
      return `<span class="cq-pill cq-pill--${tom}">${esc(estado)}</span>`;
    },

    // Número clicável: ao clicar pergunta se é WhatsApp ou chamada (ver cq.contactar)
    telefone(numero, { escuro = false } = {}) {
      const d = digitos(numero);
      if (!d) return '<span class="cq-muted">sem contacto</span>';
      const intl = d.length === 9 ? '258' + d : d;
      return `<a class="cq-tel${escuro ? ' cq-tel--escuro' : ''}" href="tel:+${intl}" data-cq-tel="${intl}"
        title="WhatsApp ou chamada">${esc(numero)}</a>`;
    },

    // Menu "WhatsApp / Ligar / Copiar" junto ao elemento clicado. `numero` em qualquer formato.
    contactar(numero, el) {
      const d = digitos(numero);
      if (!d) return;
      const intl = d.length === 9 ? '258' + d : d;
      fecharContacto();
      const m = document.createElement('div');
      m.className = 'cq-contacto';
      m.innerHTML = `
        <div class="cq-contacto-num">+${esc(intl)}</div>
        <a href="https://wa.me/${intl}" target="_blank" rel="noopener"><span>💬</span>WhatsApp</a>
        <a href="tel:+${intl}"><span>📞</span>Ligar</a>
        <button type="button" data-copiar><span>📋</span>Copiar número</button>`;
      document.body.appendChild(m);
      const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 20, top: 40, bottom: 60 };
      const y = r.bottom + 4 + m.offsetHeight > window.innerHeight - 8 ? r.top - m.offsetHeight - 4 : r.bottom + 4;
      m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - m.offsetWidth - 8)) + 'px';
      m.style.top = Math.max(8, y) + 'px';
      m.addEventListener('click', (e) => {
        if (e.target.closest('[data-copiar]')) {
          frappe.utils.copy_to_clipboard('+' + intl);
        }
        setTimeout(fecharContacto, 0);
      });
    },

    // Marca ✓ / ✗ com rótulo
    marca(ok, rotulo, extra) {
      return `<span class="cq-marca ${ok ? 'sim' : 'nao'}">${ok ? '✓' : '✗'} ${esc(rotulo)}${extra ? ` <small>${esc(extra)}</small>` : ''}</span>`;
    },

    // Cartão de resumo no topo (campo HTML): {titulo, subtitulo, pills[], linhas[], factos[{v,l}], aviso, acoes[]}
    resumo(frm, campo, o) {
      const f = frm.fields_dict[campo];
      if (!f) return;
      const factos = (o.factos || []).filter(Boolean).map((x) =>
        `<div class="cq-facto ${esc(x.classe || '')}" title="${esc(x.dica || '')}"><b>${x.v}</b><span>${esc(x.l)}</span></div>`).join('');
      f.$wrapper.html(`
        <div class="cq-resumo">
          <div class="cq-resumo-top">
            <div class="cq-resumo-id">
              <div class="cq-resumo-pills">${(o.pills || []).join('')}</div>
              <h2>${esc(o.titulo)}</h2>
              ${o.subtitulo ? `<p>${o.subtitulo}</p>` : ''}
            </div>
            ${factos ? `<div class="cq-factos">${factos}</div>` : ''}
          </div>
          ${(o.linhas || []).filter(Boolean).map((l) => `<div class="cq-resumo-linha">${l}</div>`).join('')}
          ${o.aviso ? `<div class="cq-resumo-aviso">${o.aviso}</div>` : ''}
        </div>`);
      // botões declarados em o.acoes: [{rotulo, accao}]
      (o.acoes || []).forEach((a, i) => {
        f.$wrapper.find(`[data-cq-accao="${i}"]`).on('click', a.accao);
      });
    },

    botao(rotulo, i, { primario = true } = {}) {
      return `<button class="btn btn-sm ${primario ? 'btn-primary' : 'btn-default'}" data-cq-accao="${i}">${esc(rotulo)}</button>`;
    },
  };

  function fecharContacto() {
    document.querySelectorAll('.cq-contacto').forEach((m) => m.remove());
  }

  // Qualquer elemento com data-cq-tel (o número) abre o menu em vez de ligar logo
  document.addEventListener('click', (e) => {
    const alvo = e.target.closest('[data-cq-tel]');
    if (alvo) {
      e.preventDefault();
      e.stopPropagation();
      window.cq.contactar(alvo.getAttribute('data-cq-tel'), alvo);
    } else if (!e.target.closest('.cq-contacto')) {
      fecharContacto();
    }
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharContacto(); });
  window.addEventListener('scroll', fecharContacto, true);
  $(document).on('page-change', fecharContacto);
})();

// Campos "Turma" nos formulários: só turmas activas.
// Vale para todos os campos Link → Turma (também nas tabelas) que não tenham já um filtro próprio
// (ex.: Inscrição filtra por fase e ano; a Troca de Turma e o "Mover" têm o seu).
// As listas e os relatórios não mudam: aí continua a poder filtrar-se por turmas encerradas.
(function () {
  const SO_ACTIVAS = () => ({ filters: { status: 'Activo' } });

  function aplicar(frm) {
    if (!frm || !frm.meta || frm.__cq_turmas_activas) return;
    frm.__cq_turmas_activas = true;
    // (campos só de leitura, escondidos ou preenchidos por fetch_from são informação, não escolha)
    const eTurma = (df) => df.fieldtype === 'Link' && df.options === 'Turma'
      && !df.read_only && !df.hidden && !df.fetch_from;

    (frm.meta.fields || []).forEach((df) => {
      if (eTurma(df)) {
        const campo = frm.fields_dict[df.fieldname];
        if (campo && !campo.get_query) frm.set_query(df.fieldname, SO_ACTIVAS);
        return;
      }
      if (df.fieldtype !== 'Table' || !frm.fields_dict[df.fieldname]) return;
      const grid = frm.fields_dict[df.fieldname].grid;
      (frappe.get_meta(df.options)?.fields || []).filter(eTurma).forEach((cdf) => {
        const g = grid && grid.get_field(cdf.fieldname);
        if (g && !g.get_query) frm.set_query(cdf.fieldname, df.fieldname, SO_ACTIVAS);
      });
    });
  }

  $(document).on('form-refresh', (e, frm) => aplicar(frm));
})();

// Barra lateral (sidebar) fechada por omissão em formulários e listas.
// Cada página fecha-a na primeira vez que abre; o botão de alternar continua a funcionar.
(function () {
  function fechar_sidebar() {
    const rota = frappe.get_route() || [];
    if (!['Form', 'List', 'Report'].includes(rota[0])) return;
    if (frappe.utils.is_xs() || frappe.utils.is_sm()) return;   // no telemóvel já abre por cima
    const pagina = frappe.container && frappe.container.page;
    if (!pagina) return;
    const $side = $(pagina).find('.layout-side-section');
    if (!$side.length || $side.data('cq-fechado')) return;
    $side.data('cq-fechado', 1).hide();
    const p = pagina.page || (window.cur_frm && cur_frm.page);
    if (p && p.update_sidebar_icon) p.update_sidebar_icon();
  }
  $(document).on('page-change', () => setTimeout(fechar_sidebar, 50));
  $(document).on('form-refresh list_sidebar_setup', () => setTimeout(fechar_sidebar, 50));
})();
