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

      // Vista de impressão: uma tabela por turma (as turmas do filtro actual)
      function imprimir() {
        const dlg = new frappe.ui.Dialog({
          title: __('Imprimir pré-avaliações'),
          fields: [
            { fieldname: 'renovacao', fieldtype: 'Check', label: __('Mostrar a renovação'), default: 0 },
            { fieldname: 'encarregado', fieldtype: 'Check', label: __('Mostrar encarregado e contacto'), default: 0 },
            { fieldname: 'so_falta', fieldtype: 'Check', label: __('Só os catecúmenos sem resultado'), default: 0 },
            { fieldname: 'quebra', fieldtype: 'Check', label: __('Uma turma por página'), default: 1 },
            { fieldname: 'info', fieldtype: 'HTML', options: `<p class="text-muted small">${
              __('Imprime as {0} turma(s) que estão na lista (use a procura, a fase e "só por completar" para escolher).', [turmasVis.value.length])}</p>` },
          ],
          primary_action_label: __('Imprimir'),
          primary_action(v) { dlg.hide(); abrirImpressao(v); },
        });
        dlg.show();
      }

      function abrirImpressao(o) {
        const e = frappe.utils.escape_html;
        const cols = ['#', 'Catecúmeno', 'Resultado'].concat(o.renovacao ? ['Renovação'] : [], o.encarregado ? ['Encarregado', 'Contacto'] : []);
        const blocos = turmasVis.value.map((x) => {
          const ls = (alunos.value[x.name] || []).filter((r) => !o.so_falta || !r.pre_avaliacao);
          if (!ls.length) return '';
          const linhas = ls.map((r, i) => `<tr>
              <td class="n">${i + 1}</td><td>${e(r.catecumeno)}</td>
              <td class="${r.pre_avaliacao ? '' : 'vazio'}">${e(r.pre_avaliacao || '')}</td>
              ${o.renovacao ? `<td>${e(r.renovacao || '')}</td>` : ''}
              ${o.encarregado ? `<td>${e(r.encarregado || '')}</td><td>${e(r.contacto || '')}</td>` : ''}</tr>`).join('');
          return `<section>
            <h2>${e(x.name)}</h2>
            <p class="sub">${e(x.fase || '')} · Catequista: ${e(x.catequista || '—')}${x.catequista_adj ? ' / ' + e(x.catequista_adj) : ''}
              · Avaliados ${x.avaliados}/${x.esperados} · T ${x.Transita} · P ${x.Permanece} · D ${x.Desistente}</p>
            <table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${linhas}</tbody></table>
          </section>`;
        }).filter(Boolean);
        if (!blocos.length) { frappe.msgprint(__('Nada para imprimir com estas opções.')); return; }

        const w = window.open('', '_blank');
        if (!w) { frappe.msgprint(__('O navegador bloqueou a janela de impressão. Permita pop-ups para este site.')); return; }
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8">
          <title>Pré-avaliações ${e(String(d.value.ano))}</title>
          <style>
            body { font-family: -apple-system, "Segoe UI", Arial, sans-serif; color: #111; margin: 24px; font-size: 12px; }
            h1 { font-size: 18px; margin: 0 0 2px; } .topo { color: #555; margin: 0 0 16px; }
            section { margin-bottom: 22px; ${o.quebra ? 'page-break-after: always; break-after: page;' : 'break-inside: avoid;'} }
            section:last-child { page-break-after: auto; break-after: auto; }
            h2 { font-size: 15px; margin: 0 0 2px; } .sub { color: #555; margin: 0 0 8px; }
            table { width: 100%; border-collapse: collapse; }
            th, td { border: 1px solid #bbb; padding: 4px 6px; text-align: left; }
            th { background: #f3f3f3; font-size: 11px; text-transform: uppercase; }
            td.n { width: 28px; text-align: right; color: #666; }
            td.vazio { background: #fff7ed; }
            @media print { body { margin: 10mm; } }
          </style></head><body>
          <h1>Pré-avaliações — ${e(String(d.value.ano))}</h1>
          <p class="topo">Impresso em ${e(frappe.datetime.str_to_user(frappe.datetime.get_today()))}</p>
          ${blocos.join('')}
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
