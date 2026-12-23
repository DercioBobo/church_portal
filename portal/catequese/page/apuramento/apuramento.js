/* global frappe, Vue, cq */
// Apuramento — fechar as turmas de uma fase e criar as do ano seguinte, passo a passo (Vue 3 CDN, sem build).
// Servidor: apuramento.py, que cria e submete um "Apuramento de Turmas" (as regras são as desse documento;
// cancelar o documento desfaz tudo). /app/apuramento/<fase> abre essa fase.

frappe.pages['apuramento'].on_page_load = function (wrapper) {
  frappe.ui.make_app_page({ parent: wrapper, title: __('Apuramento'), single_column: true });

  function _mountApp() {
    const mount = document.createElement('div');
    wrapper.querySelector('.page-content').appendChild(mount);
    wrapper.apApp = createApuramentoApp().mount(mount);
    wrapper.apApp.seguirRota();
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

frappe.pages['apuramento'].on_page_show = function (wrapper) {
  if (wrapper.apApp && wrapper.apApp.seguirRota) wrapper.apApp.seguirRota(true);
};

function createApuramentoApp() {
  const { createApp, ref, computed } = Vue;
  const API = 'portal.catequese.page.apuramento.apuramento.';
  const API_TURMAS = 'portal.catequese.page.turmas.turmas.';
  const RESULTADOS = ['Transita', 'Permanece', 'Desistente'];

  return createApp({
    template: `
<div id="ap-app">
  <div class="ap-head">
    <div>
      <h1>🎓 Apuramento</h1>
      <p class="ap-muted">Fechar as turmas de uma fase e criar as de {{ (resumo && resumo.seguinte) || 'o ano seguinte' }}, com a pauta de cada turma.</p>
    </div>
    <div class="ap-head-accoes">
      <select v-if="resumo" class="ap-select" :value="ano" @change="mudarAno($event.target.value)">
        <option v-for="a in resumo.anos" :key="a" :value="a">{{ a }}</option>
      </select>
      <button class="ap-btn" @click="recarregar" title="Recarregar">↻</button>
    </div>
  </div>

  <div v-if="!resumo" class="ap-loading"><div class="ap-spinner"></div></div>

  <!-- ══ Fases do ano ══ -->
  <template v-else-if="!faseSel">
    <div v-if="!resumo.seguinte_existe" class="ap-alerta erro">
      O ano lectivo <b>{{ resumo.seguinte }}</b> ainda não existe: crie-o em
      <a href="/app/abrir-encerrar-ano">Abrir/Encerrar Ano</a> antes de apurar.
    </div>
    <div v-if="!resumo.fases.length" class="ap-card ap-vazio">Não há turmas em {{ ano }}.</div>
    <div class="ap-fases">
      <button v-for="f in resumo.fases" :key="f.fase" class="ap-card ap-fase" :class="estadoFase(f).classe" @click="abrirFase(f.fase)">
        <div class="ap-fase-topo">
          <b>{{ f.fase }}</b>
          <span class="ap-marca" :class="estadoFase(f).classe">{{ estadoFase(f).texto }}</span>
        </div>
        <div class="ap-muted">
          → {{ f.fase_seguinte || 'sem fase seguinte' }}
          · {{ f.abertas }} turma(s) por apurar<template v-if="f.apuradas"> · {{ f.apuradas }} apurada(s)</template>
        </div>
        <template v-if="f.abertas">
          <div class="ap-barra" :title="(f.pauta.total - f.pauta.sem) + ' de ' + f.pauta.total + ' com pauta'">
            <span :style="{ width: pct(f.pauta.total - f.pauta.sem, f.pauta.total) + '%' }"></span>
          </div>
          <div class="ap-numeros">
            <span class="ap-n-t">{{ f.pauta.Transita }} transitam</span>
            <span class="ap-n-p">{{ f.pauta.Permanece }} permanecem</span>
            <span class="ap-n-d">{{ f.pauta.Desistente }} desist.</span>
            <span v-if="f.pauta.sem" class="ap-n-s">{{ f.pauta.sem }} sem pauta</span>
          </div>
        </template>
        <div v-for="d in f.documentos.filter((d) => d.docstatus === 1)" :key="d.name" class="ap-small ap-muted">✓ {{ d.name }}</div>
      </button>
    </div>
  </template>

  <!-- ══ Uma fase ══ -->
  <template v-else>
    <button class="ap-link ap-voltar" @click="fecharFase">← Todas as fases</button>
    <div v-if="!f" class="ap-loading"><div class="ap-spinner"></div></div>

    <template v-else>
      <section class="ap-card ap-cab">
        <div>
          <h2>{{ f.fase }} <span class="ap-seta">→</span> {{ f.regra.fase_seguinte || '?' }}</h2>
          <p class="ap-muted">{{ f.ano }} → {{ f.seguinte }}.
            Quem transita vai para turmas novas de <b>{{ f.regra.fase_seguinte || '?' }}</b>;
            quem permanece fica em <b>{{ opcoes.fase_permanece }}</b>;
            os desistentes ficam inactivos.
            <template v-if="f.regra.sacramento"> Quem não recebeu a {{ f.regra.sacramento }} vai para <b>{{ f.regra.fase_desce }}</b>, seja qual for a pauta.</template>
          </p>
        </div>
      </section>

      <!-- documentos desta fase -->
      <section v-if="f.documentos.length" class="ap-card ap-docs">
        <div v-for="d in f.documentos" :key="d.name" class="ap-doc" :class="{ cancelado: d.docstatus === 2 }">
          <span class="ap-marca" :class="d.docstatus === 1 ? 'ok' : (d.docstatus === 0 ? 'aviso' : 'off')">
            {{ d.docstatus === 1 ? 'Feito' : (d.docstatus === 0 ? 'Rascunho' : 'Desfeito') }}</span>
          <a :href="'/app/apuramento-de-turmas/' + encodeURIComponent(d.name)">{{ d.name }}</a>
          <span class="ap-muted ap-small">{{ data(d.modified) }}</span>
          <span v-if="d.docstatus === 0" class="ap-muted ap-small">— é reaproveitado ao apurar aqui</span>
          <span class="ap-espaco"></span>
          <button v-if="d.docstatus === 1" class="ap-btn ap-btn-perigo" @click="desfazer(d.name)">↶ Desfazer</button>
        </div>
      </section>

      <!-- resultado do apuramento acabado de fazer -->
      <section v-if="feito" class="ap-card ap-feito">
        <h3>✓ Apuramento feito: {{ feito.name }}</h3>
        <p class="ap-muted">As turmas apuradas ficaram Inactivas. Turmas de {{ f.seguinte }}:</p>
        <ul>
          <li v-for="n in feito.novas" :key="n.turma">
            <a :href="'/app/turmas/' + encodeURIComponent(n.turma)">{{ n.turma }}</a>
            — {{ n.criada ? 'nova, ' + n.total + ' catecúmeno(s)' : '+' + n.total + ' (já existia)' }}
            <span class="ap-muted ap-small">{{ n.origem }}</span>
          </li>
        </ul>
        <p class="ap-muted ap-small">Se houve um engano, "Desfazer" volta tudo ao que era antes.</p>
      </section>

      <div v-if="!f.turmas.some((t) => t.aberta)" class="ap-card ap-vazio">
        {{ f.turmas.length ? '✓ Todas as turmas desta fase já foram apuradas (ou estão encerradas).' : 'Não há turmas desta fase em ' + f.ano + '.' }}
      </div>

      <template v-else>
        <!-- 1. Turmas -->
        <section class="ap-card ap-passo">
          <h3><span class="ap-num">1</span> Turmas a apurar</h3>
          <div class="ap-turmas">
            <label v-for="t in f.turmas" :key="t.name" class="ap-turma" :class="{ off: !t.aberta, marcada: incluidas.includes(t.name) }">
              <input type="checkbox" :disabled="!t.aberta" :value="t.name" v-model="incluidas">
              <div>
                <a :href="'/app/turmas/' + encodeURIComponent(t.name)" @click.stop>{{ t.name }}</a>
                <div class="ap-small ap-muted">{{ [t.catequista, t.catequista_adj].filter(Boolean).join(' & ') || 'sem catequista' }}</div>
                <div class="ap-small">
                  <template v-if="t.apurada_em"><span class="ap-marca ok">apurada em {{ t.apurada_em }}</span></template>
                  <template v-else-if="!t.aberta"><span class="ap-marca off">encerrada</span></template>
                  <template v-else>
                    {{ t.pauta.total }} catecúmenos ·
                    <span :class="pautaTurma(t.name).sem ? 'ap-aviso' : 'ap-ok'">
                      {{ pautaTurma(t.name).sem ? pautaTurma(t.name).sem + ' sem pauta' : 'pauta completa' }}</span>
                  </template>
                </div>
              </div>
            </label>
          </div>
        </section>

        <!-- 2. Pauta -->
        <section class="ap-card ap-passo">
          <div class="ap-passo-topo">
            <h3><span class="ap-num">2</span> Pauta <span class="ap-muted ap-small">(grava na lista de cada turma)</span></h3>
            <div class="ap-numeros">
              <span class="ap-n-t">{{ cont.Transita }} transitam</span>
              <span class="ap-n-p">{{ cont.Permanece }} permanecem</span>
              <span class="ap-n-d">{{ cont.Desistente }} desist.</span>
              <span v-if="cont.sem" class="ap-n-s">{{ cont.sem }} sem pauta</span>
              <span v-if="cont.desce" class="ap-n-x">{{ cont.desce }} sem {{ f.regra.sacramento }}</span>
            </div>
          </div>
          <div class="ap-barra-filtros">
            <input class="ap-search" v-model="busca" placeholder="Procurar catecúmeno, encarregado, turma…">
            <select class="ap-select" v-model="filtro">
              <option value="">Todos ({{ itensSel.length }})</option>
              <option value="sem">Sem pauta ({{ cont.sem }})</option>
              <option value="Transita">Transitam</option>
              <option value="Permanece">Permanecem</option>
              <option value="Desistente">Desistentes</option>
              <option v-if="suspeitos.length || filtro === 'suspeitos'" value="suspeitos">Permanecem, mas talvez desistentes ({{ suspeitos.length }})</option>
              <option v-if="cont.desce" value="desce">Sem {{ f.regra.sacramento }} ({{ cont.desce }})</option>
            </select>
            <span class="ap-espaco"></span>
            <button v-if="suspeitos.length" class="ap-btn" @click="passarADesistente"
                    title="Marcados como Permanece, mas o motivo diz que não apareceram ou desistiram">⚠ {{ suspeitos.length }} talvez desistente(s): rever</button>
            <button v-if="semPautaComLinha.length" class="ap-btn" @click="faltamTransitam">Os {{ semPautaComLinha.length }} sem pauta → Transita</button>
          </div>
          <div class="ap-tabela-wrap">
            <table class="ap-tabela">
              <thead><tr><th>Catecúmeno</th><th>Turma</th><th>Pauta</th><th>Vai para</th></tr></thead>
              <tbody>
                <tr v-for="i in itensVis" :key="i.turma_nome + i.catecumeno" :class="{ falta: !i.resultado }">
                  <td data-rotulo="">
                    <a :href="'/app/catecumeno/' + encodeURIComponent(i.catecumeno)">{{ i.catecumeno }}</a>
                    <div class="ap-small ap-muted">{{ i.idade ? i.idade + ' anos' : '' }}{{ i.status === 'Pendente' ? ' · Pendente' : '' }}</div>
                    <div v-if="motivo(i)" class="ap-small ap-muted">“{{ motivo(i) }}”
                      <span v-if="suspeita(i)" class="ap-marca aviso">⚠ desistente?</span></div>
                  </td>
                  <td data-rotulo="Turma" class="ap-small">{{ curto(i.turma_nome) }}</td>
                  <td data-rotulo="Pauta">
                    <template v-if="i.linha">
                      <select class="ap-select ap-pauta" :class="'r-' + (i.resultado || 'sem')" :value="i.resultado || ''"
                              @change="mudarPauta(i, $event)">
                        <option value="">—</option>
                        <option v-for="r in RESULTADOS" :key="r" :value="r">{{ r }}</option>
                      </select>
                    </template>
                    <template v-else>
                      <span class="ap-aviso ap-small">não está na lista da turma</span>
                      <button class="ap-link" @click="porNaLista(i)">pôr na lista</button>
                    </template>
                  </td>
                  <td data-rotulo="Vai para" class="ap-small">
                    <span v-if="i.resultado === 'Desistente'" class="ap-muted">fica inactivo</span>
                    <span v-else-if="i.desce && i.resultado" class="ap-n-x">{{ f.regra.fase_desce }} (sem {{ f.regra.sacramento }})</span>
                    <span v-else-if="i.automatico && i.resultado">{{ f.regra.fase_seguinte }} <span class="ap-muted">(transita sempre)</span></span>
                    <span v-else-if="i.resultado === 'Transita'">{{ f.regra.fase_seguinte }}</span>
                    <span v-else-if="i.resultado === 'Permanece'">{{ opcoes.fase_permanece }}</span>
                    <span v-else class="ap-aviso">falta a pauta</span>
                  </td>
                </tr>
                <tr v-if="!itensVis.length"><td colspan="4" class="ap-vazio">Ninguém.</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- 3. Como distribuir -->
        <section class="ap-card ap-passo">
          <h3><span class="ap-num">3</span> Como distribuir</h3>
          <div class="ap-opcoes">
            <label>Turmas novas
              <select class="ap-select" v-model="opcoes.tipo_distribuicao">
                <option value="Redistribuir">Redistribuir (turmas equilibradas)</option>
                <option value="Manter Estrutura">Manter estrutura (uma nova por cada turma)</option>
              </select>
            </label>
            <label>Quem permanece
              <select class="ap-select" v-model="opcoes.destino_repetentes">
                <option value="Adicionar às Turmas Existentes">Juntar às turmas que já existam em {{ f.seguinte }}</option>
                <option value="Criar Novas Turmas">Criar turmas novas</option>
              </select>
            </label>
            <label>Fase de quem permanece
              <select class="ap-select" v-model="opcoes.fase_permanece">
                <option v-for="x in f.fases" :key="x" :value="x">{{ x }}</option>
              </select>
            </label>
            <label>Tamanho mín. / ideal / máx.
              <span class="ap-tamanhos">
                <input class="ap-num-input" type="number" min="1" v-model.number="opcoes.tamanho_minimo">
                <input class="ap-num-input" type="number" min="1" v-model.number="opcoes.tamanho_ideal">
                <input class="ap-num-input" type="number" min="1" v-model.number="opcoes.tamanho_maximo">
              </span>
            </label>
          </div>
          <div v-if="f.ano_seguinte.length" class="ap-small ap-muted ap-ja">
            Já existem em {{ f.seguinte }}:
            <span v-for="x in f.ano_seguinte" :key="x.name" class="ap-marca">{{ x.name }} · {{ x.total }}</span>
          </div>
        </section>

        <!-- 4. Verificação -->
        <section class="ap-card ap-passo">
          <h3><span class="ap-num">4</span> Verificação</h3>
          <ul class="ap-verif">
            <li v-for="(v, n) in verificacoes" :key="n" :class="v.nivel">
              <span class="ap-verif-i">{{ v.nivel === 'erro' ? '✕' : (v.nivel === 'aviso' ? '!' : '✓') }}</span>
              <span v-html="v.texto"></span>
            </li>
          </ul>
        </section>

        <!-- 5. Pré-visualizar e apurar -->
        <section class="ap-card ap-passo">
          <div class="ap-passo-topo">
            <h3><span class="ap-num">5</span> Pré-visualizar e apurar</h3>
            <div class="ap-cab-accoes">
              <button class="ap-btn" :disabled="!incluidas.length" @click="preVisualizar">👁 Pré-visualizar</button>
              <button class="ap-btn ap-btn-primario" :disabled="!pronto || !prevActual" @click="apurar"
                      :title="!pronto ? 'Resolva os erros da verificação' : (!prevActual ? 'Pré-visualize primeiro' : '')">
                ✓ Apurar {{ incluidas.length }} turma(s)</button>
            </div>
          </div>
          <p v-if="!prev" class="ap-muted">Veja como ficam as turmas de {{ f.seguinte }} antes de apurar.</p>
          <p v-else-if="!prevActual" class="ap-aviso ap-small">Mudou alguma coisa desde a pré-visualização: pré-visualize de novo.</p>

          <div v-if="prev" class="ap-prev" :class="{ velha: !prevActual }">
            <div class="ap-prev-col">
              <h4 class="ap-n-t">Transitam → {{ f.regra.fase_seguinte }} <small>{{ prev.totais.transitam }}</small></h4>
              <div v-if="!prev.turmas_transitam.length" class="ap-muted ap-small">Ninguém.</div>
              <div v-for="t in prev.turmas_transitam" :key="'t' + t.numero" class="ap-prev-turma">
                <b>Turma nova {{ t.numero }}</b> · {{ t.catecumenos.length }}
                <div class="ap-small ap-muted">{{ origens(t) }}</div>
                <details><summary class="ap-small">nomes</summary><div class="ap-small">{{ t.catecumenos.join(', ') }}</div></details>
              </div>
            </div>
            <div class="ap-prev-col">
              <h4 class="ap-n-p">Permanecem → {{ opcoes.fase_permanece }} <small>{{ prev.totais.permanecem }}</small></h4>
              <div v-if="!prev.turmas_permanecem.length" class="ap-muted ap-small">Ninguém.</div>
              <div v-for="t in prev.turmas_permanecem" :key="'p' + t.numero" class="ap-prev-turma">
                <template v-if="t.turma_existente"><b>{{ t.turma_existente }}</b> · {{ t.total_actual }} → {{ t.total_apos }}</template>
                <template v-else><b>Turma nova {{ t.numero }}</b> · {{ t.catecumenos.length }}</template>
                <div v-if="!t.turma_existente" class="ap-small ap-muted">{{ origens(t) }}</div>
                <details><summary class="ap-small">nomes</summary><div class="ap-small">{{ t.catecumenos.join(', ') }}</div></details>
              </div>
            </div>
            <div v-if="prev.totais.descem" class="ap-prev-col">
              <h4 class="ap-n-x">Sem {{ prev.sacramento }} → {{ prev.fase_descem }} <small>{{ prev.totais.descem }}</small></h4>
              <div v-for="t in prev.turmas_descem" :key="'d' + t.numero" class="ap-prev-turma">
                <b>{{ origens(t).startsWith('→') ? 'Turmas existentes' : 'Turma nova ' + t.numero }}</b> · {{ t.catecumenos.length }}
                <div class="ap-small ap-muted">{{ origens(t) }}</div>
                <details><summary class="ap-small">nomes</summary><div class="ap-small">{{ t.catecumenos.join(', ') }}</div></details>
              </div>
            </div>
            <div class="ap-prev-col">
              <h4 class="ap-n-d">Desistentes <small>{{ prev.desistentes.length }}</small></h4>
              <div class="ap-small ap-muted">Ficam Inactivos; não vão para nenhuma turma.</div>
              <div class="ap-small">{{ prev.desistentes.join(', ') || '—' }}</div>
            </div>
          </div>
          <p v-if="prev && prev.totais.sem_resultado" class="ap-aviso ap-small">
            {{ prev.totais.sem_resultado }} sem pauta não aparecem na pré-visualização.</p>
        </section>
      </template>
    </template>
  </template>
</div>`,

    setup() {
      const resumo = ref(null);
      const ano = ref('');
      const faseSel = ref('');
      const f = ref(null);
      const incluidas = ref([]);
      const opcoes = ref({});
      const busca = ref('');
      const filtro = ref('');
      const prev = ref(null);
      const prevChave = ref('');
      const feito = ref(null);

      // ── dados ──
      function carregarResumo() {
        return frappe.call({ method: API + 'get_resumo', args: { ano: ano.value || null } }).then((r) => {
          resumo.value = r.message;
          ano.value = r.message.ano;
        });
      }
      function carregarFase(manter) {
        return frappe.call({ method: API + 'get_fase', args: { ano: ano.value, fase: faseSel.value } }).then((r) => {
          const d = r.message;
          const abertas = d.turmas.filter((t) => t.aberta).map((t) => t.name);
          // ao recarregar (depois de gravar a pauta) mantêm-se as escolhas
          incluidas.value = manter ? incluidas.value.filter((n) => abertas.includes(n)) : abertas;
          if (!manter) opcoes.value = Object.assign({}, d.opcoes);
          f.value = d;
        });
      }
      function recarregar() {
        carregarResumo();
        if (faseSel.value) carregarFase(true);
      }
      function mudarAno(a) {
        ano.value = a;
        fecharFase();
        resumo.value = null;
        carregarResumo();
      }

      // ── navegação: /app/apuramento/<fase> ──
      function abrirFase(nome, semHistorico) {
        faseSel.value = nome;
        f.value = null;
        prev.value = null;
        feito.value = null;
        busca.value = '';
        filtro.value = '';
        if (!semHistorico) window.history.replaceState(null, null, '/app/apuramento/' + encodeURIComponent(nome));
        carregarFase(false);
        window.scrollTo(0, 0);
      }
      function fecharFase() {
        faseSel.value = '';
        f.value = null;
        prev.value = null;
        feito.value = null;
        window.history.replaceState(null, null, '/app/apuramento');
      }
      function seguirRota(voltou) {
        const nome = (frappe.get_route() || []).slice(1).join('/');
        // ?ano=2025 (vindo do Abrir/Encerrar Ano): esse ano em vez do actual
        const anoPedido = new URLSearchParams(window.location.search).get('ano');
        if (anoPedido && anoPedido !== ano.value) {
          ano.value = anoPedido;
          resumo.value = null;
        }
        const pronto = resumo.value ? Promise.resolve() : carregarResumo();
        pronto.then(() => {
          if (voltou && resumo.value) carregarResumo();
          if (nome && nome !== faseSel.value) abrirFase(nome, true);
          else if (nome && voltou) carregarFase(true);
          else if (!nome && faseSel.value) fecharFase();
        });
      }

      // ── fases do ano ──
      function estadoFase(x) {
        if (!x.abertas && x.apuradas) return { texto: '✓ Apurada', classe: 'ok' };
        if (!x.abertas) return { texto: 'Sem turmas abertas', classe: 'off' };
        if (!x.fase_seguinte) return { texto: 'Sem fase seguinte', classe: 'off' };
        if (x.pauta.sem) return { texto: 'Falta pauta', classe: 'aviso' };
        return { texto: 'Pronta', classe: 'pronta' };
      }
      const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);

      // ── uma fase ──
      const itensSel = computed(() => ((f.value && f.value.itens) || []).filter((i) => incluidas.value.includes(i.turma_nome)));
      const cont = computed(() => {
        const c = { Transita: 0, Permanece: 0, Desistente: 0, sem: 0, desce: 0 };
        itensSel.value.forEach((i) => {
          if (RESULTADOS.includes(i.resultado)) c[i.resultado] += 1;
          else c.sem += 1;
          if (i.desce && i.resultado && i.resultado !== 'Desistente') c.desce += 1;
        });
        return c;
      });
      const pautaTurma = (t) => {
        const ls = ((f.value && f.value.itens) || []).filter((i) => i.turma_nome === t);
        return { sem: ls.filter((i) => !RESULTADOS.includes(i.resultado)).length };
      };
      const itensVis = computed(() => itensSel.value.filter((i) => {
        if (filtro.value === 'sem' && RESULTADOS.includes(i.resultado)) return false;
        if (RESULTADOS.includes(filtro.value) && i.resultado !== filtro.value) return false;
        if (filtro.value === 'suspeitos' && !suspeita(i)) return false;
        if (filtro.value === 'desce' && !i.desce) return false;
        return cq.contem([i.catecumeno, i.nome_catecumeno, i.encarregado, i.contacto, i.turma_nome], busca.value);
      }));
      const semPautaComLinha = computed(() => itensSel.value.filter((i) => i.linha && !RESULTADOS.includes(i.resultado)));
      // Permanece com motivo de quem desistiu: 'certa' (já escolhido no diálogo), 'talvez' ou ''.
      // As expressões vêm de utils.py (as mesmas da Qualidade dos Dados).
      const padroes = computed(() => {
        const d = (f.value && f.value.motivo_desistente) || {};
        return ['certa', 'talvez'].filter((k) => d[k]).map((k) => [k, new RegExp(d[k])]);
      });
      function suspeita(i) {
        if (i.resultado !== 'Permanece' || !i.linha) return '';
        const m = cq.norm(i.motivo_permanencia).replace(/\s+/g, ' ').replace(/[ .;,!]+$/, '');
        const achado = padroes.value.find((x) => x[1].test(m));
        return achado ? achado[0] : '';
      }
      const suspeitos = computed(() => itensSel.value.filter((i) => suspeita(i)));
      const motivo = (i) => (i.resultado === 'Permanece' ? i.motivo_permanencia : (i.resultado === 'Desistente' ? i.motivo_desistencia : ''));
      const curto = (n) => String(n || '').replace(new RegExp('^' + String(ano.value || '') + '\\s+'), '');
      const data = (x) => (x ? frappe.datetime.str_to_user(String(x).split(' ')[0]) : '');
      const esc = (s) => frappe.utils.escape_html(String(s == null ? '' : s));

      const verificacoes = computed(() => {
        const d = f.value;
        if (!d) return [];
        const v = [];
        const erro = (texto) => v.push({ nivel: 'erro', texto });
        const aviso = (texto) => v.push({ nivel: 'aviso', texto });
        const ok = (texto) => v.push({ nivel: 'ok', texto });

        if (!d.regra.fase_seguinte) {
          erro(`A fase ${esc(d.fase)} não tem "Fase Seguinte": preencha-a na <a href="/app/fase/${encodeURIComponent(d.fase)}">Fase</a>.`);
        }
        if (!d.seguinte_existe) {
          erro(`O ano lectivo ${esc(d.seguinte)} ainda não existe: crie-o em <a href="/app/abrir-encerrar-ano">Abrir/Encerrar Ano</a>.`);
        }
        if (!incluidas.value.length) erro('Escolha pelo menos uma turma.');
        const semLinha = itensSel.value.filter((i) => !i.linha);
        if (semLinha.length) {
          erro(`${semLinha.length} catecúmeno(s) são destas turmas mas não estão na lista: ${esc(semLinha.map((i) => i.catecumeno).join(', '))}. Use "pôr na lista" na pauta.`);
        }
        if (semPautaComLinha.value.length) {
          erro(`${semPautaComLinha.value.length} sem pauta (Transita, Permanece ou Desistente). Filtre "Sem pauta" acima.`);
        }
        const vistos = {};
        itensSel.value.forEach((i) => { (vistos[i.catecumeno] = vistos[i.catecumeno] || []).push(i.turma_nome); });
        const dup = Object.keys(vistos).filter((k) => vistos[k].length > 1);
        if (dup.length) {
          erro(`Em mais de uma turma: ${esc(dup.map((k) => k + ' (' + vistos[k].join(', ') + ')').join('; '))}. Retire-os de uma delas na página <a href="/app/turmas">Turmas</a>.`);
        }
        const fora = d.turmas.filter((t) => t.aberta && !incluidas.value.includes(t.name));
        if (fora.length) aviso(`Ficam por apurar (pode apurá-las depois): ${esc(fora.map((t) => t.name).join(', '))}.`);
        if (cont.value.desce) {
          aviso(`${cont.value.desce} não receberam a ${esc(d.regra.sacramento)}: vão para ${esc(d.regra.fase_desce)}, seja qual for a pauta, e transitam sozinhos no próximo apuramento.`);
        }
        const jaNaSeguinte = d.ano_seguinte.filter((x) => x.fase === d.regra.fase_seguinte);
        if (jaNaSeguinte.length) {
          aviso(`Já existem ${jaNaSeguinte.length} turma(s) de ${esc(d.regra.fase_seguinte)} em ${esc(d.seguinte)}: quem transita vai para turmas <b>novas</b> (junte-as depois, se quiser).`);
        }
        if (cont.value.Permanece && opcoes.value.destino_repetentes === 'Adicionar às Turmas Existentes'
            && !d.ano_seguinte.some((x) => x.fase === opcoes.value.fase_permanece)) {
          aviso(`Ainda não há turmas de ${esc(opcoes.value.fase_permanece)} em ${esc(d.seguinte)}: para quem permanece são criadas turmas novas.`);
        }
        if (suspeitos.value.length) {
          aviso(`${suspeitos.value.length} marcados como Permanece com um motivo de quem não apareceu ou desistiu: reveja-os na pauta.`);
        }
        if (!v.some((x) => x.nivel === 'erro')) ok(`Pronto: ${itensSel.value.length} catecúmeno(s) de ${incluidas.value.length} turma(s).`);
        return v;
      });
      const pronto = computed(() => !verificacoes.value.some((v) => v.nivel === 'erro'));

      // a pré-visualização vale enquanto turmas, opções e pauta forem as mesmas
      const chave = () => JSON.stringify([incluidas.value.slice().sort(), opcoes.value,
        itensSel.value.map((i) => i.catecumeno + ':' + (i.resultado || ''))]);
      const prevActual = computed(() => !!prev.value && prevChave.value === chave());

      // ── pauta (grava na lista da turma) ──
      function pedirMotivo(valor, actual) {
        return new Promise((ok, cancelar) => {
          if (!['Permanece', 'Desistente'].includes(valor)) return ok(null);
          // "feito" antes de esconder: o onhide também corre ao Guardar e não pode cancelar a escolha
          let feito = false;
          const dlg = new frappe.ui.Dialog({
            title: valor === 'Permanece' ? __('Porque permanece?') : __('Porque desistiu?'),
            fields: [{ fieldname: 'motivo', fieldtype: 'Small Text', label: __('Motivo (opcional)'), default: actual || '' }],
            primary_action_label: __('Guardar'),
            primary_action(vals) { feito = true; ok(vals.motivo || ''); dlg.hide(); },
          });
          dlg.onhide = () => { if (!feito) cancelar(); };
          cq.sugerir(dlg.fields_dict.motivo, ((f.value && f.value.motivos) || {})[valor]);
          dlg.show();
        });
      }
      const campoMotivo = (valor) => (valor === 'Permanece' ? 'motivo_permanencia' : 'motivo_desistencia');
      function gravar(turma, alteracoes) {
        return frappe.call({ method: API_TURMAS + 'guardar_linhas', args: { turma, alteracoes } });
      }
      function mudarPauta(i, ev) {
        const valor = ev.target.value;
        pedirMotivo(valor, i[campoMotivo(valor)]).then((m) => {
          const alt = { pre_avaliacao: valor };
          if (m !== null) alt[campoMotivo(valor)] = m;
          const antes = i.resultado;
          i.resultado = valor;
          if (m !== null) i[campoMotivo(valor)] = m;
          gravar(i.turma_nome, { [i.linha]: alt })
            .then(() => frappe.show_alert({ message: __('Pauta gravada'), indicator: 'green' }, 2))
            .fail(() => { i.resultado = antes; });
        }).catch(() => { ev.target.value = i.resultado || ''; });
      }
      function faltamTransitam() {
        const ls = semPautaComLinha.value;
        frappe.confirm(__('Marcar os {0} catecúmeno(s) sem pauta como Transita?', [ls.length]), () => {
          const porTurma = {};
          ls.forEach((i) => { (porTurma[i.turma_nome] = porTurma[i.turma_nome] || {})[i.linha] = { pre_avaliacao: 'Transita' }; });
          Promise.all(Object.keys(porTurma).map((t) => gravar(t, porTurma[t])))
            .then(() => {
              frappe.show_alert({ message: __('{0} marcados como Transita', [ls.length]), indicator: 'green' });
              carregarFase(true);
            });
        });
      }
      // Permanece → Desistente, com o mesmo motivo, para os escolhidos no diálogo
      function passarADesistente() {
        const ls = suspeitos.value.slice().sort((a, b) => (suspeita(a) === 'certa' ? 0 : 1) - (suspeita(b) === 'certa' ? 0 : 1));
        const dlg = new frappe.ui.Dialog({
          title: __('Passar de Permanece a Desistente'),
          fields: [{ fieldname: 'lista', fieldtype: 'HTML' }],
          primary_action_label: __('Marcar como Desistente'),
          primary_action() {
            const escolhidos = dlg.$wrapper.find('.ap-susp input:checked').toArray().map((el) => ls[Number(el.value)]);
            if (!escolhidos.length) { frappe.msgprint(__('Escolha pelo menos um catecúmeno.')); return; }
            dlg.hide();
            const porTurma = {};
            escolhidos.forEach((i) => {
              (porTurma[i.turma_nome] = porTurma[i.turma_nome] || {})[i.linha] = {
                pre_avaliacao: 'Desistente', motivo_desistencia: i.motivo_permanencia };
            });
            const turmas = Object.keys(porTurma);
            Promise.allSettled(turmas.map((t) => gravar(t, porTurma[t]))).then((rs) => {
              const falhou = turmas.filter((t, n) => rs[n].status === 'rejected');
              const feitos = escolhidos.filter((i) => !falhou.includes(i.turma_nome)).length;
              if (feitos) frappe.show_alert({ message: __('{0} marcados como Desistente', [feitos]), indicator: 'green' });
              if (falhou.length) frappe.show_alert({ message: __('Não foi gravado em: {0}', [esc(falhou.join(', '))]), indicator: 'red' }, 10);
              carregarFase(true);
            });
          },
        });
        dlg.fields_dict.lista.$wrapper.html(
          `<p class="text-muted">${__('O motivo passa para "motivo de desistência". Ao apurar, os desistentes ficam inactivos. Os casos duvidosos não vêm escolhidos.')}</p>`
          + ls.map((i, n) => `<label class="ap-susp"><input type="checkbox" value="${n}" ${suspeita(i) === 'certa' ? 'checked' : ''}>
              <span><b>${esc(i.catecumeno)}</b> <small class="text-muted">${esc(curto(i.turma_nome))}</small><br>“${esc(i.motivo_permanencia)}”</span></label>`).join(''));
        dlg.show();
      }
      function porNaLista(i) {
        frappe.call({ method: API_TURMAS + 'adicionar', args: { turma: i.turma_nome, catecumenos: [i.catecumeno] }, freeze: true })
          .then(() => carregarFase(true));
      }

      // ── pré-visualizar, apurar, desfazer ──
      function preVisualizar() {
        const k = chave();
        frappe.call({ method: API + 'pre_visualizar', freeze: true, freeze_message: __('A calcular...'),
          args: { ano: ano.value, fase: faseSel.value, turmas: incluidas.value, opcoes: opcoes.value } })
          .then((r) => { prev.value = r.message; prevChave.value = k; });
      }
      const origens = (t) => Object.entries(t.origens || {}).map(([o, n]) => curto(o) + ' (' + n + ')').join(', ');
      function apurar() {
        const c = cont.value;
        const msg = `<p>${__('Vai apurar {0} turma(s) de {1}:', [incluidas.value.length, esc(faseSel.value)])}</p><ul>`
          + `<li>${c.Transita} transitam para ${esc(f.value.regra.fase_seguinte)} ${esc(f.value.seguinte)}</li>`
          + `<li>${c.Permanece} permanecem em ${esc(opcoes.value.fase_permanece)}</li>`
          + (c.desce ? `<li>${c.desce} sem ${esc(f.value.regra.sacramento)} vão para ${esc(f.value.regra.fase_desce)}</li>` : '')
          + `<li>${c.Desistente} desistentes ficam inactivos</li>`
          + `<li>${__('as turmas apuradas ficam Inactivas')}</li></ul>`
          + `<p class="text-muted">${__('Se houver um engano, "Desfazer" volta tudo ao que era.')}</p>`;
        frappe.confirm(msg, () => {
          frappe.call({ method: API + 'executar', freeze: true, freeze_message: __('A apurar...'),
            args: { ano: ano.value, fase: faseSel.value, turmas: incluidas.value, opcoes: opcoes.value } })
            .then((r) => {
              prev.value = null;
              carregarResumo();
              carregarFase(false).then(() => { feito.value = r.message; window.scrollTo(0, 0); });
            });
        });
      }
      function desfazer(nome) {
        frappe.confirm(__('Desfazer o apuramento {0}? As turmas apuradas voltam a estar activas, os catecúmenos voltam às turmas de antes e as turmas criadas são apagadas.', [nome]), () => {
          frappe.call({ method: API + 'desfazer', args: { nome }, freeze: true, freeze_message: __('A desfazer...') })
            .then(() => {
              frappe.show_alert({ message: __('Apuramento {0} desfeito', [nome]), indicator: 'orange' });
              feito.value = null;
              prev.value = null;
              carregarResumo();
              carregarFase(false);
            });
        });
      }

      return {
        RESULTADOS, resumo, ano, faseSel, f, incluidas, opcoes, busca, filtro, prev, feito,
        recarregar, mudarAno, abrirFase, fecharFase, seguirRota, estadoFase, pct,
        itensSel, cont, pautaTurma, itensVis, semPautaComLinha, suspeitos, suspeita, passarADesistente, motivo, curto, data,
        verificacoes, pronto, prevActual, mudarPauta, faltamTransitam, porNaLista,
        preVisualizar, origens, apurar, desfazer,
      };
    },
  });
}
