/* global frappe, Vue, cq */
// Turmas — navegar pelas turmas do ano e gerir cada uma num só ecrã (Vue 3 CDN, sem build).
// Servidor: turmas.py (mesmas regras do formulário da Turma). /app/turmas/<turma> abre essa turma.

frappe.pages['turmas'].on_page_load = function (wrapper) {
  frappe.ui.make_app_page({ parent: wrapper, title: __('Turmas'), single_column: true });

  function _mountApp() {
    const mount = document.createElement('div');
    wrapper.querySelector('.page-content').appendChild(mount);
    wrapper.tuApp = createTurmasApp().mount(mount);
    wrapper.tuApp.seguirRota();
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

frappe.pages['turmas'].on_page_show = function (wrapper) {
  if (wrapper.tuApp && wrapper.tuApp.seguirRota) wrapper.tuApp.seguirRota(true);
};

function createTurmasApp() {
  const { createApp, ref, computed, onMounted } = Vue;
  const API = 'portal.catequese.page.turmas.turmas.';
  const PAUTA = ['', 'Transita', 'Permanece', 'Desistente'];
  const RENOV = ['', 'Sim', 'Não', 'Isento'];
  const ESTADOS = ['Activo', 'Pendente', 'Inativo'];

  return createApp({
    template: `
<div id="tu-app">
  <!-- ══ Página principal: todas as turmas ══ -->
  <template v-if="!sel">
    <div class="tu-head">
      <div>
        <h1>🏫 Turmas</h1>
        <p class="tu-muted">Todas as turmas de {{ ano }}. Abra uma para tratar dos catecúmenos, pauta, renovações e movimentos.</p>
      </div>
      <div class="tu-head-accoes">
        <select class="tu-select" v-model="ano" @change="carregarLista(true)" title="Ano lectivo">
          <option v-for="a in lista.anos || []" :key="a" :value="a">{{ a }}</option>
        </select>
        <button class="tu-btn tu-btn-primario" @click="novaTurma()">＋ Nova turma</button>
        <button class="tu-btn" @click="imprimirListas" :disabled="!turmasVis.length" title="Listas de nomes das turmas do filtro, com catequistas e sala">🖨 Listas</button>
        <button class="tu-btn" @click="recarregar" :disabled="aCarregar" title="Recarregar">↻</button>
      </div>
    </div>

    <div class="tu-card tu-filtros-main">
      <input class="tu-search tu-search-grande" v-model="busca" placeholder="🔍 Procurar turma, catequista, catecúmeno, encarregado…">
      <div class="tu-filtros-linha">
        <select class="tu-select" v-model="filtroEstado">
          <option value="Activo">Activas</option><option value="Inactivo">Encerradas</option><option value="">Todas</option>
        </select>
        <select class="tu-select" v-model="filtroFase">
          <option value="">Todas as fases</option>
          <option v-for="f in fases" :key="f" :value="f">{{ f }}</option>
        </select>
        <select v-if="locais.length > 1" class="tu-select" v-model="filtroLocal">
          <option value="">Todos os locais</option>
          <option v-for="l in locais" :key="l" :value="l">{{ l }}</option>
        </select>
        <span class="tu-espaco"></span>
        <span class="tu-small tu-muted">{{ turmasVis.length }} turma(s) · {{ somaCatecumenos }} catecúmenos</span>
        <span class="tu-vista" role="group" aria-label="Vista">
          <button :class="{ activo: vista === 'cartoes' }" @click="mudarVista('cartoes')" title="Ver em cartões">▦ Cartões</button>
          <button :class="{ activo: vista === 'tabela' }" @click="mudarVista('tabela')" title="Ver em tabela">☰ Tabela</button>
        </span>
      </div>
    </div>

    <button v-if="lista.pendentes" class="tu-card tu-banner-pendentes" @click="abrir(PEND)">
      <span class="tu-banner-i">📥</span>
      <span><b>{{ lista.pendentes }} à espera de turma</b>
        <span class="tu-muted">Sem turma (ou numa turma encerrada): ver sugestões e alocar</span></span>
      <span class="tu-banner-seta">›</span>
    </button>

    <div v-if="aCarregar && !lista.turmas" class="tu-loading"><div class="tu-spinner"></div></div>
    <div v-else-if="!turmasVis.length" class="tu-card tu-vazio">Nenhuma turma com estes filtros.</div>
    <!-- todas juntas, pela ordem do percurso (1ª Fase … 3º Ano de Crisma) -->
    <div v-else-if="vista === 'tabela'" class="tu-card tu-tabela-wrap">
      <table class="tu-tabela-turmas">
        <thead><tr>
          <th>Turma</th><th>Catequista(s)</th><th>Dia · Hora</th><th>Local</th>
          <th class="num">Catec.</th><th class="num">Pauta</th><th class="num">Renov.</th><th class="num">Probl.</th>
        </tr></thead>
        <tbody>
          <tr v-for="x in turmasVis" :key="x.name" :class="{ encerrada: x.status !== 'Activo' }" @click="abrir(x.name)">
            <td data-l="Turma"><b>{{ curto(x) }}</b>
              <span v-if="x.status !== 'Activo'" class="tu-marca off">encerrada</span>
              <div v-for="n in achados(x)" :key="n" class="tu-item-achado">↳ {{ n }}</div></td>
            <td data-l="Catequista(s)">{{ [x.catequista, x.catequista_adj].filter(Boolean).join(' & ') || 'Sem catequista' }}</td>
            <td data-l="Dia · Hora">{{ [x.dia, x.hora].filter(Boolean).join(' · ') || '—' }}</td>
            <td data-l="Local">{{ x.local || '—' }}</td>
            <td data-l="Catecúmenos" class="num"><b>{{ x.total }}</b></td>
            <td data-l="Pauta" class="num"><span v-if="x.pauta && x.pauta.esperados" class="tu-marca"
                :class="x.pauta.feitos === x.pauta.esperados ? 'ok' : 'aviso'">{{ x.pauta.feitos }}/{{ x.pauta.esperados }}</span><span v-else class="tu-muted">—</span></td>
            <td data-l="Renovações" class="num"><span v-if="x.renovacao && x.renovacao.esperados" class="tu-marca"
                :class="x.renovacao.feitos === x.renovacao.esperados ? 'ok' : ''">{{ x.renovacao.feitos }}/{{ x.renovacao.esperados }}</span><span v-else class="tu-muted">—</span></td>
            <td data-l="Problemas" class="num"><span v-if="x.problemas" class="tu-marca erro">⚠ {{ x.problemas }}</span><span v-else class="tu-muted">—</span></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else class="tu-cartoes">
        <button v-for="x in turmasVis" :key="x.name" class="tu-cartao"
                :class="{ encerrada: x.status !== 'Activo' }" @click="abrir(x.name)">
          <div class="tu-item-topo">
            <b>{{ curto(x) }}</b>
            <span class="tu-item-n" :title="x.total + ' catecúmeno(s)'">{{ x.total }}</span>
          </div>
          <div class="tu-item-sub">👤 {{ [x.catequista, x.catequista_adj].filter(Boolean).join(' & ') || 'Sem catequista' }}</div>
          <div class="tu-item-sub">🕘 {{ [x.dia, x.hora, x.local].filter(Boolean).join(' · ') || '—' }}</div>
          <div class="tu-item-marcas">
            <span v-if="x.status !== 'Activo'" class="tu-marca off">encerrada</span>
            <span v-if="x.pauta && x.pauta.esperados" class="tu-marca" :class="x.pauta.feitos === x.pauta.esperados ? 'ok' : 'aviso'"
                  title="Pauta marcada">📝 {{ x.pauta.feitos }}/{{ x.pauta.esperados }}</span>
            <span v-if="x.renovacao && x.renovacao.esperados" class="tu-marca" :class="x.renovacao.feitos === x.renovacao.esperados ? 'ok' : ''"
                  title="Renovações">💳 {{ x.renovacao.feitos }}/{{ x.renovacao.esperados }}</span>
            <span v-if="x.problemas" class="tu-marca erro" title="Problemas nos dados (ver na turma)">⚠ {{ x.problemas }}</span>
          </div>
          <div v-for="n in achados(x)" :key="n" class="tu-item-achado">↳ {{ n }}</div>
        </button>
    </div>
  </template>

  <!-- ══ Uma turma (ou "À espera de turma") ══ -->
  <main v-else class="tu-detalhe">
    <div class="tu-nav">
      <button class="tu-btn" @click="fechar">← Todas as turmas</button>
      <button class="tu-btn" @click="abrirGaveta">☰ Mudar de turma</button>
      <span class="tu-espaco"></span>
      <template v-if="sel !== PEND && planas.length > 1">
        <button class="tu-btn" :disabled="!vizinha(-1)" @click="abrir(vizinha(-1))" :title="vizinha(-1) || ''">‹ Anterior</button>
        <button class="tu-btn" :disabled="!vizinha(1)" @click="abrir(vizinha(1))" :title="vizinha(1) || ''">Seguinte ›</button>
      </template>
    </div>

      <!-- ── À espera de turma ── -->
      <template v-if="sel === PEND">
        <section class="tu-card tu-cabecalho">
          <div class="tu-cab-topo">
            <div>
              <h2>📥 À espera de turma</h2>
              <p class="tu-muted">Catecúmenos Activos ou Pendentes sem turma (ou presos numa turma encerrada).
                A turma sugerida é a da sua fase em {{ ano }} com menos catecúmenos.
                <template v-if="pd && pd.tamanhos.ideal"> Tamanho ideal {{ pd.tamanhos.ideal }}, máximo {{ pd.tamanhos.maximo }}.</template></p>
            </div>
            <div class="tu-cab-accoes">
              <button class="tu-btn tu-btn-primario" @click="alocarLista(pendVis)" :disabled="!comEscolha(pendVis).length">
                ✓ Alocar todos com turma ({{ comEscolha(pendVis).length }})</button>
            </div>
          </div>
        </section>

        <div v-if="!pd" class="tu-loading"><div class="tu-spinner"></div></div>
        <section v-else-if="!pd.pendentes.length" class="tu-card"><div class="tu-vazio">🎉 Ninguém à espera de turma.</div></section>
        <template v-else>
          <div class="tu-barra tu-card">
            <input class="tu-search tu-search-pequena" v-model="buscaP" placeholder="Procurar nome, encarregado, fase…">
            <span class="tu-espaco"></span>
            <template v-if="marcadasP.length">
              <b>{{ marcadasP.length }} seleccionado(s)</b>
              <select class="tu-select" @change="mudarEscolha($event)">
                <option value="__">Pôr na turma…</option>
                <option v-for="x in pd.turmas" :key="x.name" :value="x.name">{{ x.name }} ({{ projeccao(x) }}){{ catequistas(x) ? ' — ' + catequistas(x) : '' }}</option>
              </select>
              <button class="tu-btn tu-btn-primario" @click="alocarLista(pd.pendentes.filter((r) => marcadasP.includes(r.name)))">✓ Alocar seleccionados</button>
              <button class="tu-btn" @click="mudarEstadoP(pd.pendentes.filter((r) => marcadasP.includes(r.name)))">Estado / obs…</button>
              <button class="tu-link" @click="marcadasP = []">limpar</button>
            </template>
          </div>

          <section v-for="g in gruposP" :key="g.fase" class="tu-card tu-grupo-pend">
            <div class="tu-grupo-pend-topo">
              <div>
                <b>{{ g.fase || 'Sem fase' }}</b> <span class="tu-muted tu-small">{{ g.linhas.length }} à espera</span>
                <div class="tu-turmas-fase">
                  <span v-for="x in turmasDaFase(g.fase)" :key="x.name" class="tu-marca tu-marca-turma"
                        :class="{ erro: pd.tamanhos.maximo && projeccao(x) > pd.tamanhos.maximo, ok: projeccao(x) <= (pd.tamanhos.ideal || 999) }"
                        :title="x.total + ' agora → ' + projeccao(x) + ' com as escolhas desta página'">
                    <span>{{ curto(x) }} · {{ x.total }}<template v-if="projeccao(x) !== x.total"> → {{ projeccao(x) }}</template></span>
                    <span class="tu-marca-cat">👤 {{ catequistas(x) || 'Sem catequista' }}</span></span>
                  <span v-if="g.fase && !turmasDaFase(g.fase).length" class="tu-aviso tu-small">Não há turma activa desta fase em {{ ano }}.</span>
                  <span v-if="!g.fase" class="tu-muted tu-small">Sem fase no registo: escolha a turma à mão (a fase passa a ser a da turma).</span>
                </div>
              </div>
              <div class="tu-cab-accoes">
                <button v-if="g.fase" class="tu-btn" @click="novaTurma(g.fase, true)">＋ Nova turma</button>
                <button class="tu-btn" @click="alocarLista(g.linhas)" :disabled="!comEscolha(g.linhas).length">✓ Alocar estes ({{ comEscolha(g.linhas).length }})</button>
              </div>
            </div>
            <table class="tu-tabela">
              <thead><tr>
                <th class="tu-c-check"><input type="checkbox" :checked="g.linhas.every((r) => marcadasP.includes(r.name))"
                       @change="marcarGrupo(g, $event.target.checked)"></th>
                <th>Catecúmeno</th><th>Encarregado</th><th>Turma</th><th></th>
              </tr></thead>
              <tbody>
                <tr v-for="r in g.linhas" :key="r.name" :class="{ marcada: marcadasP.includes(r.name) }">
                  <td class="tu-c-check"><input type="checkbox" :value="r.name" v-model="marcadasP"></td>
                  <td class="tu-c-nome" data-rotulo="">
                    <a :href="'/app/catecumeno/' + encodeURIComponent(r.name)">{{ r.name }}</a>
                    <div class="tu-small tu-muted">
                      {{ r.idade ? r.idade + ' anos' : 'idade?' }}{{ r.sexo ? ' · ' + (r.sexo === 'Masculino' ? 'M' : 'F') : '' }}
                      · {{ r.status }} · desde {{ data(r.creation) }}
                    </div>
                    <div v-if="r.turma_encerrada" class="tu-small tu-aviso">preso na turma encerrada {{ r.turma_encerrada }}</div>
                    <div v-if="r.observacoes" class="tu-small tu-obs-linha" :title="r.observacoes">📝 {{ r.observacoes }}</div>
                  </td>
                  <td data-rotulo="Encarregado">
                    <div>{{ r.encarregado || '—' }}</div>
                    <div class="tu-small" v-html="r.contacto ? tel(r.contacto) : '<span class=tu-aviso>sem contacto</span>'"></div>
                  </td>
                  <td data-rotulo="Turma">
                    <select class="tu-select tu-select-celula tu-select-turma" v-model="escolha[r.name]">
                      <option value="">— escolher —</option>
                      <optgroup v-if="turmasDaFase(r.fase).length" :label="r.fase">
                        <option v-for="x in turmasDaFase(r.fase)" :key="x.name" :value="x.name">{{ curto(x) }} ({{ projeccao(x) }}){{ catequistas(x) ? ' — ' + catequistas(x) : '' }}</option>
                      </optgroup>
                      <optgroup label="Outras fases">
                        <option v-for="x in pd.turmas.filter((y) => y.fase !== r.fase)" :key="x.name" :value="x.name">{{ curto(x) }} ({{ projeccao(x) }}){{ catequistas(x) ? ' — ' + catequistas(x) : '' }}</option>
                      </optgroup>
                    </select>
                    <div v-if="escolha[r.name] && escolha[r.name] === r.sugestao" class="tu-small tu-muted">sugerida</div>
                    <div v-else-if="escolha[r.name] && faseDe(escolha[r.name]) !== r.fase" class="tu-small tu-aviso">outra fase: passa a {{ faseDe(escolha[r.name]) }}</div>
                  </td>
                  <td class="tu-c-accoes">
                    <button class="tu-btn" :disabled="!escolha[r.name]" @click="alocarLista([r])" title="Alocar já">✓</button>
                    <button class="tu-btn" @click="mudarEstadoP([r])" title="Desistiu, transferido, pendente… com observação">⋯</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        </template>
      </template>

      <div v-else-if="!t" class="tu-loading"><div class="tu-spinner"></div></div>
      <template v-else>
        <section class="tu-card tu-cabecalho">
          <div class="tu-cab-topo">
            <div>
              <div class="tu-pills">
                <span class="tu-pill" :class="T.status === 'Activo' ? 'ok' : 'off'">{{ T.status === 'Activo' ? 'Activa' : 'Encerrada' }}</span>
                <span class="tu-pill">{{ T.ano_lectivo }}</span>
                <span class="tu-pill">{{ T.fase }}</span>
                <span v-if="t.fase.fase_de_sacramento" class="tu-pill sac">✝ {{ t.fase.sacramento }}</span>
              </div>
              <h2>{{ T.name }}</h2>
              <p class="tu-muted">
                {{ [T.dia, T.hora, T.local].filter(Boolean).join(' · ') || 'Dia, hora e local por definir' }}
                <template v-if="T.catecismo"> · 📖 {{ T.catecismo }}</template>
              </p>
              <p class="tu-catequistas">
                <span v-if="T.catequista">👤 <a :href="'/app/catequista/' + encodeURIComponent(T.catequista)">{{ T.catequista }}</a>
                  <span v-if="T.contacto" v-html="tel(T.contacto)"></span></span>
                <span v-if="T.catequista_adj">👤 <a :href="'/app/catequista/' + encodeURIComponent(T.catequista_adj)">{{ T.catequista_adj }}</a>
                  <span v-if="T.contacto_adj" v-html="tel(T.contacto_adj)"></span></span>
                <span v-if="!T.catequista && !T.catequista_adj" class="tu-aviso">Sem catequista</span>
              </p>
              <p v-if="T.observacoes" class="tu-obs">{{ T.observacoes }}</p>
            </div>
            <div class="tu-cab-accoes">
              <button class="tu-btn" @click="editarTurma">✏️ Editar</button>
              <button class="tu-btn" @click="imprimirTurma">🖨 Imprimir</button>
              <button class="tu-btn" @click="formulario" title="Abrir o formulário nativo da Turma">↗ Formulário</button>
            </div>
          </div>
          <div v-if="t.apuramento" class="tu-faixa info">
            Esta turma já foi apurada em <a :href="'/app/apuramento-de-turmas/' + encodeURIComponent(t.apuramento)">{{ t.apuramento }}</a>:
            mudar a pauta aqui já não altera o apuramento.
          </div>
          <div v-else-if="T.status !== 'Activo'" class="tu-faixa info">Turma encerrada: fica como histórico. Não se acrescentam catecúmenos.</div>
        </section>

        <div class="tu-kpis">
          <div class="tu-kpi"><b>{{ C.activos }}</b><span>activos</span>
            <small v-if="C.pendentes" class="tu-aviso">+{{ C.pendentes }} pendente(s)</small></div>
          <div class="tu-kpi"><b>{{ C.masculino }}<small> / {{ C.feminino }}</small></b><span>rapazes / raparigas</span></div>
          <div class="tu-kpi"><b>{{ idadeTipica || '—' }}</b><span>idade típica</span></div>
          <div v-if="C.pauta" class="tu-kpi" :class="{ completo: C.pauta.esperados && C.pauta.feitos === C.pauta.esperados }">
            <b>{{ C.pauta.feitos }}<small>/{{ C.pauta.esperados }}</small></b><span>pauta marcada</span>
            <i><em :style="{ width: pct(C.pauta) + '%' }"></em></i></div>
          <div v-if="C.renovacao" class="tu-kpi" :class="{ completo: C.renovacao.esperados && C.renovacao.feitos === C.renovacao.esperados }">
            <b>{{ C.renovacao.feitos }}<small>/{{ C.renovacao.esperados }}</small></b><span>renovaram</span>
            <i><em :style="{ width: pct(C.renovacao) + '%' }"></em></i></div>
          <div class="tu-kpi"><b>{{ C.fichas }}<small>/{{ C.total }}</small></b><span>fichas entregues</span></div>
        </div>

        <!-- Problemas nos dados desta turma (Qualidade dos Dados) -->
        <section v-if="t.problemas.length" class="tu-card tu-problemas">
          <div class="tu-problemas-titulo">⚠ Problemas nos dados desta turma
            <a href="/app/qualidade-dados" class="tu-small">ver todos em Qualidade dos Dados</a></div>
          <div v-for="p in t.problemas" :key="p.chave" class="tu-problema">
            <div>
              <b>{{ p.titulo }}</b> <span class="tu-muted tu-small">{{ p.descricao }}</span>
              <ul><li v-for="r in p.registos" :key="r.name">{{ r.texto }}</li></ul>
            </div>
            <button v-if="p.rotulo" class="tu-btn" @click="corrigir(p)">{{ p.rotulo }}</button>
          </div>
        </section>

        <!-- Catecúmenos -->
        <section class="tu-card">
          <div class="tu-barra">
            <input class="tu-search tu-search-pequena" v-model="buscaT" placeholder="Procurar na turma…">
            <span class="tu-espaco"></span>
            <div class="tu-colunas">
              <button class="tu-btn" @click.stop="verColunas = !verColunas" title="Escolher as colunas a mostrar">▤ Colunas ▾</button>
              <div v-if="verColunas" class="tu-colunas-menu" @click.stop>
                <label v-for="c in COLUNAS.filter((c) => !(t.sem_pauta && c.pauta))" :key="c.id">
                  <input type="checkbox" :checked="col(c.id)" @change="alternarColuna(c.id)"> {{ c.rotulo }}</label>
                <button class="tu-link" @click="repoColunas">mostrar todas</button>
              </div>
            </div>
            <button class="tu-btn tu-btn-primario" @click="adicionar" :disabled="T.status !== 'Activo'"
                    :title="T.status !== 'Activo' ? 'Turma encerrada' : 'Acrescentar catecúmenos sem turma'">＋ Acrescentar</button>
          </div>

          <div v-if="marcadas.length" class="tu-barra tu-barra-massa">
            <b>{{ marcadas.length }} seleccionado(s)</b>
            <select v-if="!t.sem_pauta" class="tu-select" @change="emMassa('pre_avaliacao', $event)">
              <option value="__">Pauta…</option><option value="Transita">Transita</option>
              <option value="Permanece">Permanece</option><option value="">(limpar)</option>
            </select>
            <select class="tu-select" @change="emMassa('estado', $event)">
              <option value="__">Estado…</option><option v-for="e in ESTADOS" :key="e" :value="e">{{ e }}</option>
            </select>
            <select v-if="!t.sem_pauta" class="tu-select" @change="emMassa('renovacao', $event)">
              <option value="__">Renovação…</option><option value="Sim">Sim</option><option value="Isento">Isento</option>
              <option value="Não">Não</option><option value="">(limpar)</option>
            </select>
            <button class="tu-btn" @click="moverMarcadas">↔ Mover para…</button>
            <button class="tu-btn tu-btn-perigo" @click="sairMarcadas">⎋ Saiu…</button>
            <button class="tu-link" @click="marcadas = []">limpar selecção</button>
          </div>

          <div v-if="!activas.length" class="tu-vazio">Nenhum catecúmeno{{ buscaT ? ' com esta procura' : '' }}.</div>
          <table v-else class="tu-tabela">
            <thead><tr>
              <th class="tu-c-check"><input type="checkbox" :checked="todasMarcadas" @change="marcarTodas($event.target.checked)"></th>
              <th>Catecúmeno</th><th v-if="col('encarregado')">Encarregado</th><th v-if="col('estado')">Estado</th>
              <th v-if="!t.sem_pauta && col('pauta')">Pauta</th><th v-if="!t.sem_pauta && col('renovacao')">Renovação</th>
              <th v-if="col('faltas')" title="Faltas">Faltas</th><th v-if="col('ficha')" title="Ficha entregue">Ficha</th><th></th>
            </tr></thead>
            <tbody>
              <tr v-for="(r, i) in activas" :key="r.name" :class="{ marcada: marcadas.includes(r.name) }">
                <td class="tu-c-check"><input type="checkbox" :value="r.name" v-model="marcadas"></td>
                <td class="tu-c-nome" data-rotulo="">
                  <span class="tu-n">{{ i + 1 }}.</span>
                  <a v-if="r.existe" :href="'/app/catecumeno/' + encodeURIComponent(r.catecumeno)">{{ r.catecumeno }}</a>
                  <span v-else class="tu-aviso" title="Este nome já não existe como catecúmeno (ver problemas acima)">{{ r.catecumeno }} ⚠</span>
                  <button v-if="info(r).length" class="tu-info" :title="info(r).map((x) => x[0] + ': ' + x[1]).join('\\n')"
                          @click="mostrarInfo(r)">ⓘ</button>
                  <div class="tu-small tu-muted">
                    {{ r.idade ? r.idade + ' anos' : '' }}{{ r.sexo ? ' · ' + (r.sexo === 'Masculino' ? 'M' : 'F') : '' }}
                    <span v-if="sacs(r)" :title="'Sacramentos: ' + sacs(r)"> · ✝ {{ sacs(r) }}</span>
                    <span v-if="r.transita_automatico" class="tu-marca aviso" title="Desceu de fase por não ter recebido o sacramento: transita automaticamente">auto</span>
                    <a v-if="r.renov_anterior && col('renov_ant')" href="/app/renovacoes" class="tu-renov-ant"
                       :title="'Não renovou em ' + t.ano_anterior + '. Só para lembrar: não conta na renovação deste ano. Regista-se em Renovações, separador «De ' + t.ano_anterior + '».'">renovação {{ t.ano_anterior }}</a>
                  </div>
                </td>
                <td v-if="col('encarregado')" data-rotulo="Encarregado">
                  <div>{{ r.encarregado || '—' }}</div>
                  <div class="tu-small" v-html="r.contacto ? tel(r.contacto) : '<span class=tu-aviso>sem contacto</span>'"></div>
                </td>
                <td v-if="col('estado')" data-rotulo="Estado">
                  <select class="tu-select tu-select-celula" :class="'e-' + (r.estado || '').toLowerCase()" :value="r.estado"
                          @change="mudar(r, 'estado', $event.target.value)">
                    <option v-for="e in ESTADOS" :key="e" :value="e">{{ e }}</option>
                  </select>
                </td>
                <td v-if="!t.sem_pauta && col('pauta')" data-rotulo="Pauta">
                  <select class="tu-select tu-select-celula" :class="'p-' + (r.pre_avaliacao || 'vazio').toLowerCase()" :value="r.pre_avaliacao || ''"
                          @change="mudarPauta(r, $event)" :title="motivo(r)">
                    <option v-for="p in PAUTA" :key="p" :value="p">{{ p || '—' }}</option>
                  </select>
                </td>
                <td v-if="!t.sem_pauta && col('renovacao')" data-rotulo="Renovação">
                  <span v-if="naoRenova(r)" class="tu-muted" title="Desistente na pauta: não se espera renovação">não se aplica</span>
                  <select v-else class="tu-select tu-select-celula" :class="'r-' + (r.renovacao || 'vazio').toLowerCase()" :value="r.renovacao || ''"
                          @change="mudar(r, 'renovacao', $event.target.value)"
                          :title="r.renovacao === 'Sim' ? dinheiro(r.valor_renovacao) + (r.renovacao_coordenacao ? ' · coord.' : '') : ''">
                    <option v-for="p in RENOV" :key="p" :value="p">{{ p || '—' }}</option>
                  </select>
                </td>
                <td v-if="col('faltas')" data-rotulo="Faltas">
                  <input class="tu-num" type="number" min="0" :value="r.nr_de_faltas || 0"
                         @change="mudar(r, 'nr_de_faltas', parseInt($event.target.value || 0, 10))">
                </td>
                <td v-if="col('ficha')" data-rotulo="Ficha">
                  <input type="checkbox" :checked="!!r.ficha_de_catecumeno" @change="mudar(r, 'ficha_de_catecumeno', $event.target.checked ? 1 : 0)">
                </td>
                <td class="tu-c-accoes"><button class="tu-link" @click="editarLinha(r)" title="Todos os campos">✎</button></td>
              </tr>
            </tbody>
          </table>

          <div v-if="historico.length" class="tu-historico">
            <button class="tu-link" @click="verHistorico = !verHistorico">
              {{ verHistorico ? '▾' : '▸' }} Histórico: {{ historico.length }} que saíram ou terminaram
            </button>
            <ul v-if="verHistorico">
              <li v-for="r in historico" :key="r.name">
                <a v-if="r.existe" :href="'/app/catecumeno/' + encodeURIComponent(r.catecumeno)">{{ r.catecumeno }}</a>
                <span v-else>{{ r.catecumeno }}</span>
                <span class="tu-marca off">{{ r.status || r.estado }}</span>
                <span v-if="r.pre_avaliacao" class="tu-small tu-muted">pauta: {{ r.pre_avaliacao }}</span>
                <button class="tu-link" @click="editarLinha(r)">✎</button>
              </li>
            </ul>
          </div>
        </section>
      </template>
  </main>

  <!-- ══ Gaveta: mudar de turma sem voltar à página principal ══ -->
  <div v-if="gaveta" class="tu-gaveta-fundo" @click="gaveta = false"></div>
  <aside class="tu-gaveta" :class="{ aberta: gaveta }" @keydown.esc="gaveta = false">
    <div class="tu-gaveta-topo">
      <b>Turmas de {{ ano }}</b>
      <button class="tu-link" @click="gaveta = false" title="Fechar">✕</button>
    </div>
    <div class="tu-filtros">
      <input ref="buscaGaveta" class="tu-search" v-model="busca" placeholder="Procurar turma, catequista, catecúmeno…">
      <div class="tu-filtros-linha">
        <select class="tu-select" v-model="filtroEstado">
          <option value="Activo">Activas</option><option value="Inactivo">Encerradas</option><option value="">Todas</option>
        </select>
        <select class="tu-select" v-model="filtroFase">
          <option value="">Todas as fases</option>
          <option v-for="f in fases" :key="f" :value="f">{{ f }}</option>
        </select>
      </div>
    </div>
    <div class="tu-grupos">
      <button class="tu-item tu-item-pendentes" :class="{ activo: sel === PEND, vazio: !lista.pendentes }" @click="escolherNaGaveta(PEND)">
        <div class="tu-item-topo">
          <b>📥 À espera de turma</b>
          <span class="tu-item-n" :class="{ aviso: lista.pendentes }">{{ lista.pendentes || 0 }}</span>
        </div>
      </button>
      <div v-if="!turmasVis.length" class="tu-vazio">Nenhuma turma com estes filtros.</div>
      <div v-for="g in grupos" :key="g.fase" class="tu-grupo">
        <div class="tu-grupo-titulo"><span>{{ g.fase || 'Sem fase' }}</span><span class="tu-conta">{{ g.turmas.length }}</span></div>
        <button v-for="x in g.turmas" :key="x.name" class="tu-item"
                :class="{ activo: x.name === sel, encerrada: x.status !== 'Activo' }" @click="escolherNaGaveta(x.name)">
          <div class="tu-item-topo">
            <b>{{ curto(x) }}</b>
            <span class="tu-item-n">{{ x.total }}</span>
          </div>
          <div class="tu-item-sub">{{ [x.catequista, x.catequista_adj].filter(Boolean).join(' & ') || 'Sem catequista' }}</div>
          <div v-for="n in achados(x)" :key="n" class="tu-item-achado">↳ {{ n }}</div>
        </button>
      </div>
    </div>
  </aside>
</div>`,

    setup() {
      const lista = ref({});
      const ano = ref('');
      const aCarregar = ref(false);
      const busca = ref('');
      const filtroEstado = ref('Activo');
      const filtroFase = ref('');
      const filtroLocal = ref('');
      const sel = ref('');
      const t = ref(null);
      const buscaT = ref('');
      const marcadas = ref([]);
      const verHistorico = ref(false);
      // À espera de turma
      const PEND = '__pendentes__';
      const pd = ref(null);          // get_pendentes
      const escolha = ref({});       // catecúmeno → turma escolhida (começa na sugerida)
      const marcadasP = ref([]);
      const buscaP = ref('');

      // ── Lista ──
      function carregarLista(mudouAno) {
        aCarregar.value = true;
        return frappe.call({ method: API + 'get_lista', args: { ano: ano.value || null } })
          .then((r) => {
            lista.value = r.message || {};
            ano.value = lista.value.ano;
            if (mudouAno && sel.value === PEND) carregarPendentes();
            else if (mudouAno && sel.value && !(lista.value.turmas || []).some((x) => x.name === sel.value)) fechar();
          })
          .always(() => { aCarregar.value = false; });
      }
      function recarregar() {
        carregarLista();
        if (sel.value === PEND) carregarPendentes();
        else if (sel.value) carregarTurma(sel.value);
      }

      // ── À espera de turma ──
      function carregarPendentes() {
        return frappe.call({ method: API + 'get_pendentes', args: { ano: ano.value || null } }).then((r) => {
          pd.value = r.message;
          // mantém as escolhas feitas à mão (se a turma ainda existir); os outros ficam com a sugerida
          const validas = new Set(pd.value.turmas.map((x) => x.name));
          const e = {};
          pd.value.pendentes.forEach((p) => {
            const antes = escolha.value[p.name];
            e[p.name] = antes && validas.has(antes) ? antes : (p.sugestao || '');
          });
          escolha.value = e;
          marcadasP.value = marcadasP.value.filter((n) => n in e);
        });
      }
      const turmasDaFase = (f) => (f && pd.value ? pd.value.turmas.filter((x) => x.fase === f) : []);
      // "Neide Bernardo Murrure & Cássia Elisio" → "Neide Murrure & Cássia Elisio" (primeiro e último nome)
      const nomeCurto = (n) => { const p = String(n).trim().split(/\s+/); return p.length > 2 ? p[0] + ' ' + p[p.length - 1] : p.join(' '); };
      const catequistas = (x) => [x.catequista, x.catequista_adj].filter(Boolean).map(nomeCurto).join(' & ');
      const faseDe = (nome) => ((pd.value && pd.value.turmas.find((x) => x.name === nome)) || {}).fase;
      // quantos ficam na turma com as escolhas desta página (antes de alocar)
      const projeccao = (x) => x.total + Object.values(escolha.value).filter((n) => n === x.name).length;
      const pendVis = computed(() => ((pd.value && pd.value.pendentes) || []).filter((r) =>
        cq.contem([r.name, r.encarregado, r.contacto, r.fase, r.turma_encerrada], buscaP.value)));
      const gruposP = computed(() => ((pd.value && pd.value.fases) || [])
        .map((f) => ({ fase: f, linhas: pendVis.value.filter((r) => (r.fase || '') === f) }))
        .filter((g) => g.linhas.length));
      const comEscolha = (ls) => ls.filter((r) => escolha.value[r.name]);
      function marcarGrupo(g, sim) {
        const nomes = g.linhas.map((r) => r.name);
        marcadasP.value = sim ? [...new Set(marcadasP.value.concat(nomes))] : marcadasP.value.filter((n) => !nomes.includes(n));
      }
      function mudarEscolha(ev) {
        const v = ev.target.value;
        ev.target.value = '__';
        if (v === '__') return;
        const e = Object.assign({}, escolha.value);
        marcadasP.value.forEach((n) => { e[n] = v; });
        escolha.value = e;
      }
      function alocarLista(ls) {
        const alvo = comEscolha(ls);
        if (!alvo.length) return;
        const alocacoes = {};
        alvo.forEach((r) => { alocacoes[r.name] = escolha.value[r.name]; });
        const nTurmas = new Set(Object.values(alocacoes)).size;
        const fazer = () => frappe.call({ method: API + 'alocar', args: { alocacoes }, freeze: true, freeze_message: __('A alocar...') })
          .then((r) => {
            frappe.show_alert({ message: __('{0} alocado(s) em {1} turma(s)', [r.message.alocados, r.message.turmas.length]), indicator: 'green' });
            marcadasP.value = marcadasP.value.filter((n) => !(n in alocacoes));
            carregarPendentes();
            carregarLista();
          });
        if (alvo.length === 1) fazer();
        else frappe.confirm(__('Alocar {0} catecúmeno(s) em {1} turma(s)?', [alvo.length, nTurmas]), fazer);
      }
      // Desistiu / transferido / pendente / activo, com observação que fica no registo do catecúmeno
      function mudarEstadoP(ls) {
        if (!ls.length) return;
        const um = ls.length === 1 ? ls[0] : null;
        const OPCOES = [
          { value: 'Inactivo', label: __('Inactivo — desistiu / não vem mais') },
          { value: 'Transferido', label: __('Transferido — mudou de paróquia') },
          { value: 'Pendente', label: __('Pendente — falta algo (documentos, confirmação…)') },
          { value: 'Activo', label: __('Activo') },
        ];
        const d = new frappe.ui.Dialog({
          title: um ? um.name : __('{0} catecúmeno(s)', [ls.length]),
          fields: [
            { fieldname: 'estado', fieldtype: 'Select', label: __('Estado'), reqd: 1, options: OPCOES,
              default: um ? um.status : 'Inactivo',
              description: __('Inactivo e Transferido saem desta lista; Pendente e Activo continuam à espera de turma.') },
            { fieldname: 'observacao', fieldtype: 'Small Text', label: __('Observação'),
              description: __('Fica no início das Observações do catecúmeno, com a data. Obrigatória para Inactivo e Transferido.') },
            ...(um && um.observacoes ? [{ fieldname: 'actuais', fieldtype: 'HTML',
              options: `<div class="text-muted small" style="white-space:pre-line;max-height:140px;overflow:auto">
                <b>${__('Observações actuais')}:</b>\n${cq.esc(um.observacoes)}</div>` }] : []),
          ],
          primary_action_label: __('Guardar'),
          primary_action(v) {
            const obs = (v.observacao || '').trim();
            if (['Inactivo', 'Transferido'].includes(v.estado) && !obs) {
              frappe.msgprint(__('Escreva o motivo.'));
              return;
            }
            if (um && v.estado === um.status && !obs) { d.hide(); return; }
            frappe.call({ method: API + 'mudar_estado', freeze: true,
              args: { catecumenos: ls.map((r) => r.name), estado: v.estado, observacao: obs } })
              .then((r) => {
                d.hide();
                frappe.show_alert({ message: __('{0} catecúmeno(s): {1}', [r.message.feitos, __(r.message.estado)]), indicator: 'green' });
                marcadasP.value = marcadasP.value.filter((n) => !ls.some((x) => x.name === n));
                carregarPendentes();
                carregarLista();
              });
          },
        });
        d.show();
      }

      const data = (x) => (x ? frappe.datetime.str_to_user(String(x).split(' ')[0]) : '—');

      const fases = computed(() => [...new Set((lista.value.turmas || []).map((x) => x.fase).filter(Boolean))]);
      const locais = computed(() => [...new Set((lista.value.turmas || []).map((x) => x.local).filter(Boolean))].sort());
      const bateTurma = (x) => cq.contem([x.name, x.fase, x.catequista, x.catequista_adj, x.local, x.dia], busca.value);
      const achados = (x) => {
        if (!busca.value.trim() || bateTurma(x)) return [];
        return (x.nomes || []).filter((n) => cq.contem(n, busca.value)).slice(0, 3).map((n) => n[0]);
      };
      const turmasVis = computed(() => (lista.value.turmas || []).filter((x) =>
        (!filtroEstado.value || x.status === filtroEstado.value || (filtroEstado.value === 'Inactivo' && x.status !== 'Activo'))
        && (!filtroFase.value || x.fase === filtroFase.value)
        && (!filtroLocal.value || x.local === filtroLocal.value)
        && (bateTurma(x) || achados(x).length)));
      const grupos = computed(() => {
        const m = [];
        turmasVis.value.forEach((x) => {
          let g = m.find((y) => y.fase === x.fase);
          if (!g) m.push(g = { fase: x.fase, turmas: [] });
          g.turmas.push(x);
        });
        return m;
      });
      const somaCatecumenos = computed(() => turmasVis.value.reduce((s, x) => s + (x.total || 0), 0));
      // ── navegar entre turmas: gaveta, anterior / seguinte ──
      const gaveta = ref(false);
      const buscaGaveta = ref(null);
      let scrollPrincipal = 0;      // ao voltar à página principal, fica-se onde se estava
      function abrirGaveta() {
        gaveta.value = true;
        setTimeout(() => {
          const el = buscaGaveta.value;
          if (el && !(frappe.utils.is_xs() || frappe.utils.is_sm())) el.focus();
          const activo = document.querySelector('.tu-gaveta .tu-item.activo');
          if (activo) activo.scrollIntoView({ block: 'center' });
        }, 50);
      }
      function escolherNaGaveta(nome) {
        gaveta.value = false;
        abrir(nome);
      }
      // as turmas pela ordem em que se vêem (com os filtros), para "Anterior" / "Seguinte"
      const planas = computed(() => turmasVis.value.map((x) => x.name));
      const vizinha = (d) => {
        const i = planas.value.indexOf(sel.value);
        return i < 0 ? '' : (planas.value[i + d] || '');
      };
      // "2026 3º Ano de Crisma T1" → "3º Ano de Crisma T1" (o ano já está no filtro)
      const curto = (x) => String(x.name).replace(new RegExp('^' + String(lista.value.ano || '') + '\\s+'), '');

      // ── Turma ──
      function carregarTurma(nome) {
        return frappe.call({ method: API + 'get_turma', args: { nome } }).then((r) => {
          if (sel.value === nome) t.value = r.message;
        });
      }
      function abrir(nome, semHistorico) {
        if (!nome) return;
        if (!sel.value) scrollPrincipal = window.scrollY;
        gaveta.value = false;
        if (nome === PEND) {
          sel.value = PEND;
          t.value = null;
          marcadas.value = [];
          if (!semHistorico && window.location.pathname !== '/app/turmas/pendentes') {
            window.history.replaceState(null, null, '/app/turmas/pendentes');
          }
          carregarPendentes();
          window.scrollTo(0, 0);
          return;
        }
        if (sel.value !== nome) {
          sel.value = nome;
          t.value = null;
          marcadas.value = [];
          buscaT.value = '';
          verHistorico.value = false;
        }
        // Abrir por aqui volta a desviar o formulário nativo desta turma para a página
        if (sessionStorage.getItem('cq-turma-nativo') === nome) sessionStorage.removeItem('cq-turma-nativo');
        const url = '/app/turmas/' + encodeURIComponent(nome);
        if (!semHistorico && window.location.pathname !== url) window.history.replaceState(null, null, url);
        carregarTurma(nome);
        window.scrollTo(0, 0);
      }
      function fechar() {
        sel.value = '';
        t.value = null;
        marcadas.value = [];
        gaveta.value = false;
        window.history.replaceState(null, null, '/app/turmas');
        Vue.nextTick(() => window.scrollTo(0, scrollPrincipal));
      }
      // /app/turmas/<turma>: abre essa turma (ao entrar na página ou ao voltar a ela)
      function seguirRota(voltou) {
        const rota = frappe.get_route() || [];
        const nome = rota.slice(1).join('/');
        // voltou do formulário nativo: os links para esta turma voltam a abrir a página
        if (nome && sessionStorage.getItem('cq-turma-nativo') === nome) sessionStorage.removeItem('cq-turma-nativo');
        if (voltou) carregarLista();
        if (nome === 'pendentes') { abrir(PEND, true); return; }
        if (nome && nome !== sel.value) abrir(nome, true);
        else if (nome && voltou) carregarTurma(nome);
      }

      const T = computed(() => (t.value && t.value.turma) || {});
      const C = computed(() => (t.value && t.value.contagens) || {});
      const bateLinha = (r) => cq.contem([r.catecumeno, r.encarregado, r.contacto, r.padrinhos], buscaT.value);
      const activas = computed(() => ((t.value && t.value.linhas) || []).filter((r) => r.activa && bateLinha(r)));
      const historico = computed(() => ((t.value && t.value.linhas) || []).filter((r) => !r.activa && bateLinha(r)));
      const todasMarcadas = computed(() => activas.value.length > 0 && activas.value.every((r) => marcadas.value.includes(r.name)));
      const marcarTodas = (sim) => { marcadas.value = sim ? activas.value.map((r) => r.name) : []; };
      const idadeTipica = computed(() => {
        const idades = activas.value.map((r) => r.idade).filter((x) => x > 0).sort((a, b) => a - b);
        return idades.length ? idades[Math.floor(idades.length / 2)] : null;
      });

      // ── Gravar ──
      function guardar(alteracoes, msg) {
        return frappe.call({ method: API + 'guardar_linhas', args: { turma: sel.value, alteracoes }, freeze: false })
          .then((r) => {
            t.value = r.message;
            frappe.show_alert({ message: msg || __('Guardado'), indicator: 'green' }, 2);
            actualizarNaLista();
          })
          .fail(() => carregarTurma(sel.value));
      }
      // os números da turma na lista da esquerda
      function actualizarNaLista() {
        const x = (lista.value.turmas || []).find((y) => y.name === sel.value);
        if (!x || !t.value) return;
        Object.assign(x, t.value.contagens, { status: t.value.turma.status, catequista: t.value.turma.catequista,
          catequista_adj: t.value.turma.catequista_adj, dia: t.value.turma.dia, hora: t.value.turma.hora,
          local: t.value.turma.local, problemas: t.value.problemas.reduce((s, p) => s + p.registos.length, 0) });
      }
      function mudar(r, campo, valor) {
        r[campo] = valor;
        guardar({ [r.name]: { [campo]: valor } });
      }
      // Permanece / Desistente: pede o motivo (opcional)
      function pedirMotivo(valor, actual) {
        return new Promise((ok, cancelar) => {
          if (!['Permanece', 'Desistente'].includes(valor)) return ok(null);
          // "feito" antes de esconder: o onhide também corre ao Guardar e não pode cancelar a escolha
          let feito = false;
          const d = new frappe.ui.Dialog({
            title: valor === 'Permanece' ? __('Porque permanece?') : __('Porque desistiu?'),
            fields: [{ fieldname: 'motivo', fieldtype: 'Small Text', label: __('Motivo (opcional)'), default: actual || '' }],
            primary_action_label: __('Guardar'),
            primary_action(v) { feito = true; ok(v.motivo || ''); d.hide(); },
          });
          d.onhide = () => { if (!feito) cancelar(); };
          cq.sugerir(d.fields_dict.motivo, (lista.value.motivos || {})[valor]);
          d.show();
        });
      }
      const campoMotivo = (valor) => (valor === 'Permanece' ? 'motivo_permanencia' : 'motivo_desistencia');
      function mudarPauta(r, ev) {
        const valor = ev.target.value;
        pedirMotivo(valor, r[campoMotivo(valor)]).then((motivo) => {
          const alt = { pre_avaliacao: valor };
          if (motivo !== null) alt[campoMotivo(valor)] = motivo;
          Object.assign(r, alt);
          guardar({ [r.name]: alt });
        }).catch(() => { ev.target.value = r.pre_avaliacao || ''; });
      }
      // Desistente na pauta: não se espera renovação (se já tinha pago, continua a ver-se)
      const naoRenova = (r) => r.pre_avaliacao === 'Desistente' && !['Sim', 'Isento'].includes(r.renovacao);
      function emMassa(campo, ev) {
        const valor = ev.target.value;
        ev.target.value = '__';
        if (valor === '__' || !marcadas.value.length) return;
        const fora = campo === 'renovacao' ? t.value.linhas.filter(naoRenova).map((r) => r.name) : [];
        const nomes = marcadas.value.filter((n) => !fora.includes(n));
        const saltadas = marcadas.value.length - nomes.length;
        if (saltadas) frappe.show_alert({ message: __('{0} desistente(s) ignorado(s): não renovam', [saltadas]), indicator: 'orange' });
        if (!nomes.length) return;
        const fazer = (motivo) => {
          const alt = {};
          nomes.forEach((n) => {
            alt[n] = { [campo]: valor };
            if (motivo) alt[n][campoMotivo(valor)] = motivo;
          });
          guardar(alt, __('{0} linha(s) alteradas', [nomes.length])).then(() => { marcadas.value = []; });
        };
        if (campo === 'pre_avaliacao') pedirMotivo(valor).then(fazer).catch(() => {});
        else fazer(null);
      }

      // Campos dos diálogos: vêm da definição dos DocTypes (servidor: campos_editaveis), por isso um
      // campo novo na Turma ou na linha da turma aparece aqui sem mudar a página.
      const SO_COM_PAUTA = ['pre_avaliacao', 'motivo_permanencia', 'motivo_desistencia',
        'renovacao', 'valor_renovacao', 'data_renovacao', 'renovacao_coordenacao'];
      const ROTULOS = { catequista_adj: __('Catequista adjunto') };   // no DocType os dois chamam-se "Catequista"
      function camposDialogo(defs, valores, esconder) {
        return (defs || []).map((df) => {
          const f = Object.assign({}, df);
          if (ROTULOS[f.fieldname]) f.label = ROTULOS[f.fieldname];
          if (f.label) f.label = __(f.label);
          if (f.fieldname) {
            const v = valores[f.fieldname];
            f.default = v == null ? (f.fieldtype === 'Check' ? 0 : '') : v;
            if ((esconder || []).includes(f.fieldname)) f.hidden = 1;
          }
          return f;
        });
      }

      function editarLinha(r) {
        const d = new frappe.ui.Dialog({
          title: r.catecumeno,
          size: 'large',
          fields: camposDialogo((lista.value.campos || {}).linha, r, t.value.sem_pauta ? SO_COM_PAUTA : []),
          primary_action_label: __('Guardar'),
          primary_action(v) {
            const alt = {};
            Object.keys(v).forEach((k) => {
              const antes = r[k] == null ? '' : r[k];
              const depois = v[k] == null ? '' : v[k];
              if (String(antes) !== String(depois)) alt[k] = v[k];
            });
            d.hide();
            if (Object.keys(alt).length) guardar({ [r.name]: alt });
          },
        });
        // sugestões nos dois motivos da pauta (cada um aparece conforme a pré-avaliação)
        const mot = lista.value.motivos || {};
        cq.sugerir(d.fields_dict.motivo_permanencia, mot.Permanece);
        cq.sugerir(d.fields_dict.motivo_desistencia, mot.Desistente);
        d.show();
      }

      // ── Turma: editar / nova / formulário ──
      const camposTurma = (v) => camposDialogo((lista.value.campos || {}).turma, v);
      function editarTurma() {
        const v = T.value;
        const activos = C.value.total || 0;
        const d = new frappe.ui.Dialog({
          title: v.name,
          fields: camposTurma(v).concat([
            { fieldtype: 'Section Break' },
            { fieldname: 'status', fieldtype: 'Select', label: __('Estado da turma'), options: 'Activo\nInactivo', default: v.status,
              description: activos ? __('Encerrar com {0} catecúmeno(s) activos deixa-os presos numa turma encerrada — normalmente isso faz-se pelo Apuramento.', [activos]) : '' },
          ]),
          primary_action_label: __('Guardar'),
          primary_action(valores) {
            const gravar = () => frappe.call({ method: API + 'guardar_turma', args: { turma: v.name, valores } })
              .then((r) => { d.hide(); t.value = r.message; actualizarNaLista(); frappe.show_alert({ message: __('Turma guardada'), indicator: 'green' }); });
            if (valores.status !== 'Activo' && v.status === 'Activo' && activos) {
              frappe.confirm(__('A turma tem {0} catecúmeno(s) activos. Encerrar mesmo assim?', [activos]), gravar);
            } else gravar();
          },
        });
        d.show();
      }
      // ficar: criada a partir de "À espera de turma" — fica-se lá (a turma nova aparece nas escolhas)
      function novaTurma(faseInicial, ficar) {
        const d = new frappe.ui.Dialog({
          title: __('Nova turma'),
          fields: [
            { fieldname: 'ano_lectivo', fieldtype: 'Link', options: 'Ano Lectivo', label: __('Ano'), reqd: 1, default: ano.value },
            { fieldname: 'fase', fieldtype: 'Link', options: 'Fase', label: __('Fase'), reqd: 1,
              default: (typeof faseInicial === 'string' && faseInicial) || filtroFase.value || '' },
            { fieldtype: 'Section Break' },
          ].concat(camposTurma({})),
          primary_action_label: __('Criar'),
          primary_action(valores) {
            frappe.call({ method: API + 'criar_turma', args: { valores }, freeze: true }).then((r) => {
              d.hide();
              frappe.show_alert({ message: __('Turma {0} criada', [r.message]), indicator: 'green' });
              if (valores.ano_lectivo !== ano.value) ano.value = valores.ano_lectivo;
              filtroEstado.value = 'Activo';
              if (ficar === true) {
                carregarLista();
                carregarPendentes();
              } else {
                carregarLista().then(() => abrir(r.message));
              }
            });
          },
        });
        d.show();
      }
      function formulario() {
        // o formulário nativo desta turma não é desviado para aqui (ver catequese_nav.js)
        sessionStorage.setItem('cq-turma-nativo', sel.value);
        frappe.set_route('Form', 'Turma', sel.value);
      }

      // ── Movimentos ──
      function adicionar() {
        const escolhidos = [];
        const d = new frappe.ui.Dialog({
          title: __('Acrescentar a {0}', [sel.value]),
          fields: [
            { fieldtype: 'HTML', options: `<p class="text-muted small">${__('Só aparecem catecúmenos sem turma activa (os da fase desta turma primeiro). Quem já está noutra turma muda-se com "Mover" nessa turma.')}</p>` },
            { fieldname: 'catecumeno', fieldtype: 'Link', options: 'Catecumeno', label: __('Catecúmeno'),
              get_query: () => ({
                query: 'portal.catequese.queries.catecumenos_livres',
                filters: { excluir: ((t.value && t.value.linhas) || []).map((r) => r.catecumeno).concat(escolhidos), fase: T.value.fase || '' },
              }),
              change() {
                const n = d.get_value('catecumeno');
                if (n && !escolhidos.includes(n)) { escolhidos.push(n); desenhar(); }
                if (n) setTimeout(() => d.set_value('catecumeno', ''), 0);
              } },
            { fieldname: 'escolhidos', fieldtype: 'HTML' },
          ],
          primary_action_label: __('Acrescentar'),
          primary_action() {
            if (!escolhidos.length) return frappe.show_alert({ message: __('Escolha pelo menos um catecúmeno.'), indicator: 'orange' });
            frappe.call({ method: API + 'adicionar', args: { turma: sel.value, catecumenos: escolhidos }, freeze: true })
              .then((r) => {
                d.hide();
                t.value = r.message;
                actualizarNaLista();
                frappe.show_alert({ message: __('{0} acrescentado(s)', [escolhidos.length]), indicator: 'green' });
              });
          },
        });
        function desenhar() {
          const w = d.fields_dict.escolhidos.$wrapper;
          w.html(escolhidos.length
            ? escolhidos.map((n, i) => `<span class="tu-chip">${cq.esc(n)} <a data-i="${i}" title="Tirar">×</a></span>`).join(' ')
            : `<span class="text-muted small">${__('Nenhum escolhido ainda.')}</span>`);
          w.find('a[data-i]').on('click', (e) => { escolhidos.splice(+e.currentTarget.dataset.i, 1); desenhar(); });
        }
        d.show();
        desenhar();
      }
      const linhasMarcadas = () => ((t.value && t.value.linhas) || []).filter((r) => marcadas.value.includes(r.name));
      function moverMarcadas() {
        const nomes = linhasMarcadas().map((r) => r.catecumeno);
        const d = new frappe.ui.Dialog({
          title: __('Mover {0} catecúmeno(s)', [nomes.length]),
          fields: [
            { fieldname: 'nova_turma', fieldtype: 'Link', options: 'Turma', label: __('Para a turma'), reqd: 1,
              get_query: () => ({ filters: { name: ['!=', sel.value], status: 'Activo' } }) },
            { fieldtype: 'HTML', options: `<p class="text-muted small">${nomes.map((n) => cq.esc(n)).join(', ')}<br>${__('Levam os dados deste ano (pauta, renovação, faltas, observações…).')}</p>` },
          ],
          primary_action_label: __('Mover'),
          primary_action(v) {
            frappe.call({ method: API + 'mover', args: { turma: sel.value, catecumenos: JSON.stringify(nomes), nova_turma: v.nova_turma },
              freeze: true, freeze_message: __('A mover...') }).then((r) => {
              d.hide();
              t.value = r.message.turma;
              marcadas.value = [];
              frappe.show_alert({ message: __('{0} movido(s) para {1}', [nomes.length, v.nova_turma]), indicator: 'green' });
              carregarLista();
            });
          },
        });
        d.show();
      }
      function sairMarcadas() {
        const ls = linhasMarcadas();
        const d = new frappe.ui.Dialog({
          title: __('Saíram da turma ({0})', [ls.length]),
          fields: [
            { fieldname: 'como', fieldtype: 'Select', label: __('Como'), reqd: 1, default: 'Desistente',
              options: [
                { value: 'Desistente', label: __('Desistiu / deixou de vir (fica Inactivo)') },
                { value: 'Transferido', label: __('Mudou de paróquia (Transferido)') },
                { value: 'Engano', label: __('Não devia estar nesta lista (volta a ficar à espera de turma)') },
              ] },
            { fieldname: 'motivo', fieldtype: 'Small Text', label: __('Motivo / nota (opcional)'), depends_on: "eval:doc.como!='Engano'" },
            { fieldtype: 'HTML', options: `<p class="text-muted small">${ls.map((r) => cq.esc(r.catecumeno)).join(', ')}</p>` },
          ],
          primary_action_label: __('Confirmar'),
          primary_action(v) {
            frappe.call({ method: API + 'saiu', args: { turma: sel.value, linhas: ls.map((r) => r.name), como: v.como, motivo: v.motivo },
              freeze: true }).then((r) => {
              d.hide();
              t.value = r.message;
              marcadas.value = [];
              actualizarNaLista();
              frappe.show_alert({ message: __('Actualizado'), indicator: 'green' });
            });
          },
        });
        d.show();
      }

      // ── Problemas (correcções da Qualidade dos Dados) ──
      function corrigir(p) {
        frappe.confirm(__('{0}: aplicar a {1} registo(s)?', [p.rotulo, p.registos.length]), () => {
          frappe.call({ method: 'portal.catequese.page.qualidade_dados.qualidade_dados.corrigir',
            args: { chave: p.chave, nomes: JSON.stringify(p.registos.map((r) => r.name)) }, freeze: true })
            .then(() => { frappe.show_alert({ message: __('Corrigido'), indicator: 'green' }); carregarTurma(sel.value).then(actualizarNaLista); });
        });
      }

      // ── Imprimir (lista simples da turma, uma página) ──
      // Listas de nomes: uma folha por turma, com catequistas, horário e sala. A da turma aberta, ou as do filtro.
      function imprimir(nomes, so) {
        const anterior = (lista.value.anos || []).find((a) => a < ano.value) || __('o ano anterior');   // anos: do mais recente para o mais antigo
        const dlg = new frappe.ui.Dialog({
          title: so ? __('Imprimir a lista: {0}', [so]) : __('Imprimir as listas de {0} turma(s)', [nomes.length]),
          fields: [
            { fieldname: 'timbre', fieldtype: 'Check', label: __('Mostrar o papel timbrado'), default: 1 },
            { fieldname: 'idade', fieldtype: 'Check', label: __('Mostrar a idade'), default: so ? 1 : 0 },
            { fieldname: 'encarregado', fieldtype: 'Check', label: __('Mostrar encarregado e contacto'), default: so ? 1 : 0,
              description: __('Não use em listas para afixar.') },
            { fieldname: 'notas', fieldtype: 'Check', label: __('Coluna em branco para notas'), default: so ? 1 : 0 },
            { fieldtype: 'Section Break' },
            { fieldname: 'renov', fieldtype: 'Check', label: __('Assinalar quem não renovou em {0}', [anterior]), default: 0 },
            { fieldname: 'texto', fieldtype: 'Small Text', label: __('Nota no fim da folha'), depends_on: 'renov',
              default: __('Renovação de {0} por fazer: quando puder, fale com o catequista ou com a coordenação.', [anterior]) },
          ],
          primary_action_label: __('Imprimir'),
          primary_action(v) { dlg.hide(); abrirListas(nomes, v); },
        });
        dlg.show();
      }
      const imprimirTurma = () => imprimir([T.value.name], T.value.name);
      const imprimirListas = () => imprimir(turmasVis.value.map((x) => x.name));

      async function abrirListas(nomes, o) {
        // A janela abre já (ainda no clique), senão o navegador bloqueia-a
        const w = window.open('', '_blank');
        if (!w) { frappe.msgprint(__('O browser bloqueou a janela de impressão.')); return; }
        w.document.write('<p style="font-family:sans-serif;padding:20px">A preparar a impressão…</p>');
        let dados, timbre;
        try {
          [dados, timbre] = await Promise.all([
            frappe.xcall(API + 'get_listas', { turmas: nomes }),
            o.timbre ? frappe.xcall('portal.catequese.page.pauta.pauta.get_timbre').catch(() => null) : null,
          ]);
        } catch (err) { w.close(); return; }
        if (!dados.turmas.length) { w.close(); frappe.msgprint(__('Estas turmas não têm catecúmenos.')); return; }
        w.document.open();
        w.document.write(htmlListas(dados.turmas, o, timbre));
        w.document.close();
      }

      function htmlListas(turmas, o, timbre) {
        const e = cq.esc;
        const folhas = turmas.map((x) => {
          const marca = (r) => (o.renov && r.renov_anterior ? ` <span class="renov">renovação ${e(x.ano_anterior)}</span>` : '');
          const linhas = x.catecumenos.map((r, i) => `<tr><td class="n">${i + 1}</td><td>${e(r.nome)}${marca(r)}</td>
            ${o.idade ? `<td class="c">${e(r.idade || '')}</td>` : ''}
            ${o.encarregado ? `<td>${e(r.encarregado)}</td><td>${e(r.contacto)}</td>` : ''}${o.notas ? '<td class="notas"></td>' : ''}</tr>`).join('');
          const nota = o.renov && o.texto && x.catecumenos.some((r) => r.renov_anterior);
          const meta = (rotulo, v) => (v ? `<div><span>${rotulo}</span>${e(v)}</div>` : '');
          return `<section>
            ${timbre ? `<header>${timbre}</header>` : ''}
            <h1>${e(x.name)}</h1>
            <div class="meta">${meta(x.catequista_adj ? 'Catequistas' : 'Catequista', [x.catequista, x.catequista_adj].filter(Boolean).join(' e '))}
              ${meta('Horário', [x.dia, x.hora].filter(Boolean).join(' · '))}${meta('Local', x.local)}</div>
            <table><thead><tr><th class="n">Nº</th><th>Catecúmeno</th>${o.idade ? '<th class="c">Idade</th>' : ''}
              ${o.encarregado ? '<th>Encarregado</th><th>Contacto</th>' : ''}${o.notas ? '<th class="notas">Notas</th>' : ''}</tr></thead>
              <tbody>${linhas}</tbody></table>
            ${nota ? `<p class="nota"><span class="renov">renovação ${e(x.ano_anterior)}</span> ${e(o.texto)}</p>` : ''}
          </section>`;
        }).join('');
        return `<!doctype html><html><head><meta charset="utf-8"><base href="${e(location.origin)}/">
          <title>${e(turmas.length === 1 ? turmas[0].name : 'Listas das turmas ' + ano.value)}</title>
          <style>
            @page { size: A4 portrait; margin: 12mm; }
            * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            body { font-family: "Segoe UI", Arial, sans-serif; font-size: 12.5px; color: #1d232b; margin: 0; }
            section { break-after: page; } section:last-of-type { break-after: auto; }
            header { margin-bottom: 5mm; } header img { max-width: 100%; height: auto; }
            h1 { font-size: 20px; margin: 0; color: #1a3a5c; }
            .meta { display: flex; flex-wrap: wrap; gap: 1mm 8mm; margin: 2mm 0 5mm; }
            .meta span { display: block; font-size: 8.5px; letter-spacing: .1em; text-transform: uppercase; color: #8a919a; }
            table { width: 100%; border-collapse: collapse; }
            th { text-align: left; font-size: 9px; letter-spacing: .08em; text-transform: uppercase; color: #1a3a5c; border-bottom: 2px solid #1a3a5c; }
            th, td { padding: 4.5px 6px; } td { border-bottom: 1px solid #e3e6ea; } tr { break-inside: avoid; }
            .n { width: 30px; text-align: right; color: #8a919a; } .c { width: 50px; text-align: center; } .notas { width: 110px; }
            .renov { font-size: .78em; color: #8a6d1f; border: 1px solid #d9c78f; border-radius: 99px; padding: 0 6px; white-space: nowrap; }
            .nota { margin: 4mm 0 0; font-size: 11px; color: #555; }
            @media screen { body { background: #ddd; padding: 20px 0; }
              section { width: 210mm; margin: 0 auto 20px; padding: 12mm; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.15); } }
          </style></head><body>${folhas}
          <script>window.onload = function () { window.print(); };<\/script></body></html>`;
      }

      // ── Ajudas ──
      const tel = (n) => cq.telefone(n);
      const pct = (x) => (x && x.esperados ? Math.round((100 * x.feitos) / x.esperados) : 0);
      const motivo = (r) => (r.pre_avaliacao === 'Permanece' ? r.motivo_permanencia
        : r.pre_avaliacao === 'Desistente' ? r.motivo_desistencia : '') || '';
      const sacs = (r) => [r.baptismo && 'B', r.eucaristia && 'E', r.crisma && 'C'].filter(Boolean).join(' ');
      const dinheiro = (v) => (v ? format_currency(v) : '');

      onMounted(() => carregarLista());

      // Colunas da lista da turma: cada um escolhe as que lhe interessam nesta altura do ano
      // (ex.: Pauta e Renovação só no fim do ano). Lembradas neste browser.
      const COLUNAS = [
        { id: 'encarregado', rotulo: __('Encarregado') },
        { id: 'estado', rotulo: __('Estado') },
        { id: 'pauta', rotulo: __('Pauta'), pauta: true },
        { id: 'renovacao', rotulo: __('Renovação'), pauta: true },
        { id: 'renov_ant', rotulo: __('Renovação do ano anterior') },
        { id: 'faltas', rotulo: __('Faltas') },
        { id: 'ficha', rotulo: __('Ficha') },
      ];
      let escondidasGuardadas = [];
      try { escondidasGuardadas = JSON.parse(localStorage.getItem('tu-colunas-ocultas') || '[]') || []; } catch (e) { /* sem storage */ }
      const colunasOcultas = ref(Array.isArray(escondidasGuardadas) ? escondidasGuardadas : []);
      const verColunas = ref(false);
      const col = (id) => !colunasOcultas.value.includes(id);
      function guardarColunas() {
        try { localStorage.setItem('tu-colunas-ocultas', JSON.stringify(colunasOcultas.value)); } catch (e) { /* sem storage */ }
      }
      function alternarColuna(id) {
        colunasOcultas.value = col(id) ? colunasOcultas.value.concat(id) : colunasOcultas.value.filter((x) => x !== id);
        guardarColunas();
      }
      function repoColunas() { colunasOcultas.value = []; guardarColunas(); }
      document.addEventListener('click', () => { verColunas.value = false; });

      // ⓘ ao lado do nome: observações, motivo da pauta e valor da renovação (fora da grelha)
      function info(r) {
        const l = [];
        if (r.observacoes) l.push([__('Observações'), r.observacoes]);
        if (motivo(r)) l.push([r.pre_avaliacao === 'Permanece' ? __('Porque permanece') : __('Porque desistiu'), motivo(r)]);
        if (r.renovacao === 'Sim' && r.valor_renovacao) {
          l.push([__('Renovação'), dinheiro(r.valor_renovacao) + (r.renovacao_coordenacao ? ' · ' + __('paga à coordenação') : '')]);
        }
        return l;
      }
      function mostrarInfo(r) {
        frappe.msgprint({
          title: r.catecumeno,
          message: info(r).map(([k, v]) => `<p><b>${cq.esc(k)}:</b><br><span style="white-space:pre-line">${cq.esc(v)}</span></p>`).join(''),
        });
      }

      // Vista da página principal (cartões / tabela), lembrada neste browser
      let vistaGuardada = 'cartoes';
      try { if (localStorage.getItem('tu-vista') === 'tabela') vistaGuardada = 'tabela'; } catch (e) { /* sem storage */ }
      const vista = ref(vistaGuardada);
      function mudarVista(v) {
        vista.value = v;
        try { localStorage.setItem('tu-vista', v); } catch (e) { /* sem storage */ }
      }

      return {
        vista, mudarVista, catequistas, mudarEstadoP,
        COLUNAS, verColunas, col, alternarColuna, repoColunas, info, mostrarInfo,
        gaveta, buscaGaveta, abrirGaveta, escolherNaGaveta, planas, vizinha,
        PEND, pd, escolha, marcadasP, buscaP, turmasDaFase, faseDe, projeccao, pendVis, gruposP, comEscolha,
        marcarGrupo, mudarEscolha, alocarLista, data,
        lista, ano, aCarregar, busca, filtroEstado, filtroFase, filtroLocal, sel, t, buscaT, marcadas, verHistorico,
        PAUTA, RENOV, naoRenova, ESTADOS, fases, locais, turmasVis, grupos, somaCatecumenos, achados, curto,
        T, C, activas, historico, todasMarcadas, marcarTodas, idadeTipica,
        carregarLista, recarregar, abrir, fechar, seguirRota, mudar, mudarPauta, emMassa, editarLinha,
        editarTurma, novaTurma, formulario, adicionar, moverMarcadas, sairMarcadas, corrigir, imprimirTurma, imprimirListas,
        tel, pct, motivo, sacs, dinheiro,
      };
    },
  });
}
