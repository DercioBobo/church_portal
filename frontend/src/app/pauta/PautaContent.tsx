'use client';

// Pauta pública: o resultado de cada catecúmeno (Transita / Permanece) por turma.
// Publica-se em Catequese Settings → Portal Público → Pauta. ?turma=… abre uma turma; ?q=… pesquisa um nome.

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, ChevronRight, ClipboardList, Clock, Info, MapPin, Search, User, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { Pauta, PautaTurma, ResultadoPauta } from '@/types/catequese';
import PhaseChip from '@/components/PhaseChip';
import Loading from '@/components/Loading';
import FaseSelect from '@/components/FaseSelect';

const semAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function Resultado({ r, grande = false }: { r: ResultadoPauta; grande?: boolean }) {
  const estilo =
    r === 'Transita' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
    : r === 'Permanece' ? 'bg-sky-50 text-sky-700 ring-sky-200'
    : r === 'Desistente' ? 'bg-slate-100 text-slate-500 ring-slate-200'
    : 'bg-amber-50 text-amber-700 ring-amber-200';
  return (
    <span className={`inline-flex items-center justify-center shrink-0 rounded-full ring-1 font-bold uppercase tracking-wide
      ${grande ? 'text-xs px-3 py-1 min-w-[96px]' : 'text-[10px] px-2.5 py-0.5 min-w-[84px]'} ${estilo}`}>
      {r || 'A confirmar'}
    </span>
  );
}

// A fase só se mostra quando o nome da turma não a diz já (ex.: "2026 2ª Fase T3" já diz "2ª Fase")
const faseNoNome = (t: PautaTurma) => !!t.fase && semAcentos(t.turma).includes(semAcentos(t.fase));

// Contagens de uma turma numa linha só (lista do telemóvel)
function Contagens({ t }: { t: PautaTurma }) {
  const itens = [
    { n: t.transita, txt: t.transita === 1 ? 'transita' : 'transitam', cor: 'bg-emerald-500', mostrar: true },
    { n: t.permanece, txt: t.permanece === 1 ? 'permanece' : 'permanecem', cor: 'bg-sky-500', mostrar: true },
    { n: t.a_confirmar, txt: 'a confirmar', cor: 'bg-amber-400', mostrar: t.a_confirmar > 0 },
  ];
  return (
    <div className="flex items-center gap-x-3 gap-y-1 flex-wrap mt-2 text-[11px] text-slate-600">
      {itens.filter((i) => i.mostrar).map((i) => (
        <span key={i.txt} className="flex items-center gap-1">
          <span className={`w-1.5 h-1.5 rounded-full ${i.cor}`} />
          <b className="font-semibold text-slate-800">{i.n}</b> {i.txt}
        </span>
      ))}
    </div>
  );
}

// Actualiza o endereço sem recarregar (para poder partilhar o link de uma turma ou de uma pesquisa)
function mudarUrl(params: Record<string, string>) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  window.history.pushState(null, '', `/portal/pauta/${qs ? '?' + qs : ''}`);
}

export default function PautaContent() {
  const params = useSearchParams();
  const [pauta, setPauta] = useState<Pauta | null>(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [turmaAberta, setTurmaAberta] = useState<string | null>(params.get('turma'));
  const [busca, setBusca] = useState(params.get('q') || '');
  const [fase, setFase] = useState('');

  useEffect(() => {
    api.getPauta()
      .then(setPauta)
      .catch(() => setErro('Não foi possível carregar a pauta. Tente novamente mais tarde.'))
      .finally(() => setLoading(false));
    // Botão "voltar" do navegador
    const onPop = () => {
      const p = new URLSearchParams(window.location.search);
      setTurmaAberta(p.get('turma'));
      setBusca(p.get('q') || '');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const turmas = useMemo(() => pauta?.turmas ?? [], [pauta]);
  const q = semAcentos(busca);

  // Pesquisa por nome em todas as turmas
  const encontrados = useMemo(() => {
    if (q.length < 2) return [];
    const r: { nome: string; resultado: ResultadoPauta; turma: PautaTurma }[] = [];
    turmas.forEach((t) => t.alunos.forEach((a) => {
      if (semAcentos(a.nome).includes(q)) r.push({ ...a, turma: t });
    }));
    return r.sort((a, b) => a.nome.localeCompare(b.nome));
  }, [q, turmas]);

  const abrirTurma = (nome: string | null) => {
    setTurmaAberta(nome);
    mudarUrl(nome ? { turma: nome } : { q: busca });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (loading) return <Loading text="A carregar a pauta..." />;

  if (erro || !pauta) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-slate-500">
        <AlertCircle className="w-10 h-10 mb-3 text-rose-400" />
        <p className="font-display italic">{erro || 'Pauta indisponível.'}</p>
      </div>
    );
  }

  if (!pauta.publicada) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center text-slate-500 animate-fade-up">
        <ClipboardList className="w-12 h-12 mb-4 text-navy-900/20" />
        <h1 className="font-display text-xl font-bold text-navy-900">A pauta ainda não foi publicada</h1>
        <p className="mt-2 text-sm max-w-sm">Os resultados aparecem aqui quando a coordenação da catequese os publicar.</p>
        <a href="/portal/" className="mt-5 text-navy-700 text-sm hover:underline">← Voltar ao início</a>
      </div>
    );
  }

  const turma = turmaAberta ? turmas.find((t) => t.turma === turmaAberta) : null;
  if (turmaAberta && turma) return <TurmaPauta t={turma} pauta={pauta} voltar={() => abrirTurma(null)} />;

  const fases = pauta.fases ?? [];
  const turmasVis = turmas.filter((t) => !fase || t.fase === fase);

  return (
    <div className="space-y-5 sm:space-y-6 animate-fade-up">
      {/* Cabeçalho */}
      <div className="text-center space-y-2">
        <div className="inline-flex items-center gap-2 text-[11px] font-bold text-gold-600 uppercase tracking-[0.2em]">
          <ClipboardList className="w-4 h-4" /> Catequese · {pauta.ano}
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-navy-900">Pauta</h1>
        <p className="text-slate-500 text-sm sm:text-[15px] max-w-md mx-auto">
          Procure o nome do catecúmeno ou abra a turma para ver os resultados do ano.
        </p>
      </div>

      {pauta.aviso && (
        <div className="flex gap-3 items-start p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">
          <Info className="w-4 h-4 mt-0.5 shrink-0" />
          <p className="whitespace-pre-line">{pauta.aviso}</p>
        </div>
      )}

      {/* Pesquisa */}
      <div className="max-w-xl mx-auto">
        <div className="flex items-center gap-3 px-3.5 sm:px-4 py-3 sm:py-3.5 bg-white rounded-2xl border-2 border-cream-300 focus-within:border-navy-700 shadow-warm-sm transition-all">
          <Search className="w-5 h-5 shrink-0 text-slate-400" />
          <input
            type="search"
            enterKeyHint="search"
            value={busca}
            onChange={(e) => { setBusca(e.target.value); window.history.replaceState(null, '', `/portal/pauta/${e.target.value ? '?q=' + encodeURIComponent(e.target.value) : ''}`); }}
            placeholder="Nome do catecúmeno..."
            className="flex-1 min-w-0 text-base sm:text-[15px] text-slate-900 placeholder-slate-400 bg-transparent outline-none [&::-webkit-search-cancel-button]:hidden"
            autoFocus={!!busca}
          />
          {busca && (
            <button onClick={() => { setBusca(''); mudarUrl({}); }} className="text-slate-400 hover:text-slate-700" aria-label="Limpar">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Resultados da pesquisa */}
      {q.length >= 2 ? (
        <div className="bg-white rounded-2xl border border-cream-300 shadow-warm-xs overflow-hidden">
          <div className="px-4 sm:px-5 py-3 border-b border-cream-200 text-xs font-bold text-navy-900/40 uppercase tracking-widest truncate">
            {encontrados.length} resultado{encontrados.length === 1 ? '' : 's'} para &ldquo;{busca.trim()}&rdquo;
          </div>
          {encontrados.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-slate-500">
              Nenhum catecúmeno com este nome. Confirme o nome completo ou fale com o catequista.
            </p>
          ) : (
            <ul className="divide-y divide-cream-200">
              {encontrados.map((a) => (
                <li key={a.turma.turma + a.nome}>
                  <button onClick={() => abrirTurma(a.turma.turma)}
                    className="w-full flex items-center gap-3 px-4 sm:px-5 py-3.5 text-left hover:bg-cream-50 transition-colors">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-slate-900">{a.nome}</div>
                      <div className="flex items-center gap-2 mt-1 flex-wrap">
                        {!faseNoNome(a.turma) && <PhaseChip fase={a.turma.fase} />}
                        <span className="text-xs text-slate-500">{a.turma.turma}</span>
                      </div>
                    </div>
                    <Resultado r={a.resultado} />
                    <ChevronRight className="hidden sm:block w-4 h-4 text-slate-300 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          {/* Barra: n.º de turmas + filtro por fase (lista nativa: cabe em qualquer ecrã) */}
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xs font-bold text-navy-900/40 uppercase tracking-widest">
              {turmasVis.length} turma{turmasVis.length === 1 ? '' : 's'}
            </h2>
            {fases.length > 1 && <FaseSelect fases={fases} value={fase} onChange={setFase} />}
          </div>

          {/* Turmas */}
          {turmasVis.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-10">Ainda não há resultados publicados.</p>
          ) : (
            <>
            {/* Telemóvel: lista compacta */}
            <ul className="sm:hidden bg-white rounded-2xl border border-cream-300 shadow-warm-xs divide-y divide-cream-200 overflow-hidden">
              {turmasVis.map((t) => (
                <li key={t.turma}>
                  <button onClick={() => abrirTurma(t.turma)}
                    className="w-full flex items-center gap-3 px-4 py-3.5 text-left active:bg-cream-50">
                    <div className="flex-1 min-w-0">
                      <div className="font-display font-bold text-navy-900 truncate">{t.turma}</div>
                      <div className="flex items-center gap-2 mt-1 min-w-0">
                        {!faseNoNome(t) && <PhaseChip fase={t.fase} />}
                        {(t.catequista || t.catequista_adj) && (
                          <span className="text-xs text-slate-500 truncate">
                            {[t.catequista, t.catequista_adj].filter(Boolean).join(' & ')}
                          </span>
                        )}
                      </div>
                      <Contagens t={t} />
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>

            {/* Ecrãs maiores: cartões */}
            <div className="hidden sm:grid grid-cols-2 lg:grid-cols-3 gap-3">
              {turmasVis.map((t) => (
                <button key={t.turma} onClick={() => abrirTurma(t.turma)}
                  className="text-left p-4 bg-white rounded-2xl border border-cream-300 shadow-warm-xs hover:shadow-warm hover:-translate-y-0.5 transition-all duration-150 group">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-display font-bold text-navy-900 truncate">{t.turma}</div>
                      {!faseNoNome(t) && <div className="mt-1"><PhaseChip fase={t.fase} /></div>}
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-gold-500 shrink-0 mt-1" />
                  </div>
                  {(t.catequista || t.catequista_adj) && (
                    <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-3 truncate">
                      <User className="w-3.5 h-3.5 shrink-0" />
                      {[t.catequista, t.catequista_adj].filter(Boolean).join(' & ')}
                    </div>
                  )}
                  <div className="flex gap-1.5 mt-3 flex-wrap text-[11px] font-semibold">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">{t.transita} transita{t.transita === 1 ? '' : 'm'}</span>
                    <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700">{t.permanece} permanece{t.permanece === 1 ? '' : 'm'}</span>
                    {t.a_confirmar > 0 && <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">{t.a_confirmar} a confirmar</span>}
                  </div>
                </button>
              ))}
            </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

// ── Uma turma ────────────────────────────────────────────────────────────────

function TurmaPauta({ t, pauta, voltar }: { t: PautaTurma; pauta: Pauta; voltar: () => void }) {
  const [filtro, setFiltro] = useState('');
  const q = semAcentos(filtro);
  const alunos = t.alunos.filter((a) => !q || semAcentos(a.nome).includes(q));
  const seg = pauta.ano_seguinte ? ` em ${pauta.ano_seguinte}` : '';

  return (
    <div className="animate-fade-up">
      <button onClick={voltar} className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-navy-900 mb-4 sm:mb-6 py-1 transition-colors">
        <ArrowLeft className="w-4 h-4" /> Todas as turmas
      </button>

      <div className="bg-white rounded-2xl border border-cream-300 shadow-warm-xs p-4 sm:p-6 mb-4">
        <div className="text-[11px] font-bold text-gold-600 uppercase tracking-[0.2em] mb-2">Pauta · {pauta.ano}</div>
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-navy-900 break-words">{t.turma}</h1>
            {!faseNoNome(t) && <div className="mt-2"><PhaseChip fase={t.fase} /></div>}
          </div>
          <div className={`grid gap-2 text-center sm:flex ${t.a_confirmar > 0 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            <div className="px-3 py-2 rounded-xl bg-emerald-50"><div className="text-xl font-bold text-emerald-700">{t.transita}</div><div className="text-[10px] uppercase font-semibold text-emerald-700/70">transitam</div></div>
            <div className="px-3 py-2 rounded-xl bg-sky-50"><div className="text-xl font-bold text-sky-700">{t.permanece}</div><div className="text-[10px] uppercase font-semibold text-sky-700/70">permanecem</div></div>
            {t.a_confirmar > 0 && <div className="px-3 py-2 rounded-xl bg-amber-50"><div className="text-xl font-bold text-amber-700">{t.a_confirmar}</div><div className="text-[10px] uppercase font-semibold text-amber-700/70">a confirmar</div></div>}
          </div>
        </div>
        <div className="mt-4 space-y-1.5 text-sm text-slate-600">
          {(t.catequista || t.catequista_adj) && (
            <div className="flex items-center gap-2"><User className="w-4 h-4 text-slate-400" />{[t.catequista, t.catequista_adj].filter(Boolean).join(' & ')}</div>
          )}
          {t.local && <div className="flex items-center gap-2"><MapPin className="w-4 h-4 text-slate-400" />{t.local}</div>}
          {(t.dia || t.hora) && <div className="flex items-center gap-2"><Clock className="w-4 h-4 text-slate-400" />{[t.dia, t.hora].filter(Boolean).join(' · ')}</div>}
        </div>
      </div>

      {/* Legenda */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600 mb-4 px-1">
        <span className="flex items-center gap-2"><Resultado r="Transita" /> passa para {t.fase_transita ? <b>{t.fase_transita}</b> : 'a fase seguinte'}{seg}</span>
        <span className="flex items-center gap-2"><Resultado r="Permanece" /> continua {t.fase_permanece && t.fase_permanece !== t.fase ? <>em <b>{t.fase_permanece}</b></> : 'na mesma fase'}{seg}</span>
        {t.a_confirmar > 0 && <span className="flex items-center gap-2"><Resultado r={null} /> resultado ainda por indicar</span>}
      </div>

      {pauta.aviso && (
        <div className="flex gap-3 items-start p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm mb-4">
          <Info className="w-4 h-4 mt-0.5 shrink-0" /><p className="whitespace-pre-line">{pauta.aviso}</p>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-cream-300 shadow-warm-xs overflow-hidden">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-cream-200">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder={`Procurar nesta turma (${t.total})...`}
            className="flex-1 min-w-0 text-base sm:text-sm bg-transparent outline-none placeholder-slate-400" />
          {filtro && <button onClick={() => setFiltro('')} className="text-slate-400 hover:text-slate-700" aria-label="Limpar"><X className="w-4 h-4" /></button>}
        </div>
        {alunos.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-500">Nenhum nome encontrado nesta turma.</p>
        ) : (
          <ol className="divide-y divide-cream-200">
            {alunos.map((a) => (
              <li key={a.nome} className="flex items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3">
                <span className="w-5 sm:w-6 text-right text-xs font-semibold text-gold-600 shrink-0">{t.alunos.indexOf(a) + 1}</span>
                <span className="flex-1 min-w-0 text-sm font-medium text-slate-900">{a.nome}</span>
                <Resultado r={a.resultado} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
