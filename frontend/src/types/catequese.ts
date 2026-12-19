export interface Turma {
  name: string;
  fase: string;
  ano_lectivo: string;
  local: string;
  dia: string;
  hora: string;
  catequista: string;
  catequista_adj?: string;
  total_catecumenos: number;
}

export interface TurmaDetalhe extends Omit<Turma, 'total_catecumenos'> {
  status: string;
  total_catecumenos: number;
  catecumenos: CatecumenoBasico[];
}

export interface CatecumenoBasico {
  catecumeno: string;
  status: string;
  total_presencas?: number;
  total_faltas?: number;
}

export interface Catecumeno {
  name: string;
  fase: string;
  turma: string;
  encarregado: string;
  sexo: string;
  status: string;
  local?: string;
  dia?: string;
  hora?: string;
  catequista?: string;
  catequista_adj?: string;
  found_via?: string; // 'encarregado' when matched via guardian name
}

export interface Aniversariante {
  name: string;
  fase: string;
  turma: string;
  local: string;
  catequista: string;
  idade: number;
  idade_nova: number;
  data_aniversario: string; // MM-DD
}

export interface Estatisticas {
  total_catecumenos: number;
  total_turmas: number;
  total_catequistas: number;
  por_fase: { fase: string; total: number }[];
}

export interface PreparacaoSacramentoLista {
  name: string;
  sacramento: string;
  ano_lectivo: string;
  data_do_sacramento: string;
  total_candidatos: number;
}

export interface CandidatoSacramento {
  name: string;
  catecumeno: string;
  turma?: string;
  fase?: string;
  sexo?: string;
  idade?: number;
  data_de_nascimento?: string;
  date?: string;
  dia?: string;
  sacerdote?: string;
  encarregado?: string;
  contacto_encarregado?: string;
  padrinhos?: string;
  contacto_padrinhos?: string;
  ficha?: 0 | 1;
  documentos_padrinhos?: 0 | 1;
  valor_ofertorio?: number;
  valor_cracha?: number;
  valor_accao_gracas?: number;
  valor_fotos?: number;
  obs?: string;
  enc_obs?: string;
}

export interface PreparacaoSacramento extends PreparacaoSacramentoLista {
  documentos_exigidos?: string;
  valor_ofertorio?: number;
  valor_cracha?: number;
  observacoes?: string;
  candidatos: CandidatoSacramento[];
  pode_editar?: boolean;
  link_expira_em?: string | null;
}

// ── Quotas ────────────────────────────────────────────────────────────────────

export interface QuotaMes {
  name: string;
  valor: number;
  data_pagamento: string | null;
  notas: string;
}

export interface QuotaCatequistaRow {
  catequista: string;
  meses: Record<string, QuotaMes>; // key: "01".."12"
  total: number;
}

export interface QuotasResumo {
  catequistas: QuotaCatequistaResumoRow[];
  ano: string;
  total_geral: number;
  total_catequistas: number;
}

export interface QuotaCatequistaResumoRow {
  catequista: string;
  meses: Record<string, { valor: number; data_pagamento: string | null }>;
  total: number;
  meses_pagos: number;
}

export interface ResultadoPesquisa {
  catecumenos: Catecumeno[];
  catequistas: {
    catequista: string;
    catequista_adj?: string;
    turma: string;
    fase: string;
    local: string;
    dia: string;
    hora: string;
    status?: string;
  }[];
}

// ── Portal público: configuração e pauta ─────────────────────────────────────

export interface PortalConfig {
  menu: string[];      // links do menu do topo, ex.: ['/turmas', '/pauta']
  atalhos: string[];   // cartões de "Acesso rápido"
  inicio: string[];    // blocos da página inicial: 'aniversarios', 'catecumenos'
  pauta: boolean;      // pauta publicada
  aniversarios?: boolean; // aniversários visíveis no portal (ausente em servidores antigos = sim)
}

export type ResultadoPauta = 'Transita' | 'Permanece' | 'Desistente' | null;

export interface PautaAluno {
  nome: string;
  resultado: ResultadoPauta;
}

export interface PautaTurma {
  turma: string;
  fase: string;
  catequista: string | null;
  catequista_adj: string | null;
  local: string | null;
  dia: string | null;
  hora: string | null;
  fase_transita: string | null;
  fase_permanece: string | null;
  total: number;
  transita: number;
  permanece: number;
  a_confirmar: number;
  alunos: PautaAluno[];
}

export interface Pauta {
  publicada: boolean;
  ano?: string;
  ano_seguinte?: string | null;
  aviso?: string | null;
  fases?: string[];
  turmas?: PautaTurma[];
}
