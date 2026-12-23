/* global frappe, Vue */
// Rollover do Plano — Proposta do Plano Anual: gerar → editar por mês → imprimir → finalizar.
// Vue 3 CDN, no build step.

frappe.pages['rollover-plano'].on_page_load = function (wrapper) {
  frappe.ui.make_app_page({
    parent: wrapper,
    title: __('Rollover do Plano Anual'),
    single_column: true,
  });

  function _mountApp() {
    const mount = document.createElement('div');
    wrapper.querySelector('.page-content').appendChild(mount);
    createRolloverApp().mount(mount);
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

const RP_METODO = 'portal.catequista.doctype.proposta_do_plano.proposta_do_plano';
const RP_MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto',
                  'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const RP_DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const RP_CAMPOS = ['data', 'data_fim', 'actividade', 'tipologia', 'local', 'orador', 'orcamento', 'notas', 'organizador'];
const RP_CHECKS = ['a_confirmar', 'so_este_ano', 'incluir'];
const RP_ORGANIZADORES = ['Paróquia', 'Zona V', 'Vigararia', 'Arquidiocese', 'Outro'];

function rpApi(method, args) {
  return new Promise((resolve, reject) => {
    frappe.call({
      method: `${RP_METODO}.${method}`,
      args,
      callback: (r) => { if (r.exc) reject(new Error(r.exc)); else resolve(r.message); },
      error: reject,
    });
  });
}

function rpNorm(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function rpDia(d) {
  if (!d) return '';
  const [y, m, day] = String(d).split('-').map(Number);
  return RP_DIAS[new Date(y, m - 1, day).getDay()];
}
function rpCurta(d) {
  if (!d) return '';
  const [, m, day] = String(d).split('-');
  return `${day}/${m}`;
}

let rpChave = 0;

function createRolloverApp() {
  const { createApp, ref, computed, nextTick, onMounted, onBeforeUnmount } = Vue;

  return createApp({
    template: `
<div id="rp-app">
  <div class="rp-toolbar">
    <h1>🔁 Rollover do Plano</h1>
    <label class="rp-muted">Plano para</label>
    <select v-model="ano" @change="carregar" class="rp-select">
      <option v-for="a in anos" :key="a" :value="a">{{ a }}</option>
    </select>
    <span v-if="proposta" class="rp-estado" :class="finalizada ? 'final' : 'rascunho'">
      {{ finalizada ? 'Finalizada' : 'Em discussão' }}
    </span>
    <div style="flex:1"></div>
    <template v-if="proposta">
      <span v-if="sujo" class="rp-muted">Alterações por guardar</span>
      <a class="rp-btn" :href="'/app/proposta-do-plano/' + encodeURIComponent(proposta.name)" title="Documento, comentários e histórico">
        📄 Documento<span v-if="proposta.comentarios"> · 💬 {{ proposta.comentarios }}</span>
      </a>
      <button class="rp-btn" @click="imprimir">🖨 Imprimir</button>
      <template v-if="!finalizada">
        <button class="rp-btn" @click="adicionar()">+ Actividade</button>
        <button class="rp-btn" :disabled="!sujo || ocupado" @click="guardar">💾 Guardar</button>
        <button class="rp-btn rp-btn-primary" :disabled="ocupado || !incluidas.length" @click="finalizar">✓ Finalizar</button>
      </template>
      <a v-else class="rp-btn rp-btn-primary" href="/app/plano-anual">Abrir Plano Anual →</a>
    </template>
  </div>

  <div v-if="loading" class="rp-loading"><div class="rp-spinner"></div> A carregar…</div>

  <!-- ── Sem proposta: gerar ───────────────────────────────────────── -->
  <div v-else-if="!proposta" class="rp-wrap">
    <div class="rp-card rp-gerar">
      <h2>Proposta do Plano {{ ano }}</h2>
      <p class="rp-muted">
        Copia as actividades de um ano para {{ ano }}, com as datas ajustadas. A proposta fica em rascunho para
        discutir em reunião: pode alterar, apagar e acrescentar actividades, imprimir, e só no fim finalizar.
      </p>
      <div class="rp-form">
        <label>Copiar do ano
          <select v-model="origem" class="rp-select">
            <option v-for="a in anos.filter(x => x !== ano)" :key="a" :value="a">{{ a }}</option>
          </select>
        </label>
        <label class="rp-check"><input type="checkbox" v-model="manterOrador"> Manter orador / responsável</label>
        <label class="rp-check"><input type="checkbox" v-model="manterFds"> Manter o dia da semana das actividades ao fim-de-semana</label>
      </div>
      <p v-if="info.no_plano" class="rp-aviso">
        {{ ano }} já tem {{ info.no_plano }} actividade(s) no Plano Anual — as que tiverem o mesmo nome não são repetidas.
      </p>
      <button class="rp-btn rp-btn-primary rp-btn-lg" :disabled="!origem || ocupado" @click="gerar">Gerar proposta</button>
    </div>
  </div>

  <!-- ── Proposta ──────────────────────────────────────────────────── -->
  <div v-else class="rp-wrap rp-wrap-wide">
    <div class="rp-resumo">
      <div><b>{{ incluidas.length }}</b><span>actividades</span></div>
      <div><b>{{ novas }}</b><span>novas</span></div>
      <div><b>{{ semData }}</b><span>sem data</span></div>
      <div :class="{ aviso: aConfirmar }"><b>{{ aConfirmar }}</b><span>a confirmar</span></div>
      <div v-if="naoCopiadas.length"><b>{{ naoCopiadas.length }}</b><span>não copiadas</span></div>
      <div :class="{ alerta: choques.size }"><b>{{ choques.size }}</b><span>dias com várias actividades</span></div>
      <p v-if="proposta.ano_origem" class="rp-muted">Baseada no plano de {{ proposta.ano_origem }}.</p>
      <p v-if="finalizada" class="rp-muted">
        Finalizada — as actividades estão no Plano Anual, ligadas a esta proposta.
        Para desfazer, cancele o documento (só é possível se nenhuma actividade já começou).
      </p>
    </div>

    <div class="rp-barra">
      <div class="rp-pesquisa">
        <input v-model="pesquisa" placeholder="Pesquisar actividade, tipologia, local, responsável ou notas…"
               @keydown.escape="pesquisa = ''">
        <button v-if="pesquisa" class="rp-limpar" @click="pesquisa = ''">✕</button>
      </div>
      <div class="rp-filtros">
        <button :class="{ on: filtro === 'todas' }" @click="filtro = 'todas'">Todas</button>
        <button :class="{ on: filtro === 'confirmar' }" @click="filtro = 'confirmar'">A confirmar <span>{{ aConfirmar }}</span></button>
        <button :class="{ on: filtro === 'externas' }" @click="filtro = 'externas'">Externas <span>{{ externas }}</span></button>
      </div>
      <span v-if="pesquisa || filtro !== 'todas'" class="rp-muted">{{ visiveis.length }} de {{ incluidas.length }}</span>
      <template v-if="!finalizada">
        <div style="flex:1"></div>
        <button class="rp-btn" :disabled="!visiveis.length" @click="seleccionarVisiveis">
          ☑ Seleccionar {{ pesquisa ? 'resultados' : 'todas' }}
        </button>
        <template v-if="seleccionadas.length">
          <select class="rp-select rp-select-sm" @change="organizadorEmMassa($event)" title="Organizador das seleccionadas">
            <option value="">Organizador…</option>
            <option v-for="o in organizadores" :key="o" :value="o">{{ o }}</option>
          </select>
          <button class="rp-btn" @click="confirmarEmMassa(1)" title="Marcar a data como estimativa">? A confirmar</button>
          <button class="rp-btn" @click="confirmarEmMassa(0)" title="A data está confirmada">✓ Confirmada</button>
          <button class="rp-btn" @click="seleccionadas = []">Limpar selecção</button>
          <button class="rp-btn" @click="duplicarSeleccionadas">⧉ Duplicar ({{ seleccionadas.length }})</button>
          <button class="rp-btn rp-btn-danger" @click="apagarSeleccionadas">🗑 Apagar seleccionadas ({{ seleccionadas.length }})</button>
        </template>
      </template>
    </div>
    <div v-if="pesquisa && !visiveis.length" class="rp-vazio">Nenhuma actividade corresponde à pesquisa.</div>

    <section v-for="g in grupos" :key="g.chave" class="rp-mes">
      <h3>
        <input v-if="!finalizada" type="checkbox" class="rp-sel" :checked="todasSel(g.linhas)"
               :indeterminate.prop="algumasSel(g.linhas)" @change="toggleGrupo(g.linhas)" title="Seleccionar o mês">
        {{ g.titulo }} <span>{{ g.linhas.length }}</span>
        <button v-if="!finalizada" class="rp-add-mes" @click="adicionar(g.chave)"
                :title="g.chave < 12 ? 'Nova actividade em ' + g.titulo : 'Nova actividade sem data'">+ Adicionar</button>
      </h3>
      <div class="rp-table-wrap">
        <table class="rp-table">
          <thead>
            <tr>
              <th v-if="!finalizada" class="c-sel"></th>
              <th class="c-data">Data</th><th class="c-data">Fim</th><th class="c-act">Actividade</th><th class="c-info"></th><th class="c-tip">Tipologia</th>
              <th class="c-txt">Local</th><th class="c-txt">Responsável</th>
              <th v-if="!finalizada" class="c-x c-x2"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="l in g.linhas" :key="l._k"
                :class="{ choque: l.data && choques.has(l.data), sel: seleccionadas.includes(l._k) }">
              <template v-if="!finalizada">
                <td class="c-sel">
                  <div class="rp-inserir">
                    <button type="button" class="rp-add-linha" @click="adicionar(g.chave, l.data)" title="Inserir nova actividade aqui">+</button>
                    <span class="rp-inserir-linha"><i>Nova actividade aqui</i></span>
                  </div>
                  <input type="checkbox" class="rp-sel" :checked="seleccionadas.includes(l._k)" @change="toggle(l)">
                </td>
                <td class="c-data">
                  <input type="date" :value="l.data" :class="{ tentativa: l.a_confirmar }" @blur="definirData(l, $event)"
                         @keydown.enter.prevent="$event.target.blur()" title="A linha muda de mês ao sair do campo">
                  <small>{{ dia(l.data) }}</small>
                </td>
                <td class="c-data"><input type="date" v-model="l.data_fim" @input="marcar"></td>
                <td>
                  <input v-model="l.actividade" @input="marcar" placeholder="Nome da actividade" :data-linha="l._k">
                </td>
                <td class="c-info">
                  <button class="rp-chip" :class="{ vazio: !temEtiquetas(l), activo: painel === l }" @click="abrirPainel(l)"
                          :title="resumoEtiquetas(l) || 'Detalhes da actividade'">
                    <template v-if="temEtiquetas(l)">
                      <span v-if="externa(l)" class="ch-org">{{ sigla(l.organizador) }}</span>
                      <span v-if="l.a_confirmar" class="ch-conf" title="Data a confirmar">?</span>
                      <span v-if="l.so_este_ano" class="ch-extra" title="Só este ano">1×</span>
                      <span v-if="l.origem !== 'Rollover'" class="ch-nova">NOVA</span>
                      <span v-if="temNotas(l)" class="ch-notas" title="Tem notas da reunião">📝</span>
                      <span v-if="temOrcamento(l)" class="ch-orc" title="Tem orçamento">MT</span>
                    </template>
                    <template v-else>⋯</template>
                  </button>
                </td>
                <td class="c-tip">
                  <select v-model="l.tipologia" @change="marcar">
                    <option value=""></option>
                    <option v-for="t in tipologias" :key="t.name" :value="t.name">{{ t.icone ? t.icone + ' ' : '' }}{{ t.name }}</option>
                  </select>
                </td>
                <td><input v-model="l.local" @input="marcar"></td>
                <td><input v-model="l.orador" @input="marcar"></td>
                <td class="c-x">
                  <button class="rp-x rp-dup" title="Duplicar (cópia logo abaixo)" @click="duplicar(l)">⧉</button>
                  <button class="rp-x" title="Apagar" @click="apagar(l)">✕</button>
                </td>
              </template>
              <template v-else>
                <td class="c-data">{{ curta(l.data) || '—' }} <small>{{ dia(l.data) }}</small></td>
                <td class="c-data">{{ curta(l.data_fim) }}</td>
                <td>
                  <a v-if="l.actividade_criada" :href="'/app/actividade-do-plano/' + encodeURIComponent(l.actividade_criada)">{{ l.actividade }}</a>
                  <span v-else>{{ l.actividade }}</span>
                </td>
                <td class="c-info">
                  <button class="rp-chip" :class="{ vazio: !temEtiquetas(l), activo: painel === l }" @click="abrirPainel(l)"
                          :title="resumoEtiquetas(l) || 'Detalhes da actividade'">
                    <template v-if="temEtiquetas(l)">
                      <span v-if="externa(l)" class="ch-org">{{ sigla(l.organizador) }}</span>
                      <span v-if="l.a_confirmar" class="ch-conf">?</span>
                      <span v-if="l.so_este_ano" class="ch-extra">1×</span>
                      <span v-if="temNotas(l)" class="ch-notas">📝</span>
                      <span v-if="temOrcamento(l)" class="ch-orc">MT</span>
                    </template>
                    <template v-else>⋯</template>
                  </button>
                </td>
                <td class="c-tip">{{ l.tipologia }}</td><td>{{ l.local }}</td><td>{{ l.orador }}</td>

              </template>
            </tr>
          </tbody>
        </table>
      </div>
      <button v-if="!finalizada" type="button" class="rp-add-fim" @click="adicionar(g.chave, g.linhas[g.linhas.length - 1].data)">
        + {{ g.chave < 12 ? 'Adicionar em ' + g.titulo : 'Adicionar sem data' }}
      </button>
    </section>

    <section v-if="naoCopiadas.length" class="rp-mes rp-nao-copiadas">
      <h3>Não copiadas <span>{{ naoCopiadas.length }}</span></h3>
      <p class="rp-muted">Actividades extraordinárias ("só este ano") do plano de origem. Não são criadas ao finalizar, a não ser que as inclua.</p>
      <div class="rp-table-wrap">
        <table class="rp-table rp-table-simples">
          <tbody>
            <tr v-for="l in naoCopiadas" :key="l._k">
              <td class="c-data">{{ curta(l.data) || '—' }} <small>{{ dia(l.data) }}</small></td>
              <td>{{ l.actividade }}</td>
              <td class="c-txt">{{ l.organizador }}</td>
              <td v-if="!finalizada" class="c-acoes">
                <button class="rp-btn" @click="incluir(l)">+ Incluir</button>
                <button class="rp-x" title="Apagar" @click="apagar(l)">✕</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div v-if="!finalizada" class="rp-add">
      <button class="rp-btn" @click="adicionar()">+ Adicionar actividade</button>
    </div>

    <aside v-if="painel" class="rp-painel" @keydown.esc="fecharPainel">
      <div class="rp-painel-head">
        <div>
          <small>{{ painel.data ? dia(painel.data) + ', ' + curta(painel.data) : 'Sem data' }}</small>
          <h3>{{ painel.actividade || 'Actividade sem nome' }}</h3>
        </div>
        <button class="rp-x" @click="fecharPainel" title="Fechar (Esc)">✕</button>
      </div>
      <div class="rp-painel-body">
        <p class="rp-origem">
          <template v-if="painel.origem === 'Rollover'">
            Copiada do plano de {{ proposta.ano_origem || 'origem' }}<span v-if="painel.data_origem">:
            {{ dia(painel.data_origem) }}, {{ curta(painel.data_origem) }}/{{ String(painel.data_origem).slice(0, 4) }}</span>
          </template>
          <template v-else>Actividade nova (acrescentada nesta proposta)</template>
        </p>

        <label class="rp-campo">Notas da reunião
          <textarea v-model="painel.notas" :readonly="finalizada" @input="marcar" rows="5" class="rp-notas-painel"
                    placeholder="Decisões, dúvidas, quem trata…"></textarea>
          <small>Também aparecem na coluna Notas da folha impressa.</small>
        </label>

        <label class="rp-campo">Orçamento (MT)
          <input type="number" min="0" step="0.01" v-model="painel.orcamento" :readonly="finalizada" @input="marcar"
                 class="rp-input" placeholder="0,00">
        </label>

        <label class="rp-campo">Organizador
          <select v-model="painel.organizador" :disabled="finalizada" @change="mudarOrganizador(painel)" class="rp-select">
            <option v-for="o in organizadores" :key="o" :value="o">{{ o }}</option>
          </select>
          <small>Actividades de outros organizadores têm datas decididas por eles.</small>
        </label>

        <label class="rp-switch">
          <input type="checkbox" v-model="painel.a_confirmar" :true-value="1" :false-value="0" :disabled="finalizada" @change="marcar">
          <span><b>Data a confirmar</b><small>A data é uma estimativa até o organizador a anunciar.</small></span>
        </label>
        <label class="rp-switch">
          <input type="checkbox" v-model="painel.so_este_ano" :true-value="1" :false-value="0" :disabled="finalizada" @change="marcar">
          <span><b>Só este ano</b><small>Extraordinária: não é copiada no próximo rollover e vai para as Actividades Extraordinárias do relatório.</small></span>
        </label>
        <label class="rp-switch">
          <input type="checkbox" v-model="painel.incluir" :true-value="1" :false-value="0" :disabled="finalizada" @change="marcar">
          <span><b>Incluir na proposta</b><small>Desligado: passa para "Não copiadas" e não é criada ao finalizar.</small></span>
        </label>
      </div>
      <div class="rp-painel-foot">
        <button class="rp-btn" :disabled="!vizinha(-1)" @click="abrirPainel(vizinha(-1))">‹ Anterior</button>
        <button v-if="!finalizada" class="rp-btn" @click="duplicar(painel, true)" title="Criar uma cópia desta actividade">⧉ Duplicar</button>
        <span class="rp-muted">{{ posicaoPainel }}</span>
        <button class="rp-btn" :disabled="!vizinha(1)" @click="abrirPainel(vizinha(1))">Seguinte ›</button>
      </div>
    </aside>

    <div class="rp-card rp-notas">
      <label>Notas gerais da reunião</label>
      <textarea v-if="!finalizada" v-model="notasGerais" @input="marcar" rows="3"
                placeholder="Decisões, pendentes, quem trata de quê…"></textarea>
      <p v-else>{{ notasGerais || '—' }}</p>
    </div>
  </div>
</div>
`,
    setup() {
      const anos = ref([]);
      const ano = ref('');
      const loading = ref(true);
      const ocupado = ref(false);
      const info = ref({});
      const proposta = ref(null);
      const linhas = ref([]);
      const notasGerais = ref('');
      const tipologias = ref([]);
      const sujo = ref(false);
      const pesquisa = ref('');
      const seleccionadas = ref([]);   // _k das linhas seleccionadas
      const filtro = ref('todas');      // todas | confirmar | externas

      const origem = ref('');
      const manterOrador = ref(true);
      const manterFds = ref(true);

      const finalizada = computed(() => proposta.value && proposta.value.docstatus === 1);
      const externa = (l) => !!l.organizador && l.organizador !== 'Paróquia';
      const incluidas = computed(() => linhas.value.filter((l) => l.incluir));
      const naoCopiadas = computed(() => linhas.value.filter((l) => !l.incluir));
      const novas = computed(() => incluidas.value.filter((l) => l.origem !== 'Rollover').length);
      const semData = computed(() => incluidas.value.filter((l) => !l.data).length);
      const aConfirmar = computed(() => incluidas.value.filter((l) => l.a_confirmar).length);
      const externas = computed(() => incluidas.value.filter(externa).length);
      const choques = computed(() => {
        const n = {};
        incluidas.value.forEach((l) => { if (l.data) n[l.data] = (n[l.data] || 0) + 1; });
        return new Set(Object.keys(n).filter((d) => n[d] > 1));
      });

      // Agrupadas por mês da data (sem data no fim); dentro do mês, por data
      const visiveis = computed(() => {
        const q = rpNorm(pesquisa.value.trim());
        let ls = incluidas.value;
        if (filtro.value === 'confirmar') ls = ls.filter((l) => l.a_confirmar);
        if (filtro.value === 'externas') ls = ls.filter(externa);
        if (!q) return ls;
        return ls.filter((l) =>
          [l.actividade, l.tipologia, l.local, l.orador, l.notas, l.organizador].some((v) => rpNorm(v).includes(q)));
      });

      const grupos = computed(() => {
        const m = {};
        visiveis.value.forEach((l) => {
          const k = l.data ? Number(String(l.data).slice(5, 7)) - 1 : 12;
          (m[k] = m[k] || []).push(l);
        });
        return Object.keys(m).map(Number).sort((a, b) => a - b).map((k) => ({
          chave: k,
          titulo: k < 12 ? RP_MESES[k] : 'Sem data',
          linhas: m[k].sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')) || a._k - b._k),
        }));
      });

      function aplicar(estado) {
        info.value = estado;
        tipologias.value = estado.tipologias || [];
        proposta.value = estado.proposta;
        linhas.value = ((estado.proposta && estado.proposta.itens) || []).map((r) => {
          const l = { _k: ++rpChave, name: r.name, origem: r.origem, data_origem: r.data_origem,
                      actividade_criada: r.actividade_criada };
          RP_CAMPOS.forEach((c) => { l[c] = r[c] == null ? '' : r[c]; });
          RP_CHECKS.forEach((c) => { l[c] = r[c] ? 1 : 0; });
          if (!l.organizador) l.organizador = 'Paróquia';
          return l;
        });
        notasGerais.value = (estado.proposta && estado.proposta.notas) || '';
        seleccionadas.value = [];
        painel.value = null;
        origem.value = estado.origem_sugerida && anos.value.includes(estado.origem_sugerida)
          ? estado.origem_sugerida : (anos.value.find((a) => a !== ano.value) || '');
        sujo.value = false;
      }

      async function carregar() {
        if (sujo.value && !window.confirm(__('Há alterações por guardar. Mudar de ano e perdê-las?'))) return;
        loading.value = true;
        try {
          aplicar(await rpApi('get_estado', { ano_destino: ano.value }));
        } finally {
          loading.value = false;
        }
      }

      function marcar() { sujo.value = true; }

      // A data só é aplicada ao sair do campo (ou Enter): enquanto se escreve, a linha não muda de sítio
      function definirData(l, e) {
        const v = e.target.value || '';
        if (v !== (l.data || '')) {
          l.data = v;
          marcar();
        }
      }

      async function gerar() {
        ocupado.value = true;
        try {
          await rpApi('gerar_proposta', {
            ano_origem: origem.value, ano_destino: ano.value,
            manter_orador: manterOrador.value ? 1 : 0, manter_fim_de_semana: manterFds.value ? 1 : 0,
          });
          frappe.show_alert({ message: __('Proposta criada'), indicator: 'green' });
          await carregar();
        } finally {
          ocupado.value = false;
        }
      }

      async function guardar() {
        ocupado.value = true;
        try {
          const itens = linhas.value.map((l) => {
            const r = { name: l.name };
            RP_CAMPOS.forEach((c) => { r[c] = l[c] === '' ? null : l[c]; });
            RP_CHECKS.forEach((c) => { r[c] = l[c] ? 1 : 0; });
            return r;
          });
          const doc = await rpApi('guardar_itens', {
            nome: proposta.value.name, itens: JSON.stringify(itens), notas: notasGerais.value,
          });
          aplicar(Object.assign({}, info.value, { proposta: Object.assign(doc, { comentarios: proposta.value.comentarios }) }));
          frappe.show_alert({ message: __('Proposta guardada'), indicator: 'green' });
          return true;
        } catch (e) {
          return false;
        } finally {
          ocupado.value = false;
        }
      }

      // ── Duplicar ────────────────────────────────────────────────────────────
      // Cópia nova (NOVA): mesmos dados e etiquetas; sem notas da reunião nem ligação ao ano de origem.
      // Mesma data → fica logo abaixo do original.
      function copiaDe(l) {
        const c = { _k: ++rpChave, origem: 'Nova', data_origem: null };
        RP_CAMPOS.forEach((k) => { c[k] = l[k]; });
        RP_CHECKS.forEach((k) => { c[k] = l[k]; });
        c.notas = '';
        c.incluir = 1;
        return c;
      }

      async function focarNome(k, seleccionar) {
        await nextTick();
        const campo = document.querySelector(`#rp-app input[data-linha="${k}"]`);
        if (campo) {
          campo.scrollIntoView({ behavior: 'smooth', block: 'center' });
          campo.focus({ preventScroll: true });
          if (seleccionar) campo.select();
        }
      }

      async function duplicar(l, noPainel) {
        const c = copiaDe(l);
        linhas.value.push(c);
        marcar();
        if (noPainel) painel.value = c;
        frappe.show_alert({ message: __('Cópia criada — altere o que for preciso'), indicator: 'blue' });
        await focarNome(c._k, true);
      }

      function duplicarSeleccionadas() {
        const copias = linhas.value.filter((l) => seleccionadas.value.includes(l._k)).map(copiaDe);
        linhas.value.push(...copias);
        seleccionadas.value = copias.map((c) => c._k);   // as cópias ficam seleccionadas
        marcar();
        frappe.show_alert({ message: __('{0} cópia(s) criadas e seleccionadas', [copias.length]), indicator: 'blue' });
      }

      // Primeiro sábado do mês (0–11) no ano da proposta — ponto de partida para a data
      function primeiroSabado(mes) {
        const d = new Date(Number(ano.value), mes, 1);
        d.setDate(1 + ((6 - d.getDay() + 7) % 7));
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }

      // mes: 0–11 para criar já nesse mês; 12 ou vazio = sem data.
      // data: a da actividade ao lado (a nova fica a seguir a ela); sem isso, o primeiro sábado do mês.
      async function adicionar(mes, data) {
        const l = { _k: ++rpChave, origem: 'Nova', data: data || (mes != null && mes < 12 ? primeiroSabado(mes) : ''),
                    data_fim: '', actividade: '', tipologia: '', local: '', orador: '', orcamento: '', notas: '',
                    organizador: 'Paróquia', a_confirmar: 0, so_este_ano: 0, incluir: 1 };
        // a nova linha tem de aparecer mesmo com pesquisa ou filtro activos
        pesquisa.value = '';
        filtro.value = 'todas';
        linhas.value.push(l);
        marcar();
        await focarNome(l._k, false);
      }

      function apagar(l) {
        const nome = l.actividade || __('esta linha');
        frappe.confirm(__('Apagar "{0}" da proposta?', [nome]), () => {
          linhas.value = linhas.value.filter((x) => x !== l);
          seleccionadas.value = seleccionadas.value.filter((k) => k !== l._k);
          marcar();
        });
      }

      // ── Etiquetas e painel lateral ─────────────────────────────────────────
      const painel = ref(null);
      const SIGLAS = { 'Zona V': 'ZV', 'Vigararia': 'VIG', 'Arquidiocese': 'ARQ', 'Outro': 'OUT' };
      const sigla = (o) => SIGLAS[o] || o;
      const temNotas = (l) => !!String(l.notas || '').trim();
      const temOrcamento = (l) => Number(l.orcamento) > 0;
      const temEtiquetas = (l) => externa(l) || l.a_confirmar || l.so_este_ano || l.origem !== 'Rollover'
        || temNotas(l) || temOrcamento(l);
      const resumoEtiquetas = (l) => [
        externa(l) ? 'Organizado por ' + l.organizador : '',
        l.a_confirmar ? 'data a confirmar' : '',
        l.so_este_ano ? 'só este ano' : '',
        l.origem !== 'Rollover' ? 'nova' : '',
        temOrcamento(l) ? 'Orçamento: ' + Number(l.orcamento).toLocaleString('pt-PT') + ' MT' : '',
        temNotas(l) ? 'Notas: ' + String(l.notas).trim() : '',
      ].filter(Boolean).join(' · ');
      // Ordem do painel = ordem no ecrã (meses filtrados)
      const ordemVisivel = computed(() => grupos.value.flatMap((g) => g.linhas));
      function abrirPainel(l) { if (l) painel.value = l; }
      function fecharPainel() { painel.value = null; }
      function vizinha(passo) {
        const lista = ordemVisivel.value;
        const i = lista.indexOf(painel.value);
        return i < 0 ? null : lista[i + passo] || null;
      }
      const posicaoPainel = computed(() => {
        const i = ordemVisivel.value.indexOf(painel.value);
        return i < 0 ? '' : `${i + 1} de ${ordemVisivel.value.length}`;
      });
      const teclaPainel = (e) => { if (e.key === 'Escape' && painel.value) fecharPainel(); };

      function organizadorEmMassa(e) {
        const org = e.target.value;
        e.target.value = '';
        if (!org) return;
        linhas.value.filter((l) => seleccionadas.value.includes(l._k)).forEach((l) => {
          l.organizador = org;
          if (externa(l)) l.a_confirmar = 1;
        });
        marcar();
      }
      function confirmarEmMassa(v) {
        linhas.value.filter((l) => seleccionadas.value.includes(l._k)).forEach((l) => { l.a_confirmar = v; });
        marcar();
      }

      // Mudar para um organizador externo marca a data como "a confirmar"
      function mudarOrganizador(l) {
        if (externa(l)) l.a_confirmar = 1;
        marcar();
      }
      function incluir(l) {
        l.incluir = 1;
        marcar();
      }

      function toggle(l) {
        const i = seleccionadas.value.indexOf(l._k);
        if (i >= 0) seleccionadas.value.splice(i, 1); else seleccionadas.value.push(l._k);
      }
      const todasSel = (ls) => ls.length > 0 && ls.every((l) => seleccionadas.value.includes(l._k));
      const algumasSel = (ls) => !todasSel(ls) && ls.some((l) => seleccionadas.value.includes(l._k));
      function toggleGrupo(ls) {
        const ks = ls.map((l) => l._k);
        if (todasSel(ls)) seleccionadas.value = seleccionadas.value.filter((k) => !ks.includes(k));
        else seleccionadas.value = [...new Set([...seleccionadas.value, ...ks])];
      }
      function seleccionarVisiveis() {
        seleccionadas.value = [...new Set([...seleccionadas.value, ...visiveis.value.map((l) => l._k)])];
      }
      function apagarSeleccionadas() {
        const n = seleccionadas.value.length;
        frappe.confirm(__('Apagar {0} actividade(s) da proposta? (Só fica definitivo quando guardar.)', [n]), () => {
          const ks = new Set(seleccionadas.value);
          linhas.value = linhas.value.filter((l) => !ks.has(l._k));
          seleccionadas.value = [];
          marcar();
          frappe.show_alert({ message: __('{0} actividade(s) apagadas — guarde para confirmar', [n]), indicator: 'orange' });
        });
      }

      async function imprimir() {
        if (sujo.value && !(await guardar())) return;
        const q = new URLSearchParams({ doctype: 'Proposta do Plano', name: proposta.value.name,
                                        format: 'Proposta do Plano', trigger_print: 1, no_letterhead: 1 });
        window.open(`/printview?${q.toString()}`, '_blank');
      }

      function finalizar() {
        frappe.confirm(
          __('Criar {0} actividades no Plano Anual de {1}? Depois de finalizada, a proposta já não pode ser editada.',
             [incluidas.value.length, ano.value]),
          async () => {
            if (sujo.value && !(await guardar())) return;
            ocupado.value = true;
            try {
              await rpApi('finalizar', { nome: proposta.value.name });
              await carregar();
            } finally {
              ocupado.value = false;
            }
          });
      }

      const avisarSaida = (e) => { if (sujo.value) { e.preventDefault(); e.returnValue = ''; } };
      onMounted(async () => {
        window.addEventListener('beforeunload', avisarSaida);
        window.addEventListener('keydown', teclaPainel);
        const r = await rpApi('get_anos');
        anos.value = r.anos || [];
        ano.value = r.sugerido || anos.value[0] || '';
        if (ano.value) await carregar(); else loading.value = false;
      });
      onBeforeUnmount(() => {
        window.removeEventListener('beforeunload', avisarSaida);
        window.removeEventListener('keydown', teclaPainel);
      });

      return {
        anos, ano, loading, ocupado, info, proposta, linhas, notasGerais, tipologias, sujo,
        origem, manterOrador, manterFds, finalizada, novas, semData, choques, grupos,
        pesquisa, visiveis, seleccionadas, filtro, incluidas, naoCopiadas, aConfirmar, externas, externa,
        mudarOrganizador, incluir, organizadores: RP_ORGANIZADORES,
        painel, sigla, temEtiquetas, temNotas, temOrcamento, resumoEtiquetas, abrirPainel, fecharPainel, vizinha, posicaoPainel,
        organizadorEmMassa, confirmarEmMassa, duplicar, duplicarSeleccionadas, toggle, todasSel, algumasSel, toggleGrupo, seleccionarVisiveis,
        apagarSeleccionadas,
        carregar, marcar, definirData, gerar, guardar, adicionar, apagar, imprimir, finalizar,
        dia: rpDia, curta: rpCurta,
      };
    },
  });
}
