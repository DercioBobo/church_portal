/* global frappe, Vue, cq */
// Recepção de Inscrições — a família preenche em /inscricao (código QR ou neste aparelho) e a
// ficha aparece aqui sozinha, para confirmar (Vue 3 CDN, sem build)

frappe.pages['inscricoes-online'].on_page_load = function (wrapper) {
  frappe.ui.make_app_page({ parent: wrapper, title: __('Recepção de Inscrições'), single_column: true });

  function _mountApp() {
    const mount = document.createElement('div');
    wrapper.querySelector('.page-content').appendChild(mount);
    wrapper.ioApp = createInscricoesOnlineApp().mount(mount);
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

frappe.pages['inscricoes-online'].on_page_show = function (wrapper) {
  if (wrapper.ioApp) wrapper.ioApp.carregar();
};

function createInscricoesOnlineApp() {
  const { createApp, ref, reactive, computed, onMounted } = Vue;
  const API = 'portal.catequese.page.inscricoes_online.inscricoes_online.';
  const SEGUNDOS = 8;   // de quanto em quanto tempo procura fichas novas

  return createApp({
    template: `
<div id="io-app">
  <div class="io-card io-head">
    <div>
      <h1>🧾 Recepção de Inscrições <small v-if="d.ano">{{ d.ano }}</small></h1>
      <p class="io-muted">A família preenche no telemóvel, ou aqui; a ficha aparece nesta lista para confirmar.</p>
    </div>
    <div class="io-accoes">
      <template v-if="d.aberta">
        <button class="io-btn io-btn-primario" @click="mostrarQr">▦ Mostrar código QR</button>
        <button class="io-btn" @click="abrirAqui" title="Para a família preencher neste aparelho. Limpa-se sozinha no fim.">✍️ Preencher neste aparelho</button>
        <button class="io-btn" @click="copiar">🔗 Copiar link</button>
      </template>
      <button class="io-btn" @click="editarMensagem">Mensagem final…</button>
      <button v-if="d.fichas" class="io-btn" :class="{ 'io-btn-primario': !d.aberta }" @click="alternar">{{ d.aberta ? 'Fechar inscrições' : 'Abrir inscrições' }}</button>
    </div>
  </div>

  <div v-if="d.fichas && !d.aberta" class="io-card io-aviso">A ficha está <b>fechada</b>: quem abrir o link não consegue preencher.</div>

  <div v-if="!d.fichas" class="io-vazio">A carregar…</div>
  <template v-else>
    <div class="io-barra">
      <b>{{ d.fichas.length }} por confirmar</b>
      <span class="io-muted">{{ d.confirmadas_hoje }} confirmada(s) hoje · actualiza-se sozinha</span>
      <input v-if="d.fichas.length > 5" class="io-campo" v-model="busca" placeholder="Procurar nome, encarregado, número…">
    </div>
    <div v-if="!fichas.length" class="io-card io-vazio">{{ busca ? 'Nenhuma ficha com esta procura.' : 'Nenhuma ficha à espera. As novas aparecem aqui sozinhas.' }}</div>

    <div v-for="f in fichas" :key="f.name" class="io-card io-ficha" :class="{ nova: novas.includes(f.name) }">
      <div class="io-dados">
        <div class="io-nome">{{ f.nome_completo }} <span class="io-chip">{{ f.name }}</span>
          <span v-if="novas.includes(f.name)" class="io-chip nova">nova</span></div>
        <div>{{ f.sexo }} · {{ f.idade }} anos · {{ dia(f.data_de_nascimento) }}<template v-if="sacs(f)"> · ✝ {{ sacs(f) }}</template></div>
        <div v-if="f.transferencia">↪ Vem de <b>{{ f.paroquia_que_frequentava }}</b>, estava em: {{ f.fase_que_frequentava || 'não sabe' }}</div>
        <div><span v-if="f.encarregado">Encarregado: <b>{{ f.encarregado }}</b> · </span><span v-if="f.contacto" v-html="tel(f.contacto)"></span></div>
        <div class="io-muted">{{ [f.comunidade, f.residencia, f.nome_da_mae && 'Mãe: ' + f.nome_da_mae, f.nome_do_pai && 'Pai: ' + f.nome_do_pai, 'recebida ' + quando(f.creation)].filter(Boolean).join(' · ') }}</div>
        <div v-if="f.repetidos.length" class="io-repetidos">⚠ Pode já existir:
          <template v-for="(r, i) in f.repetidos" :key="i">{{ i ? ', ' : ' ' }}<a target="_blank"
            :href="r.ficha ? '/app/inscricao/' + encodeURIComponent(r.ficha) : '/app/catecumeno/' + encodeURIComponent(r.nome)">{{ r.nome }}</a> ({{ r.nota }})</template>
          <div v-if="igual(f)">Nome igual a um catecúmeno que já existe: se for outra pessoa, corrija o nome (ex.: acrescente um apelido) antes de confirmar.</div>
        </div>
      </div>
      <div class="io-decidir">
        <label>Fase <select class="io-campo" v-model="escolha(f).fase" @change="escolha(f).turma = ''">
          <option value="">Escolher…</option><option v-for="x in d.fases" :key="x" :value="x">{{ x }}</option></select></label>
        <label>Turma <select class="io-campo" v-model="escolha(f).turma">
          <option value="">Decidir depois</option>
          <option v-for="t in turmasDe(f)" :key="t.name" :value="t.name">{{ t.name }} ({{ t.total }})</option></select></label>
        <div class="io-accoes">
          <button class="io-btn io-btn-primario" :disabled="!escolha(f).fase || igual(f) || ocupado === f.name" @click="confirmar(f)">✓ Confirmar</button>
          <button class="io-btn" @click="corrigir(f)">✎ Corrigir</button>
          <button class="io-link" @click="recusar(f)">Apagar</button>
        </div>
      </div>
    </div>
  </template>

  <div v-if="qr" class="io-qr" @click="qr = null">
    <h2>Inscrição na Catequese {{ d.ano }}</h2>
    <p>Aponte a câmara do telemóvel para o código</p>
    <div class="io-qr-codigo" v-html="qr"></div>
    <p class="io-qr-link">{{ url }}</p>
    <button class="io-btn">Fechar</button>
  </div>
</div>`,

    setup() {
      const d = ref({});
      const busca = ref('');
      const qr = ref(null);
      const novas = ref([]);         // chegaram desde que a página está aberta
      const ocupado = ref(null);
      const escolhas = reactive({});   // fase e turma escolhidas; não se perdem quando a lista se actualiza
      const url = window.location.origin + '/inscricao';
      let conhecidas = null;

      function receber(dados) {
        const nomes = dados.fichas.map((f) => f.name);
        if (conhecidas) {
          const agora = nomes.filter((n) => !conhecidas.has(n));
          if (agora.length) {
            novas.value = novas.value.concat(agora);
            frappe.show_alert({ message: __('{0} ficha(s) nova(s)', [agora.length]), indicator: 'green' }, 6);
          }
        }
        conhecidas = new Set(nomes.concat(conhecidas ? [...conhecidas] : []));
        dados.fichas.forEach((f) => { if (!escolhas[f.name]) escolhas[f.name] = { fase: f.fase || '', turma: f.turma || '' }; });
        d.value = dados;
      }
      let aPedir = false;
      let versao = 0;   // uma resposta pedida antes de confirmar/apagar já não serve
      function carregar() {
        if (aPedir) return;
        aPedir = true;
        const v = versao;
        frappe.call({
          method: API + 'get_dados',
          callback: (r) => { if (r.message && v === versao) receber(r.message); },
          always: () => { aPedir = false; },
        });
      }
      function chamar(metodo, args, msg) {
        versao += 1;
        return frappe.call({ method: API + metodo, args, freeze: true }).then((r) => {
          versao += 1;
          receber(r.message);
          if (msg) frappe.show_alert({ message: msg, indicator: 'green' });
        });
      }
      onMounted(() => {
        carregar();
        setInterval(() => {
          const rota = (frappe.get_route && frappe.get_route()) || [];
          if (rota[0] === 'inscricoes-online' && !document.hidden) carregar();
        }, SEGUNDOS * 1000);
      });

      const escolha = (f) => escolhas[f.name];
      const turmasDe = (f) => (d.value.turmas || []).filter((t) => t.fase === escolha(f).fase);
      const igual = (f) => f.repetidos.some((r) => r.igual);
      const fichas = computed(() => (d.value.fichas || []).filter((f) =>
        cq.contem([f.nome_completo, f.encarregado, f.contacto, f.name], busca.value.trim())));

      function confirmar(f) {
        const e = escolha(f);
        ocupado.value = f.name;
        chamar('confirmar', { nome: f.name, fase: e.fase, turma: e.turma || null },
          e.turma ? __('{0} inscrito em {1}', [f.nome_completo, e.turma]) : __('{0} inscrito, à espera de turma', [f.nome_completo]))
          .catch(() => {})
          .then(() => { ocupado.value = null; });
      }
      function recusar(f) {
        frappe.confirm(__('Apagar a ficha de {0}? Use só para fichas de teste ou repetidas.', [`<b>${cq.esc(f.nome_completo)}</b>`]),
          () => chamar('recusar', { nome: f.name }, __('Ficha apagada')));
      }
      function corrigir(f) {
        const campo = (fieldname, label, fieldtype = 'Data', mais = {}) => Object.assign({ fieldname, label: __(label), fieldtype, default: f[fieldname] }, mais);
        const dlg = new frappe.ui.Dialog({
          title: __('Corrigir a ficha {0}', [f.name]),
          fields: [
            campo('nome_completo', 'Nome completo', 'Data', { reqd: 1 }),
            campo('sexo', 'Sexo', 'Select', { options: 'Masculino\nFeminino' }),
            { fieldtype: 'Column Break' },
            campo('data_de_nascimento', 'Data de nascimento', 'Date', { reqd: 1 }),
            campo('residencia', 'Residência'),
            campo('comunidade', 'Comunidade', 'Select', { options: 'Assunção\nSanta Ana' }),
            { fieldtype: 'Section Break' },
            campo('encarregado', 'Encarregado'), campo('nome_da_mae', 'Nome da mãe'), campo('nome_do_pai', 'Nome do pai'),
            { fieldtype: 'Column Break' },
            campo('contacto', 'Contactos'), campo('contacto_da_mae', 'Contacto da mãe'), campo('contacto_do_pai', 'Contacto do pai'),
            { fieldtype: 'Section Break' },
            campo('transferencia', 'Vem de outra paróquia', 'Check'),
            campo('paroquia_que_frequentava', 'Paróquia que frequentava', 'Data', { depends_on: 'transferencia' }),
            campo('fase_que_frequentava', 'Fase que frequentava', 'Select', { options: [''].concat(d.value.fases), depends_on: 'transferencia' }),
            { fieldtype: 'Column Break' },
            campo('baptismo', 'Baptismo', 'Check'), campo('eucaristia', 'Eucaristia', 'Check'), campo('crisma', 'Crisma', 'Check'),
            campo('ficha_de_catecumenato', 'Entregou a ficha', 'Check'),
            { fieldtype: 'Section Break' },
            campo('observacoes', 'Observações', 'Small Text'),
          ],
          primary_action_label: __('Guardar'),
          primary_action() {
            // um campo apagado tem de seguir vazio (get_values deixa-o de fora)
            const v = {};
            dlg.fields.forEach((x) => { if (x.fieldname) v[x.fieldname] = dlg.get_value(x.fieldname) ?? ''; });
            if (!v.nome_completo || !v.data_de_nascimento) { frappe.msgprint(__('Preencha o nome e a data de nascimento.')); return; }
            chamar('guardar', { nome: f.name, valores: v }, __('Guardado')).then(() => dlg.hide());
          },
        });
        dlg.show();
      }

      function alternar() {
        if (!d.value.aberta) { chamar('definir', { aberta: 1 }, __('Inscrições abertas')); return; }
        frappe.confirm(__('Fechar as inscrições? O link e o código QR deixam de funcionar até voltar a abrir.'),
          () => chamar('definir', { aberta: 0 }, __('Inscrições fechadas')));
      }
      function editarMensagem() {
        frappe.prompt([{ fieldname: 'mensagem', fieldtype: 'Small Text', label: __('Mensagem mostrada depois de enviar'),
          default: d.value.mensagem, description: __('Ex.: os documentos a entregar, onde e quando.') }],
        (v) => chamar('definir', { mensagem: v.mensagem || '' }, __('Guardado')), __('Mensagem final'), __('Guardar'));
      }
      function mostrarQr() {
        frappe.call({ method: API + 'get_qr', args: { url }, callback: (r) => { qr.value = r.message; } });
      }
      const abrirAqui = () => window.open(url + '?balcao=1', '_blank');
      const copiar = () => frappe.utils.copy_to_clipboard(url);

      const dia = (x) => (x ? frappe.datetime.str_to_user(x) : '—');
      const quando = (x) => {
        const [data, hora] = String(x).split(' ');
        return (data === frappe.datetime.get_today() ? __('hoje') : dia(data)) + ' ' + String(hora || '').slice(0, 5);
      };
      const sacs = (f) => [f.baptismo && 'Baptismo', f.eucaristia && 'Eucaristia', f.crisma && 'Crisma'].filter(Boolean).join(', ');
      const tel = (n) => cq.telefone(n);

      return { d, busca, qr, url, novas, ocupado, fichas, escolha, turmasDe, igual, carregar, confirmar, recusar, corrigir,
        alternar, editarMensagem, mostrarQr, abrirAqui, copiar, dia, quando, sacs, tel };
    },
  });
}
