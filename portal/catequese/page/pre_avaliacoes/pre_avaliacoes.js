/* global frappe, Vue */
// Pré-avaliações — o resultado (Transita/Permanece/Desistente) que cada catequista já marcou (Vue 3 CDN, sem build)

frappe.pages['pre-avaliacoes'].on_page_load = function (wrapper) {
  frappe.ui.make_app_page({ parent: wrapper, title: __('Pré-avaliações'), single_column: true });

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

frappe.pages['pre-avaliacoes'].on_page_show = function (wrapper) {
  if (wrapper.paApp && wrapper.paApp.carregar) wrapper.paApp.carregar();
};

function createPreAvaliacoesApp() {
  const { createApp, ref, computed, onMounted } = Vue;
  const API = 'portal.catequese.page.pre_avaliacoes.pre_avaliacoes.';

  return createApp({
    template: `
<div id="pa-app">
  <div class="pa-head">
    <div>
      <h1>📝 Pré-avaliações</h1>
      <p class="pa-muted">O resultado que cada catequista marcou na turma (Transita, Permanece, Desistente). É o que o Apuramento usa.</p>
    </div>
    <div class="pa-head-accoes">
      <select class="pa-select" v-model="ano" @change="carregar">
        <option v-for="a in d.anos || []" :key="a" :value="a">{{ a }}</option>
      </select>
      <button class="pa-btn" @click="imprimir" :disabled="!d.turmas">🖨 Imprimir</button>
      <button class="pa-btn" @click="exportar">⬇ Excel (CSV)</button>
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
      <label v-if="vista === 'turmas'" class="pa-check"><input type="checkbox" v-model="soIncompletas"> só por completar</label>
    </div>

    <!-- Por turma (clicar na linha abre a lista dos catecúmenos) -->
    <section v-if="vista === 'turmas'" class="pa-card">
      <div v-if="!turmasVis.length" class="pa-vazio">{{ soIncompletas ? 'Todas as turmas estão completas. 🎉' : 'Nenhuma turma com catecúmenos neste ano.' }}</div>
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
                  <a v-if="x.apuramento" class="pa-chip ok" :href="'/app/apuramento-de-turmas/' + encodeURIComponent(x.apuramento)">apurada</a>
                  <span v-else-if="!x.falta" class="pa-chip ok">completa</span>
                  <a v-else-if="waLembrar(x)" class="pa-btn pa-btn-ouro" :href="waLembrar(x)" target="_blank"
                     title="Mensagem de WhatsApp ao catequista com a lista do que falta">📲 Lembrar</a>
                </td>
              </tr>
              <tr v-if="aberta(x.name)" class="pa-detalhe">
                <td colspan="6">
                  <ol class="pa-alunos">
                    <li v-for="r in alunos[x.name] || []" :key="r.linha" :class="{ falta: !r.pre_avaliacao }">
                      <a :href="'/app/catecumeno/' + encodeURIComponent(r.catecumeno)">{{ r.catecumeno }}</a>
                      <span class="pa-alunos-res">
                        <span v-if="r.pre_avaliacao" class="pa-chip" :class="classe(r.pre_avaliacao)">{{ r.pre_avaliacao }}</span>
                        <span v-else class="pa-chip falta">sem resultado</span>
                        <span v-if="r.renovacao" class="pa-chip" :title="'Renovação: ' + r.renovacao">renov. {{ r.renovacao }}</span>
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
            <td v-if="vista === 'aval'" data-l="Resultado"><span class="pa-chip" :class="classe(r.pre_avaliacao)">{{ r.pre_avaliacao }}</span>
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
      const soIncompletas = ref(false);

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
      const q = () => busca.value.trim().toLowerCase();
      const tem = (vals) => !q() || vals.some((v) => (v || '').toLowerCase().includes(q()));
      const turmasVis = computed(() => (d.value.turmas || []).filter((x) =>
        (!fase.value || x.fase === fase.value) && (!soIncompletas.value || x.falta)
        && tem([x.name, x.fase, x.catequista, x.catequista_adj])));
      const linhasVis = computed(() => ((vista.value === 'por' ? d.value.por_avaliar : d.value.avaliados) || [])
        .filter((r) => (!fase.value || r.fase === fase.value) && (!turma.value || r.turma === turma.value)
          && (!resultado.value || vista.value !== 'aval' || r.pre_avaliacao === resultado.value)
          && tem([r.catecumeno, r.turma, r.catequista, r.encarregado])));

      // Turmas abertas (lista dos catecúmenos por baixo da linha)
      const abertas = ref([]);
      const aberta = (n) => abertas.value.includes(n);
      function alternar(n, ev) {
        if (ev && ev.target.closest('a, button, input, select')) return;  // links e botões da linha
        abertas.value = aberta(n) ? abertas.value.filter((x) => x !== n) : abertas.value.concat(n);
      }
      // Todos os catecúmenos que contam, por turma (com e sem resultado), por ordem alfabética
      const alunos = computed(() => {
        const m = {};
        (d.value.avaliados || []).concat(d.value.por_avaliar || []).forEach((r) => { (m[r.turma] = m[r.turma] || []).push(r); });
        Object.values(m).forEach((l) => l.sort((a, b) => a.catecumeno.localeCompare(b.catecumeno)));
        return m;
      });

      // Vista de impressão: uma página por turma (as turmas do filtro actual)
      function imprimir() {
        const dlg = new frappe.ui.Dialog({
          title: __('Imprimir pré-avaliações'),
          fields: [
            { fieldname: 'modelo', fieldtype: 'Select', label: __('Modelo'), reqd: 1, default: 'Vitrine',
              options: [{ value: 'Vitrine', label: __('Para afixar na vitrine (público)') },
                        { value: 'Trabalho', label: __('Lista de trabalho (coordenação)') }] },
            { fieldname: 'renovacao', fieldtype: 'Check', label: __('Mostrar a renovação'), default: 0 },
            { fieldname: 'desistentes', fieldtype: 'Check', label: __('Mostrar os desistentes'), default: 0,
              depends_on: "eval:doc.modelo=='Vitrine'",
              description: __('Desmarcado: os desistentes não aparecem na folha pública.') },
            { fieldname: 'encarregado', fieldtype: 'Check', label: __('Mostrar encarregado e contacto'), default: 0,
              depends_on: "eval:doc.modelo=='Trabalho'" },
            { fieldname: 'so_falta', fieldtype: 'Check', label: __('Só os catecúmenos sem resultado'), default: 0,
              depends_on: "eval:doc.modelo=='Trabalho'" },
            { fieldname: 'info', fieldtype: 'HTML', options: `<p class="text-muted small">${
              __('Uma página A4 por turma ({0} turma(s) da lista actual: use a procura, a fase e "só por completar" para escolher). A letra ajusta-se e as turmas grandes passam a duas colunas para caberem numa página. A folha da vitrine não mostra contactos.', [turmasVis.value.length])}</p>` },
          ],
          primary_action_label: __('Imprimir'),
          primary_action(v) { dlg.hide(); (v.modelo === 'Vitrine' ? abrirVitrine : abrirImpressao)(v); },
        });
        dlg.show();
      }

      // Uma turma = uma página A4 vertical. Linhas que cabem numa coluna para cada tamanho de letra: [px, linhas]
      const LINHAS_POR_COLUNA = [[12, 38], [11, 44], [10, 50], [9, 58], [8, 64]];
      const CABECALHO = 'PNSA Assunção';

      function abrirImpressao(o) {
        const e = frappe.utils.escape_html;
        const larga = o.encarregado;  // com encarregado/contacto as colunas ficam largas
        const cols = ['#', 'Catecúmeno', 'Resultado'].concat(o.renovacao ? ['Renov.'] : [], larga ? ['Encarregado', 'Contacto'] : []);
        const hoje = frappe.datetime.str_to_user(frappe.datetime.get_today());

        // 1 coluna com a maior letra que couber; senão 2 colunas; em último caso letra 7px
        function arrumar(n) {
          for (const [px, max] of LINHAS_POR_COLUNA) if (n <= max) return { colunas: 1, px };
          for (const [px, max] of LINHAS_POR_COLUNA) if (Math.ceil(n / 2) <= max) return { colunas: 2, px: larga ? Math.min(px, 9) : px };
          return { colunas: 2, px: 7 };
        }

        const tabela = (ls, inicio) => `<table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
          ls.map((r, i) => `<tr>
            <td class="n">${inicio + i + 1}</td><td class="nome">${e(r.catecumeno)}</td>
            <td class="${r.pre_avaliacao ? 'res ' + classe(r.pre_avaliacao) : 'vazio'}">${e(r.pre_avaliacao || '')}</td>
            ${o.renovacao ? `<td>${e(r.renovacao || '')}</td>` : ''}
            ${larga ? `<td class="enc">${e(r.encarregado || '')}</td><td>${e(r.contacto || '')}</td>` : ''}</tr>`).join('')
        }</tbody></table>`;

        const paginas = turmasVis.value.map((x) => {
          const ls = (alunos.value[x.name] || []).filter((r) => !o.so_falta || !r.pre_avaliacao);
          if (!ls.length) return '';
          const a = arrumar(ls.length);
          const meio = Math.ceil(ls.length / a.colunas);
          const corpo = a.colunas === 1 ? tabela(ls, 0)
            : `<div class="duas">${tabela(ls.slice(0, meio), 0)}${tabela(ls.slice(meio), meio)}</div>`;
          return `<section class="pagina" style="font-size:${a.px}px">
            <header class="timbre">
              <div class="timbre-nome">${e(CABECALHO)}</div>
              <div class="timbre-doc">Catequese · Pré-avaliações ${e(String(d.value.ano))}<br><span>impresso em ${e(hoje)}</span></div>
            </header>
            <div class="turma">
              <h2>${e(x.name)}</h2>
              <p>${e(x.fase || '')} · Catequista: ${e(x.catequista || '—')}${x.catequista_adj ? ' / ' + e(x.catequista_adj) : ''}
                · Avaliados ${x.avaliados}/${x.esperados} · Transitam ${x.Transita} · Permanecem ${x.Permanece} · Desistentes ${x.Desistente}</p>
            </div>
            ${corpo}
          </section>`;
        }).filter(Boolean);
        if (!paginas.length) { frappe.msgprint(__('Nada para imprimir com estas opções.')); return; }

        const w = window.open('', '_blank');
        if (!w) { frappe.msgprint(__('O navegador bloqueou a janela de impressão. Permita pop-ups para este site.')); return; }
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8">
          <title>Pré-avaliações ${e(String(d.value.ano))}</title>
          <style>
            @page { size: A4 portrait; margin: 10mm; }
            * { box-sizing: border-box; }
            body { font-family: -apple-system, "Segoe UI", Arial, sans-serif; color: #111; margin: 0; }
            .pagina { page-break-after: always; break-after: page; }
            .pagina:last-child { page-break-after: auto; break-after: auto; }
            .timbre { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px;
                      border-bottom: 2px solid #b8882e; padding-bottom: 6px; margin-bottom: 8px; }
            .timbre-nome { font-size: 20px; font-weight: 800; letter-spacing: 0.02em; color: #8a6418; }
            .timbre-doc { font-size: 10px; text-align: right; color: #444; line-height: 1.35; }
            .timbre-doc span { color: #777; }
            .turma { margin-bottom: 6px; }
            .turma h2 { font-size: 15px; margin: 0; }
            .turma p { font-size: 10px; color: #444; margin: 1px 0 0; }
            .duas { display: flex; gap: 4mm; align-items: flex-start; }
            .duas table { flex: 1; min-width: 0; }
            table { width: 100%; border-collapse: collapse; table-layout: fixed; }
            th, td { border: 1px solid #bbb; padding: 0.15em 0.4em; text-align: left; line-height: 1.25;
                     white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            th { background: #f3f3f3; font-size: 0.85em; text-transform: uppercase; }
            th:first-child { width: 2.6em; }
            td.n { text-align: right; color: #666; }
            th:nth-child(3) { width: 6.6em; }
            ${o.renovacao ? 'th:nth-child(4) { width: 4.2em; }' : ''}
            ${larga ? `th:nth-child(${o.renovacao ? 5 : 4}) { width: 30%; } th:last-child { width: 7.5em; }` : ''}
            td.vazio { background: #fff3e0; }
            td.res.d { color: #b91c1c; } td.res.p { color: #1d4ed8; }
            th, td.vazio { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            @media screen {
              body { background: #e5e5e5; padding: 10mm 0; }
              .pagina { background: #fff; width: 210mm; min-height: 297mm; padding: 10mm; margin: 0 auto 10mm; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
            }
          </style></head><body>
          ${paginas.join('')}
          <script>window.onload = function () { window.print(); };<\/script>
          </body></html>`);
        w.document.close();
      }

      // ── Folha para a vitrine: pública, legível à distância, sem contactos ──
      // Área útil da lista numa A4 vertical (mm), depois do timbre, do cabeçalho da turma, da legenda e do rodapé.
      const VITRINE_ALTURA_LISTA = 170;
      const VITRINE_ALTURA_LINHA = (px) => px * 1.78 * 0.2646 + 0.3;  // linha + espaçamento + traço, de px para mm

      function abrirVitrine(o) {
        const e = frappe.utils.escape_html;
        const hoje = frappe.datetime.str_to_user(frappe.datetime.get_today());
        const ano = String(d.value.ano);
        const anoSeg = /^\d+$/.test(ano) ? String(+ano + 1) : '';
        const ROTULO = { Transita: 'Transita', Permanece: 'Permanece', Desistente: 'Desistente' };

        // A maior letra que couber: 1 coluna (até 20px) ou 2 colunas (até 15px, nomes mais estreitos)
        function arrumar(n) {
          const cabe = (px, cols) => Math.ceil(n / cols) <= Math.floor(VITRINE_ALTURA_LISTA / VITRINE_ALTURA_LINHA(px));
          const opcoes = [];
          for (let px = 20; px >= 9; px--) if (cabe(px, 1)) { opcoes.push({ colunas: 1, px }); break; }
          for (let px = 15; px >= 8; px--) if (cabe(px, 2)) { opcoes.push({ colunas: 2, px }); break; }
          opcoes.sort((a, b) => b.px - a.px || a.colunas - b.colunas);
          return opcoes[0] || { colunas: 2, px: 8 };
        }

        const lista = (ls, inicio) => `<ol class="v-lista">${ls.map((r, i) => {
          const res = r.pre_avaliacao;
          return `<li><span class="v-n">${inicio + i + 1}</span><span class="v-nome">${e(r.catecumeno)}</span>
            ${o.renovacao && r.renovacao ? `<span class="v-renov ${r.renovacao === 'Não' ? 'nao' : ''}">${r.renovacao === 'Não' ? 'não renovou' : 'renovou'}</span>` : ''}
            <span class="v-res ${res ? classe(res) : 'falta'}">${res ? ROTULO[res] : 'a confirmar'}</span></li>`;
        }).join('')}</ol>`;

        const paginas = turmasVis.value.map((x) => {
          const ls = (alunos.value[x.name] || []).filter((r) => o.desistentes || r.pre_avaliacao !== 'Desistente');
          if (!ls.length) return '';
          const a = arrumar(ls.length);
          const meio = Math.ceil(ls.length / a.colunas);
          const corpo = a.colunas === 1 ? lista(ls, 0)
            : `<div class="v-duas">${lista(ls.slice(0, meio), 0)}${lista(ls.slice(meio), meio)}</div>`;
          const horario = [x.dia, x.hora, x.local].filter(Boolean).map(e).join(' · ');
          const catequistas = [x.catequista, x.catequista_adj].filter(Boolean).map(e).join(' e ');
          const legenda = [
            `<span class="v-res t">Transita</span> passa para ${x.fase_transita ? '<b>' + e(x.fase_transita) + '</b>' : 'a fase seguinte'}${anoSeg ? ' em ' + anoSeg : ''}`,
            `<span class="v-res p">Permanece</span> continua ${x.fase_permanece && x.fase_permanece !== x.fase ? 'em <b>' + e(x.fase_permanece) + '</b>' : 'na mesma fase'}${anoSeg ? ' em ' + anoSeg : ''}`,
            (alunos.value[x.name] || []).some((r) => !r.pre_avaliacao) ? '<span class="v-res falta">a confirmar</span> resultado ainda por indicar' : '',
          ].filter(Boolean).join('<i></i>');
          return `<section class="v-pagina" style="--px:${a.px}px">
            <header class="v-timbre">
              <div class="v-cruz">✝</div>
              <div class="v-paroquia">${e(CABECALHO)}</div>
              <div class="v-sub">Catequese · Ano ${e(ano)}</div>
            </header>
            <div class="v-turma">
              <div class="v-fase">${e(x.fase || '')}</div>
              <h1>${e(x.name)}</h1>
              ${catequistas ? `<div class="v-info">Catequista${x.catequista_adj ? 's' : ''}: <b>${catequistas}</b></div>` : ''}
              ${horario ? `<div class="v-info">${horario}</div>` : ''}
            </div>
            <div class="v-titulo">Resultados do ano · ${ls.length} catecúmeno${ls.length === 1 ? '' : 's'}</div>
            <div class="v-corpo">${corpo}</div>
            <div class="v-legenda">${legenda}</div>
            <footer class="v-rodape">Dúvidas? Fale com o catequista da turma ou com a coordenação da catequese. · Afixado em ${e(hoje)}</footer>
          </section>`;
        }).filter(Boolean);
        if (!paginas.length) { frappe.msgprint(__('Nada para imprimir com estas opções.')); return; }

        const w = window.open('', '_blank');
        if (!w) { frappe.msgprint(__('O navegador bloqueou a janela de impressão. Permita pop-ups para este site.')); return; }
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8">
          <title>Resultados da catequese ${e(ano)}</title>
          <style>
            @page { size: A4 portrait; margin: 10mm; }
            * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            body { font-family: "Segoe UI", -apple-system, Arial, sans-serif; color: #1a1a1a; margin: 0; }
            .v-pagina { height: 277mm; display: flex; flex-direction: column;
                        border: 1.5mm solid #b8882e; border-radius: 4mm; padding: 7mm 9mm 5mm;
                        page-break-after: always; break-after: page; }
            .v-pagina:last-child { page-break-after: auto; break-after: auto; }
            .v-timbre { text-align: center; padding-bottom: 3mm; border-bottom: 0.6mm solid #e3cd94; }
            .v-cruz { color: #b8882e; font-size: 18px; line-height: 1; }
            .v-paroquia { font-family: Georgia, "Times New Roman", serif; font-size: 30px; font-weight: 700; color: #6f4f12; letter-spacing: 0.03em; }
            .v-sub { font-size: 12px; text-transform: uppercase; letter-spacing: 0.22em; color: #8a6418; margin-top: 1mm; }
            .v-turma { text-align: center; padding: 4mm 0 3mm; }
            .v-fase { display: inline-block; background: #b8882e; color: #fff; font-weight: 700; font-size: 13px;
                      text-transform: uppercase; letter-spacing: 0.12em; padding: 1mm 4mm; border-radius: 10mm; }
            .v-turma h1 { font-size: 34px; margin: 2mm 0 1mm; line-height: 1.1; }
            .v-info { font-size: 14px; color: #444; }
            .v-titulo { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.14em; color: #8a6418;
                        border-bottom: 0.4mm solid #e3cd94; padding-bottom: 1.5mm; margin-bottom: 2mm; }
            .v-corpo { flex: 1; min-height: 0; font-size: var(--px); }
            .v-duas { display: flex; gap: 7mm; }
            .v-duas .v-lista { flex: 1; min-width: 0; }
            .v-lista { margin: 0; padding: 0; list-style: none; }
            .v-lista li { display: flex; align-items: center; gap: 0.5em; line-height: 1.3; padding: 0.24em 0;
                          border-bottom: 0.3mm dotted #d6c08a; }
            .v-n { flex-shrink: 0; width: 1.9em; text-align: right; color: #8a6418; font-weight: 700; font-size: 0.8em; }
            .v-nome { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
            .v-res { flex-shrink: 0; display: inline-block; font-size: 0.72em; font-weight: 800; text-transform: uppercase;
                     letter-spacing: 0.05em; padding: 0.15em 0.6em; border-radius: 1em; border: 0.3mm solid; min-width: 7.6em; text-align: center; }
            .v-res.t { color: #166534; background: #dcfce7; border-color: #86efac; }
            .v-res.p { color: #1e40af; background: #dbeafe; border-color: #93c5fd; }
            .v-res.d { color: #6b7280; background: #f3f4f6; border-color: #d1d5db; }
            .v-res.falta { color: #9a3412; background: #fff7ed; border-color: #fdba74; }
            .v-renov { flex-shrink: 0; font-size: 0.66em; color: #166534; border: 0.3mm solid #86efac; border-radius: 1em; padding: 0.1em 0.5em; }
            .v-renov.nao { color: #9a3412; border-color: #fdba74; }
            .v-legenda { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 2mm 0; font-size: 11px; color: #333;
                         border-top: 0.4mm solid #e3cd94; padding-top: 2.5mm; margin-top: 2mm; }
            .v-legenda i { display: inline-block; width: 6mm; }
            .v-legenda .v-res { font-size: 9px; min-width: 0; margin-right: 1.5mm; }
            .v-rodape { text-align: center; font-size: 9.5px; color: #777; margin-top: 2mm; }
            @media screen {
              body { background: #d9d9d9; padding: 10mm 0; }
              .v-pagina { width: 190mm; margin: 0 auto 10mm; background: #fff; box-shadow: 0 0 0 10mm #fff, 0 2px 14px 10mm rgba(0,0,0,.12); }
            }
          </style></head><body>
          ${paginas.join('')}
          <script>window.onload = function () { window.print(); };<\/script>
          </body></html>`);
        w.document.close();
      }

      // Link de WhatsApp para o catequista com a lista dos que faltam
      function waLembrar(x) {
        const d9 = String(x.contacto || x.contacto_adj || '').replace(/\D/g, '');
        if (!d9) return null;
        const num = d9.length === 9 ? '258' + d9 : d9;
        const faltam = (d.value.por_avaliar || []).filter((r) => r.turma === x.name).map((r) => '• ' + r.catecumeno);
        const texto = `Olá${x.catequista ? ' ' + x.catequista : ''}, falta marcar a pré-avaliação (Transita / Permanece / Desistente) `
          + `de ${x.falta} catecúmeno(s) da turma ${x.name}:\n${faltam.join('\n')}\nObrigado!`;
        return `https://wa.me/${num}?text=${encodeURIComponent(texto)}`;
      }

      function exportar() {
        const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        let linhas;
        if (vista.value === 'turmas') {
          linhas = [['Turma', 'Fase', 'Catequista', 'Contacto', 'Esperados', 'Avaliados', 'Faltam', 'Transita', 'Permanece', 'Desistente', 'Apuramento']]
            .concat(turmasVis.value.map((x) => [x.name, x.fase, x.catequista, x.contacto, x.esperados, x.avaliados, x.falta,
              x.Transita, x.Permanece, x.Desistente, x.apuramento]));
        } else {
          linhas = [['Catecúmeno', 'Turma', 'Fase', 'Catequista', 'Resultado', 'Encarregado', 'Contacto']]
            .concat(linhasVis.value.map((r) => [r.catecumeno, r.turma, r.fase, r.catequista, r.pre_avaliacao, r.encarregado, r.contacto]));
        }
        const csv = '﻿' + linhas.map((l) => l.map(esc).join(';')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        a.download = `pre-avaliacoes-${d.value.ano}-${vista.value}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }

      const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
      const dia = (x) => (x ? frappe.datetime.str_to_user(String(x).split(' ')[0]) : '—');
      const tel = (n) => (window.cq ? window.cq.telefone(n) : frappe.utils.escape_html(n));
      const classe = (r) => ({ Transita: 't', Permanece: 'p', Desistente: 'd' }[r] || '');

      return { d, ano, loading, vista, busca, fase, turma, resultado, soIncompletas, carregar, t, turmasVis, linhasVis,
               waLembrar, exportar, pct, dia, tel, classe, abertas, aberta, alternar, alunos, imprimir };
    },
  });
}
