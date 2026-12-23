/* global frappe, Vue */
// Pauta — o resultado (Transita/Permanece/Desistente) que cada catequista já marcou (Vue 3 CDN, sem build)

frappe.pages['pauta'].on_page_load = function (wrapper) {
  frappe.ui.make_app_page({ parent: wrapper, title: __('Pauta'), single_column: true });

  function _mountApp() {
    const mount = document.createElement('div');
    wrapper.querySelector('.page-content').appendChild(mount);
    wrapper.paApp = createPreAvaliacoesApp().mount(mount);
  }

  if (window.Vue) {
    _mountApp();
  } else {
    const script = document.createElement('script');
    script.src = 'https://unpkg.com/vue@3.4.21/dist/vue.global.prod.js';
    script.onload = _mountApp;
    script.onerror = function () {
      const s2 = document.createElement('script');
      s2.src = 'https://cdn.jsdelivr.net/npm/vue@3.4.21/dist/vue.global.prod.js';
      s2.onload = _mountApp;
      document.head.appendChild(s2);
    };
    document.head.appendChild(script);
  }
};

frappe.pages['pauta'].on_page_show = function (wrapper) {
  if (wrapper.paApp && wrapper.paApp.carregar) wrapper.paApp.carregar();
};

function createPreAvaliacoesApp() {
  const { createApp, ref, computed, onMounted } = Vue;
  const API = 'portal.catequese.page.pauta.pauta.';

  return createApp({
    template: `
<div id="pa-app">
  <div class="pa-head">
    <div>
      <h1>📝 Pauta</h1>
      <p class="pa-muted">O resultado que cada catequista marcou na turma (Transita, Permanece, Desistente). É o que o Apuramento usa.</p>
    </div>
    <div class="pa-head-accoes">
      <select class="pa-select" v-model="ano" @change="carregar">
        <option v-for="a in d.anos || []" :key="a" :value="a">{{ a }}</option>
      </select>
      <button class="pa-btn" @click="imprimir()" :disabled="!d.turmas">🖨 Imprimir</button>
      <button class="pa-btn" @click="exportar">⬇ Excel</button>
      <button class="pa-btn" @click="carregar" :disabled="loading">↻</button>
    </div>
  </div>

  <div v-if="loading && !d.totais" class="pa-loading"><div class="pa-spinner"></div></div>

  <template v-else-if="d.totais">
    <div class="pa-kpis">
      <div class="pa-kpi" :class="{ completo: t.esperados && t.avaliados === t.esperados }">
        <b>{{ t.avaliados }}<small>/{{ t.esperados }}</small></b><span>catecúmenos avaliados</span>
        <i><em :style="{ width: pct(t.avaliados, t.esperados) + '%' }"></em></i>
        <small>{{ pct(t.avaliados, t.esperados) }}%</small>
      </div>
      <div class="pa-kpi" :class="{ completo: t.turmas && t.turmas_completas === t.turmas }">
        <b>{{ t.turmas_completas }}<small>/{{ t.turmas }}</small></b><span>turmas completas</span>
        <small v-if="t.turmas_por_comecar" class="pa-falta">{{ t.turmas_por_comecar }} ainda sem nenhum resultado</small>
      </div>
      <div class="pa-kpi pa-kpi-res">
        <div><b class="pa-t">{{ t.transita }}</b><span>transitam</span></div>
        <div><b class="pa-p">{{ t.permanece }}</b><span>permanecem</span></div>
        <div><b class="pa-d">{{ t.desistente }}</b><span>desistentes</span></div>
      </div>
    </div>

    <div class="pa-tabs">
      <button class="pa-tab" :class="{ active: vista === 'turmas' }" @click="vista = 'turmas'">Por turma <span>{{ d.turmas.length }}</span></button>
      <button class="pa-tab" :class="{ active: vista === 'por' }" @click="vista = 'por'">Por avaliar <span class="aviso">{{ d.por_avaliar.length }}</span></button>
      <button class="pa-tab" :class="{ active: vista === 'aval' }" @click="vista = 'aval'">Avaliados <span class="ok">{{ d.avaliados.length }}</span></button>
    </div>

    <div class="pa-filtros">
      <input class="pa-search" v-model="busca" placeholder="Procurar turma, catequista, catecúmeno…">
      <select class="pa-select" v-model="fase"><option value="">Todas as fases</option>
        <option v-for="f in d.fases" :key="f" :value="f">{{ f }}</option></select>
      <select v-if="vista !== 'turmas'" class="pa-select" v-model="turma"><option value="">Todas as turmas</option>
        <option v-for="x in d.turmas.filter((x) => !fase || x.fase === fase)" :key="x.name" :value="x.name">{{ x.name }}</option></select>
      <select v-if="vista === 'aval'" class="pa-select" v-model="resultado"><option value="">Todos os resultados</option>
        <option>Transita</option><option>Permanece</option><option>Desistente</option></select>
      <select class="pa-select" :class="{ 'pa-select-on': estado }" v-model="estado" title="Filtrar as turmas pelo que falta marcar">
        <option v-for="e in ESTADOS" :key="e.id" :value="e.id">{{ e.rotulo }}{{ e.id ? ' (' + contarEstado(e.id) + ')' : '' }}</option></select>
    </div>

    <!-- Por turma (clicar na linha abre a lista dos catecúmenos) -->
    <section v-if="vista === 'turmas'" class="pa-card">
      <div v-if="!turmasVis.length" class="pa-vazio">{{ estado ? 'Nenhuma turma neste estado.' : 'Nenhuma turma com catecúmenos neste ano.' }}</div>
      <template v-else>
        <div class="pa-barra">
          <span class="pa-small pa-muted">Clique numa turma para ver os catecúmenos.</span>
          <button class="pa-link" @click="abertas = turmasVis.map((x) => x.name)">abrir todas</button>
          <button class="pa-link" @click="abertas = []">fechar todas</button>
        </div>
        <table class="pa-table">
          <thead><tr><th class="pa-c-seta"></th><th>Turma</th><th>Catequista</th><th>Avaliados</th><th>Resultados</th><th></th></tr></thead>
          <tbody>
            <template v-for="x in turmasVis" :key="x.name">
              <tr class="pa-linha-turma" :class="{ aberta: aberta(x.name) }" @click="alternar(x.name, $event)">
                <td class="pa-c-seta"><span class="pa-seta">{{ aberta(x.name) ? '▾' : '▸' }}</span></td>
                <td data-l="Turma" class="pa-c-titulo"><a class="pa-nome" :href="'/app/turma/' + encodeURIComponent(x.name)">{{ x.name }}</a>
                  <div class="pa-small pa-muted">{{ x.fase }}<template v-if="x.status !== 'Activo'"> · {{ x.status }}</template></div></td>
                <td data-l="Catequista" class="pa-small">
                  <div>{{ x.catequista || '—' }} <span v-if="x.contacto" v-html="tel(x.contacto)"></span></div>
                  <div v-if="x.catequista_adj" class="pa-muted">{{ x.catequista_adj }} <span v-if="x.contacto_adj" v-html="tel(x.contacto_adj)"></span></div>
                </td>
                <td data-l="Avaliados">
                  <div class="pa-prog" :class="{ completo: !x.falta }"><b>{{ x.avaliados }}/{{ x.esperados }}</b><i><em :style="{ width: pct(x.avaliados, x.esperados) + '%' }"></em></i></div>
                  <div class="pa-small pa-muted">
                    <template v-if="!x.avaliados">ainda não começou</template>
                    <template v-else-if="x.falta">faltam {{ x.falta }}</template>
                    <template v-if="x.ultima"> · última: {{ dia(x.ultima) }}</template>
                  </div>
                </td>
                <td data-l="Resultados" class="pa-small">
                  <span class="pa-chip t" title="Transitam">T {{ x.Transita }}</span>
                  <span class="pa-chip p" title="Permanecem">P {{ x.Permanece }}</span>
                  <span class="pa-chip d" title="Desistentes">D {{ x.Desistente }}</span>
                </td>
                <td class="pa-acc">
                  <button class="pa-btn" @click="imprimir(x.name)" title="Imprimir a pauta só desta turma">🖨</button>
                  <a v-if="x.apuramento" class="pa-chip ok" :href="'/app/apuramento-de-turmas/' + encodeURIComponent(x.apuramento)">apurada</a>
                  <span v-else-if="!x.falta" class="pa-chip ok">completa</span>
                  <a v-else-if="waLembrar(x)" class="pa-btn" :href="waLembrar(x)" target="_blank"
                     title="Mensagem de WhatsApp ao catequista com a lista do que falta">📲 Lembrar</a>
                </td>
              </tr>
              <tr v-if="aberta(x.name)" class="pa-detalhe">
                <td colspan="6">
                  <ol class="pa-alunos">
                    <li v-for="r in alunos[x.name] || []" :key="r.linha" :class="{ falta: !r.pre_avaliacao }"
                        :style="achado(r) ? 'background:#fff3bf;border-radius:4px;font-weight:600' : ''">
                      <a :href="'/app/catecumeno/' + encodeURIComponent(r.catecumeno)">{{ r.catecumeno }}</a>
                      <span class="pa-alunos-res">
                        <span v-if="r.pre_avaliacao" class="pa-chip" :class="[classe(r.pre_avaliacao), { 'pa-com-motivo': motivo(r) }]" :title="dica(r)">{{ r.pre_avaliacao }}</span>
                        <span v-else class="pa-chip falta">—</span>
                        <span v-if="r.renovacao && !(r.pre_avaliacao === 'Desistente' && r.renovacao === 'Não')" class="pa-chip" :title="'Renovação: ' + r.renovacao">renov. {{ r.renovacao }}</span>
                      </span>
                    </li>
                  </ol>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </template>
    </section>

    <!-- Por avaliar / Avaliados -->
    <section v-else class="pa-card">
      <div v-if="!linhasVis.length" class="pa-vazio">
        {{ vista === 'por' ? 'Todos têm resultado' : 'Ainda ninguém foi avaliado' }}{{ busca || turma || fase || resultado ? ' (com este filtro)' : '' }}.</div>
      <table v-else class="pa-table">
        <thead><tr><th>Catecúmeno</th><th>Turma</th><th>Catequista</th><th v-if="vista === 'aval'">Resultado</th><th v-else>Encarregado</th></tr></thead>
        <tbody>
          <tr v-for="r in linhasVis" :key="r.linha">
            <td data-l="Catecúmeno"><a class="pa-nome" :href="'/app/catecumeno/' + encodeURIComponent(r.catecumeno)">{{ r.catecumeno }}</a></td>
            <td data-l="Turma" class="pa-small"><a :href="'/app/turma/' + encodeURIComponent(r.turma)">{{ r.turma }}</a></td>
            <td data-l="Catequista" class="pa-small">{{ r.catequista || '—' }}</td>
            <td v-if="vista === 'aval'" data-l="Resultado"><span class="pa-chip" :class="[classe(r.pre_avaliacao), { 'pa-com-motivo': motivo(r) }]" :title="dica(r)">{{ r.pre_avaliacao }}</span>
              <span class="pa-small pa-muted"> {{ dia(r.alterado_em) }}</span></td>
            <td v-else data-l="Encarregado"><div class="pa-small">{{ r.encarregado || '—' }}</div><span v-if="r.contacto" v-html="tel(r.contacto)"></span></td>
          </tr>
        </tbody>
      </table>
    </section>
  </template>
</div>`,

    setup() {
      const d = ref({});
      const ano = ref(null);
      const loading = ref(false);
      const vista = ref('turmas');
      const busca = ref('');
      const fase = ref('');
      const turma = ref('');
      const resultado = ref('');
      // Estado da turma: o que falta marcar (falta = esperados - avaliados)
      const estado = ref('');
      const ESTADOS = [
        { id: '', rotulo: 'Todas as turmas' },
        { id: 'comecadas', rotulo: 'Já começaram (pelo menos um)' },
        { id: 'completas', rotulo: 'Completas' },
        { id: 'incompletas', rotulo: 'Incompletas (todas)' },
        { id: 'quase', rotulo: 'Faltam até 5' },
        { id: 'muitas', rotulo: 'Faltam mais de 5' },
        { id: 'nada', rotulo: 'Ainda não começaram' },
      ];
      const noEstado = (x, e) => ({
        '': true,
        comecadas: x.avaliados > 0,
        completas: !x.falta,
        incompletas: x.falta > 0,
        // "Faltam…": só turmas já começadas (pelo menos um marcado); as outras estão em "Ainda não começaram"
        quase: x.falta > 0 && x.falta <= 5 && x.avaliados > 0,
        muitas: x.falta > 5 && x.avaliados > 0,
        nada: x.esperados > 0 && !x.avaliados,
      }[e]);

      function carregar() {
        loading.value = true;
        frappe.call({
          method: API + 'get_dados', args: { ano: ano.value },
          callback: (r) => { d.value = r.message || {}; ano.value = d.value.ano; },
          always: () => { loading.value = false; },
        });
      }
      onMounted(carregar);

      const t = computed(() => d.value.totais || {});
      const q = () => busca.value.trim();
      const tem = (vals) => cq.contem(vals, q());   // ignora acentos: "Gloria" encontra "Glória"
      // Catecúmeno (ou encarregado) que bate com a procura
      const achado = (r) => !!q() && tem([r.catecumeno, r.encarregado]);
      // Turmas com algum catecúmeno que bate com a procura (aparecem e abrem sozinhas)
      const turmasDoAchado = computed(() => {
        const s = new Set();
        if (!q()) return s;
        (d.value.avaliados || []).concat(d.value.por_avaliar || []).forEach((r) => { if (achado(r)) s.add(r.turma); });
        return s;
      });
      // Turmas da fase e da procura, antes do filtro de estado (para as contagens do filtro)
      const turmasBase = computed(() => (d.value.turmas || []).filter((x) =>
        (!fase.value || x.fase === fase.value)
        && (tem([x.name, x.fase, x.catequista, x.catequista_adj]) || turmasDoAchado.value.has(x.name))));
      const contarEstado = (e) => turmasBase.value.filter((x) => noEstado(x, e)).length;
      const turmasVis = computed(() => turmasBase.value.filter((x) => noEstado(x, estado.value)));
      // Nos outros separadores o estado também conta: só as linhas das turmas nesse estado
      const turmasNoEstado = computed(() => new Set((d.value.turmas || []).filter((x) => noEstado(x, estado.value)).map((x) => x.name)));
      const linhasVis = computed(() => ((vista.value === 'por' ? d.value.por_avaliar : d.value.avaliados) || [])
        .filter((r) => (!fase.value || r.fase === fase.value) && (!turma.value || r.turma === turma.value)
          && (!estado.value || turmasNoEstado.value.has(r.turma))
          && (!resultado.value || vista.value !== 'aval' || r.pre_avaliacao === resultado.value)
          && tem([r.catecumeno, r.turma, r.catequista, r.encarregado])));

      // Turmas abertas (lista dos catecúmenos por baixo da linha)
      const abertas = ref([]);
      // As turmas encontradas por um catecúmeno abrem sozinhas; um clique fecha-as (e volta a abrir)
      const aberta = (n) => abertas.value.includes(n) !== turmasDoAchado.value.has(n);
      function alternar(n, ev) {
        if (ev && ev.target.closest('a, button, input, select')) return;  // links e botões da linha
        abertas.value = abertas.value.includes(n) ? abertas.value.filter((x) => x !== n) : abertas.value.concat(n);
      }
      // Todos os catecúmenos que contam, por turma (com e sem resultado), por ordem alfabética
      const alunos = computed(() => {
        const m = {};
        (d.value.avaliados || []).concat(d.value.por_avaliar || []).forEach((r) => { (m[r.turma] = m[r.turma] || []).push(r); });
        Object.values(m).forEach((l) => l.sort((a, b) => a.catecumeno.localeCompare(b.catecumeno)));
        return m;
      });

      // Vista de impressão: uma página A4 por turma (as turmas do filtro actual, ou só uma), no papel timbrado da paróquia
      function imprimir(so) {
        timbre();  // vai buscando o papel timbrado enquanto o diálogo está aberto
        const nomes = turmasVis.value.map((x) => x.name);
        if (so && !nomes.includes(so)) nomes.unshift(so);
        const dlg = new frappe.ui.Dialog({
          title: so ? __('Imprimir a pauta — {0}', [so]) : __('Imprimir a pauta'),
          fields: [
            { fieldname: 'modelo', fieldtype: 'Select', label: __('Modelo'), reqd: 1, default: 'Vitrine',
              options: [{ value: 'Vitrine', label: __('Para afixar na vitrine (público)') },
                        { value: 'Trabalho', label: __('Lista de trabalho (coordenação)') }]
                .concat(so ? [] : [{ value: 'Resumo', label: __('Lista de turmas (resumo do que falta)') }]) },
            { fieldname: 'turma', fieldtype: 'Select', label: __('Turma'), default: so || '',
              options: [{ value: '', label: __('Todas as turmas do filtro ({0})', [turmasVis.value.length]) }]
                .concat(nomes.map((n) => ({ value: n, label: n }))),
              depends_on: "eval:doc.modelo!='Resumo'" },
            { fieldname: 'timbre', fieldtype: 'Check', label: __('Mostrar o papel timbrado'), default: 1 },
            { fieldname: 'renovacao', fieldtype: 'Check', label: __('Mostrar a renovação'), default: 1,
              depends_on: "eval:doc.modelo!='Resumo'" },
            { fieldname: 'desistentes', fieldtype: 'Check', label: __('Mostrar os desistentes'), default: 1,
              depends_on: "eval:doc.modelo=='Vitrine'" },
            { fieldname: 'encarregado', fieldtype: 'Check', label: __('Mostrar encarregado e contacto'), default: 0,
              depends_on: "eval:doc.modelo=='Trabalho'" },
            { fieldname: 'so_falta', fieldtype: 'Check', label: __('Só os catecúmenos sem resultado'), default: 0,
              depends_on: "eval:doc.modelo=='Trabalho'" },
            { fieldname: 'contactos', fieldtype: 'Check', label: __('Mostrar o contacto dos catequistas'), default: 1,
              depends_on: "eval:doc.modelo=='Resumo'" },
          ],
          primary_action_label: __('Imprimir'),
          primary_action(v) { dlg.hide(); (v.modelo === 'Resumo' ? abrirResumo : abrirFolhas)(v); },
        });
        dlg.show();
      }

      // Papel timbrado "PNSA Assuncao Only" (ou o timbre padrão), pedido uma vez
      let timbrePedido = null;
      function timbre() {
        if (!timbrePedido) {
          timbrePedido = frappe.xcall('portal.catequese.page.pauta.pauta.get_timbre').catch(() => null);
        }
        return timbrePedido;
      }

      // Lista de turmas: uma linha por turma (as do filtro actual), com o que falta marcar
      async function abrirResumo(o) {
        const w = window.open('', '_blank');
        if (!w) { frappe.msgprint(__('O navegador bloqueou a janela de impressão. Permita pop-ups para este site.')); return; }
        w.document.write('<p style="font-family:sans-serif;padding:20px">A preparar a impressão…</p>');

        const e = frappe.utils.escape_html;
        const ls = turmasVis.value;
        if (!ls.length) { w.close(); frappe.msgprint(__('Nenhuma turma com estes filtros.')); return; }
        const cabecalho = !o.timbre ? '' : (await timbre()) || `<div class="timbre-texto">${e('PNSA Assunção')}</div>`;
        const ano = String(d.value.ano);
        const hoje = frappe.datetime.str_to_user(frappe.datetime.get_today());

        // o que está filtrado, para quem lê a folha saber o que está a ver
        const filtro = [fase.value, estado.value ? ESTADOS.find((x) => x.id === estado.value).rotulo : '',
          busca.value.trim() ? `"${busca.value.trim()}"` : ''].filter(Boolean).map(e).join(' · ');

        const catequistas = (x) => [[x.catequista, x.contacto], [x.catequista_adj, x.contacto_adj]]
          .filter(([n]) => n)
          .map(([n, c]) => `${e(n)}${o.contactos && c ? ` <span class="tel">${e(c)}</span>` : ''}`).join('<br>');
        const soma = (k) => ls.reduce((s, x) => s + (+x[k] || 0), 0);
        const tot = { esperados: soma('esperados'), avaliados: soma('avaliados'), falta: soma('falta') };

        const linhas = ls.map((x, i) => `<tr>
          <td class="n">${i + 1}</td>
          <td class="turma">${e(x.name)}</td>
          <td>${catequistas(x) || '<span class="cinza">—</span>'}</td>
          <td class="num">${x.avaliados}<span class="cinza">/${x.esperados}</span></td>
          <td class="num ${x.falta ? (x.avaliados ? 'falta' : 'falta nada') : 'ok'}">${x.falta ? x.falta : '✓'}</td>
        </tr>`).join('');

        w.document.open();
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8">
          <base href="${e(location.origin)}/">
          <title>Pauta ${e(ano)} — turmas</title>
          <style>
            @page { size: A4 portrait; margin: 12mm 10mm; }
            :root { --azul: #1a3a5c; --linha: #e3e6ea; --suave: #f6f7f9; --cinza: #8a919a; }
            * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #1d232b; margin: 0; font-size: 11.5px; }
            .timbre { margin-bottom: 5mm; } .timbre img { max-width: 100%; height: auto; }
            .timbre-texto { text-align: center; font-family: Georgia, serif; font-size: 20px; font-weight: bold; color: var(--azul);
                            border-bottom: 2px solid #c8a84b; padding-bottom: 3mm; }
            .titulo { display: flex; justify-content: space-between; align-items: flex-end; gap: 6mm; margin-bottom: 4mm; }
            .kicker { font-size: 9px; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; color: #8a6d1f; }
            h1 { font-size: 19px; margin: 1mm 0 0; color: var(--azul); }
            .filtro { font-size: 11px; color: var(--cinza); margin-top: 1mm; }
            .resumo { text-align: right; font-size: 11px; color: var(--cinza); white-space: nowrap; }
            .resumo b { font-size: 17px; color: var(--azul); }
            table { width: 100%; border-collapse: collapse; }
            thead { display: table-header-group; }   /* o cabeçalho repete-se em cada página */
            tr { page-break-inside: avoid; break-inside: avoid; }
            th { font-size: 8.5px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--azul);
                 text-align: left; padding: 0 6px 5px; border-bottom: 2px solid var(--azul); }
            td { padding: 5px 6px; border-bottom: 1px solid var(--linha); vertical-align: top; line-height: 1.3; }
            tbody tr:nth-child(even) td { background: var(--suave); }
            tfoot td { border-top: 2px solid var(--azul); border-bottom: 0; font-weight: 700; background: none !important; }
            th.num, td.num { text-align: center; white-space: nowrap; }
            td.n { color: var(--cinza); text-align: right; width: 2.2em; }
            td.turma { font-weight: 600; }
            .tel { color: var(--cinza); font-size: 10.5px; white-space: nowrap; }
            .cinza { color: var(--cinza); font-weight: 400; }
            td.falta { font-weight: 700; color: #9a5b12; }
            td.falta.nada { color: #9b3b3b; }
            td.ok { color: #3f8f5a; font-weight: 700; }
            .rodape { margin-top: 4mm; font-size: 9.5px; color: var(--cinza); }
            @media screen { body { max-width: 190mm; margin: 10mm auto; } }
          </style></head><body>
          ${cabecalho ? `<header class="timbre">${cabecalho}</header>` : ''}
          <div class="titulo">
            <div>
              <div class="kicker">Pauta · Ano lectivo ${e(ano)}</div>
              <h1>Ponto da situação por turma</h1>
              ${filtro ? `<div class="filtro">Filtro: ${filtro}</div>` : ''}
            </div>
            <div class="resumo"><b>${tot.avaliados}</b> / ${tot.esperados} avaliados<br>faltam <b>${tot.falta}</b> em ${ls.length} turma(s)</div>
          </div>
          <table>
            <thead><tr><th></th><th>Turma</th><th>Catequistas</th><th class="num">Avaliados</th><th class="num">Faltam</th></tr></thead>
            <tbody>${linhas}</tbody>
            <tfoot><tr><td></td><td>Total</td><td></td>
              <td class="num">${tot.avaliados}<span class="cinza">/${tot.esperados}</span></td><td class="num">${tot.falta}</td></tr></tfoot>
          </table>
          <p class="rodape">Impresso em ${e(hoje)}</p>
          <script>window.onload = function () { window.print(); };<\/script>
          </body></html>`);
        w.document.close();
      }

      async function abrirFolhas(o) {
        // A janela abre já (ainda no clique), senão o navegador bloqueia-a; o conteúdo vem depois do timbre
        const w = window.open('', '_blank');
        if (!w) { frappe.msgprint(__('O navegador bloqueou a janela de impressão. Permita pop-ups para este site.')); return; }
        w.document.write('<p style="font-family:sans-serif;padding:20px">A preparar a impressão…</p>');

        const e = frappe.utils.escape_html;
        const vitrine = o.modelo === 'Vitrine';
        const larga = !vitrine && o.encarregado;
        const ano = String(d.value.ano);
        const cabecalho = !o.timbre ? ''
          : (await timbre()) || `<div class="timbre-texto">${e('PNSA Assunção')}</div>`;

        const cols = [['n', 'Nº'], ['nome', 'Catecúmeno'], ['res', 'Resultado']]
          .concat(o.renovacao ? [['renov', 'Renov.']] : [], larga ? [['enc', 'Encarregado'], ['tel', 'Contacto']] : []);
        const renov = (v, pauta) => (v === 'Sim' ? '<span class="sim">✓</span>' : v === 'Isento' ? '<span class="isento">isento</span>'
          : pauta === 'Desistente' ? '' : '<span class="nao">–</span>');
        const CLASSE = { Transita: 't', Permanece: 'p', Desistente: 'd' };
        const resultado = (v) => (v ? `<span class="r-${CLASSE[v]}">${e(v)}</span>` : '<span class="r-falta"></span>');  // linha em branco para escrever à mão

        const tabela = (ls, inicio) => `<table>
          <colgroup>${cols.map(([c]) => `<col class="c-${c}">`).join('')}</colgroup>
          <thead><tr>${cols.map(([c, t]) => `<th class="${c}">${t}</th>`).join('')}</tr></thead>
          <tbody>${ls.map((r, i) => `<tr>
            <td class="n">${inicio + i + 1}</td>
            <td class="nome">${e(r.catecumeno)}</td>
            <td class="res">${resultado(r.pre_avaliacao)}</td>
            ${o.renovacao ? `<td class="renov">${renov(r.renovacao, r.pre_avaliacao)}</td>` : ''}
            ${larga ? `<td class="enc">${e(r.encarregado || '')}</td><td class="tel">${e(r.contacto || '')}</td>` : ''}
          </tr>`).join('')}</tbody></table>`;

        const turmas = o.turma ? (d.value.turmas || []).filter((x) => x.name === o.turma) : turmasVis.value;
        const paginas = turmas.map((x) => {
          const ls = (alunos.value[x.name] || []).filter((r) => (vitrine
            ? o.desistentes || r.pre_avaliacao !== 'Desistente'
            : !o.so_falta || !r.pre_avaliacao));
          if (!ls.length) return '';
          const meio = Math.ceil(ls.length / 2);
          const meta = (rotulo, valor) => (valor ? `<div><span>${rotulo}</span>${valor}</div>` : '');
          return `<section class="pagina" data-n="${ls.length}" data-larga="${larga ? 1 : 0}">
            ${cabecalho ? `<header class="timbre">${cabecalho}</header>` : ''}
            <div class="turma">
              <div class="kicker">Pauta · Ano lectivo ${e(ano)}</div>
              <h1>${e(x.name)}</h1>
              <div class="meta">
                ${meta(x.catequista_adj ? 'Catequistas' : 'Catequista', [x.catequista, x.catequista_adj].filter(Boolean).map(e).join(' e '))}
                ${meta('Horário', [x.dia, x.hora, x.local].filter(Boolean).map(e).join(' · '))}
              </div>
            </div>
            <div class="corpo">
              <div class="um">${tabela(ls, 0)}</div>
              <div class="duas">${tabela(ls.slice(0, meio), 0)}${ls.length > 1 ? tabela(ls.slice(meio), meio) : ''}</div>
            </div>
          </section>`;
        }).filter(Boolean);
        if (!paginas.length) { w.close(); frappe.msgprint(__('Nada para imprimir com estas opções.')); return; }

        // Cores do timbre da paróquia: azul-marinho e dourado
        w.document.open();
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8">
          <base href="${e(location.origin)}/">
          <title>Pauta ${e(ano)}${o.turma ? ` — ${e(o.turma)}` : ''}</title>
          <style>
            @page { size: A4 portrait; margin: 10mm; }
            :root { --azul: #1a3a5c; --ouro: #c8a84b; --ouro-esc: #8a6d1f; --linha: #e3e6ea; --suave: #f6f7f9; --cinza: #8a919a; }
            * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #1d232b; margin: 0; }
            .pagina { height: 276mm; display: flex; flex-direction: column; page-break-after: always; break-after: page; }
            .pagina:last-child { page-break-after: auto; break-after: auto; }
            .timbre { margin-bottom: 5mm; }
            .timbre img { max-width: 100%; height: auto; }
            .timbre-texto { text-align: center; font-family: Georgia, serif; font-size: 20px; font-weight: bold; color: var(--azul);
                            border-bottom: 2px solid var(--ouro); padding-bottom: 3mm; }

            .turma { border-left: 1.2mm solid var(--ouro); padding: 1mm 0 1mm 4mm; margin-bottom: 5mm; }
            .kicker { font-size: 9.5px; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; color: var(--ouro-esc); }
            .turma h1 { font-size: 22px; line-height: 1.15; margin: 1mm 0 0; color: var(--azul); }
            .meta { display: flex; flex-wrap: wrap; gap: 1mm 7mm; margin-top: 2.5mm; font-size: 12.5px; }
            .meta span { display: block; font-size: 8.5px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--cinza); }

            .corpo { flex: 1; min-height: 0; overflow: hidden; font-size: 13px; }
            .duas { display: none; gap: 6mm; align-items: flex-start; }
            .duas table { flex: 1; min-width: 0; }
            table { width: 100%; border-collapse: collapse; table-layout: fixed; }
            th { font-size: 0.72em; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--azul);
                 text-align: left; padding: 0 0.5em 0.6em; border-bottom: 2px solid var(--azul); }
            td { padding: 0.42em 0.5em; border-bottom: 1px solid var(--linha); vertical-align: top; line-height: 1.25; }
            tbody tr:nth-child(even) td { background: var(--suave); }
            th.n, td.n { text-align: right; padding-right: 0.9em; }
            td.n { color: var(--cinza); font-variant-numeric: tabular-nums; font-size: 0.85em; padding-top: 0.55em; }
            td.nome { font-weight: 500; }
            th.res, td.res, th.renov, td.renov { text-align: center; }
            col.c-n { width: 2.8em; } col.c-res { width: 7.6em; } col.c-renov { width: 4.6em; }
            col.c-enc { width: 30%; } col.c-tel { width: 7.5em; }
            .nome, .enc { overflow-wrap: anywhere; }
            .r-t { font-weight: 700; color: #3f8f5a; }
            .r-p { font-weight: 700; color: var(--ouro-esc); }
            .r-d { color: var(--cinza); }
            .r-falta { display: inline-block; width: 85%; height: 1.1em; vertical-align: bottom; border-bottom: 1px solid #555; }
            .sim { color: var(--azul); font-weight: 700; } .nao, .isento { color: var(--cinza); }
            .isento { font-size: 0.85em; }
            @media screen {
              body { background: #ddd; padding: 10mm 0; }
              .pagina { width: 190mm; margin: 0 auto 20mm; background: #fff; box-shadow: 0 0 0 10mm #fff, 0 2px 14px 10mm rgba(0,0,0,.15); }
            }
          </style></head><body>
          ${paginas.join('')}
          <script>
            // Cada turma numa página: a maior letra que couber, numa coluna ou em duas
            function caber(p) {
              var corpo = p.querySelector('.corpo'), um = p.querySelector('.um'), duas = p.querySelector('.duas');
              var n = +p.dataset.n, larga = p.dataset.larga === '1';
              function tentar(modo, max, min) {
                um.style.display = modo === 'um' ? 'block' : 'none';
                duas.style.display = modo === 'duas' ? 'flex' : 'none';
                for (var px = max; px >= min; px -= 0.5) {
                  corpo.style.fontSize = px + 'px';
                  if (corpo.scrollHeight <= corpo.clientHeight + 1) return true;
                }
                return false;
              }
              var ok = larga
                ? tentar('um', 13, 8) || tentar('duas', 10, 7)
                : (n <= 18 && tentar('um', 14, 11)) || tentar('duas', 13, 7) || tentar('um', 10, 7);
              if (!ok) { tentar('duas', 7, 7); corpo.style.overflow = 'visible'; }  // nunca esconder nomes
            }
            window.onload = function () {
              Array.prototype.forEach.call(document.querySelectorAll('.pagina'), caber);
              window.print();
            };
          <\/script>
          </body></html>`);
        w.document.close();
      }

      // Link de WhatsApp para o catequista com a lista dos que faltam
      function waLembrar(x) {
        const d9 = String(x.contacto || x.contacto_adj || '').replace(/\D/g, '');
        if (!d9) return null;
        const num = d9.length === 9 ? '258' + d9 : d9;
        const faltam = (d.value.por_avaliar || []).filter((r) => r.turma === x.name).map((r) => '• ' + r.catecumeno);
        const texto = `Olá${x.catequista ? ' ' + x.catequista : ''}, falta marcar a pauta (Transita / Permanece / Desistente) `
          + `de ${x.falta} catecúmeno(s) da turma ${x.name}:\n${faltam.join('\n')}\nObrigado!`;
        return `https://wa.me/${num}?text=${encodeURIComponent(texto)}`;
      }

      // Excel (.xlsx): a página junta as linhas (com os filtros) e o servidor faz o ficheiro
      function exportar() {
        let linhas;
        if (vista.value === 'turmas') {
          linhas = [['Turma', 'Fase', 'Catequista', 'Contacto', 'Esperados', 'Avaliados', 'Faltam', 'Transita', 'Permanece', 'Desistente', 'Apuramento']]
            .concat(turmasVis.value.map((x) => [x.name, x.fase, x.catequista, x.contacto, x.esperados, x.avaliados, x.falta,
              x.Transita, x.Permanece, x.Desistente, x.apuramento]));
        } else {
          linhas = [['Catecúmeno', 'Turma', 'Fase', 'Catequista', 'Resultado', 'Encarregado', 'Contacto']]
            .concat(linhasVis.value.map((r) => [r.catecumeno, r.turma, r.fase, r.catequista, r.pre_avaliacao, r.encarregado, r.contacto]));
        }
        const nomes = { turmas: 'turmas', por: 'por-avaliar', aval: 'avaliados' };
        open_url_post('/api/method/portal.catequese.page.pauta.pauta.exportar_xlsx', {
          linhas: JSON.stringify(linhas.map((l) => l.map((v) => (v == null ? '' : v)))),
          nome: `pauta-${d.value.ano}-${nomes[vista.value] || vista.value}`,
          csrf_token: frappe.csrf_token,
        });
      }

      const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
      const dia = (x) => (x ? frappe.datetime.str_to_user(String(x).split(' ')[0]) : '—');
      const tel = (n) => (window.cq ? window.cq.telefone(n) : frappe.utils.escape_html(n));
      const classe = (r) => ({ Transita: 't', Permanece: 'p', Desistente: 'd' }[r] || '');
      // Motivo ao passar o rato: porque permanece (ou porque desistiu)
      const motivo = (r) => (r.pre_avaliacao === 'Permanece' ? r.motivo_permanencia
        : r.pre_avaliacao === 'Desistente' ? r.motivo_desistencia : '') || '';
      // Texto ao passar o rato: o motivo, ou um aviso de que o catequista não o indicou
      const dica = (r) => motivo(r) ? 'Motivo: ' + motivo(r)
        : ['Permanece', 'Desistente'].includes(r.pre_avaliacao) ? 'Sem motivo indicado' : '';

      return { d, ano, loading, vista, busca, fase, turma, resultado, estado, ESTADOS, contarEstado, carregar, t, turmasVis, linhasVis,
               waLembrar, exportar, pct, dia, tel, classe, motivo, dica, abertas, aberta, alternar, alunos, achado, imprimir };
    },
  });
}
