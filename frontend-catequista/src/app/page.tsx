'use client';

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  MapPin, Clock, Calendar, Users, Search, X,
  Save, BookOpen, Cake, AlertCircle, ChevronLeft, ChevronRight, FileDown,
  ArrowUp, ArrowDown, ArrowUpDown,
  User, Heart, MessageSquare, Book, Star, Info, FileText, Pencil, Home, Shield, Phone, Printer,
} from 'lucide-react';
import Nav from '@/components/Nav';
import PhaseChip from '@/components/PhaseChip';
import { FullPageLoading } from '@/components/Loading';
import { useAuthGuard } from '@/lib/useAuthGuard';
import { api } from '@/lib/api';
import { contem, norm } from '@/lib/texto';
import type { TurmaComCatecumenos, CatecumenoCompleto, FieldConfigItem, PortalSectionConfig, AvisoAtivo, RetiroProximo } from '@/types/catequista';

// ── Section icon map ──────────────────────────────────────────────────────────

const SECTION_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  User, Users, Heart, BookOpen, Book, MessageSquare,
  Calendar, MapPin, Phone, Star, Info, FileText, Pencil, Home, Shield,
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function calcAge(dob: string | null, stored: number | null): number | null {
  if (dob) {
    const born = new Date(dob);
    if (isNaN(born.getTime())) return stored;
    const today = new Date();
    let age = today.getFullYear() - born.getFullYear();
    const m = today.getMonth() - born.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < born.getDate())) age--;
    return age;
  }
  return stored;
}

function isBirthdaySoon(dob: string | null): boolean {
  if (!dob) return false;
  const born = new Date(dob);
  if (isNaN(born.getTime())) return false;
  const today = new Date();
  const next = new Date(today.getFullYear(), born.getMonth(), born.getDate());
  if (next < today) next.setFullYear(today.getFullYear() + 1);
  const diff = (next.getTime() - today.getTime()) / (1000 * 60 * 60 * 24);
  return diff <= 7;
}

function isBirthdayToday(dob: string | null): boolean {
  if (!dob) return false;
  const born = new Date(dob);
  if (isNaN(born.getTime())) return false;
  const today = new Date();
  return born.getMonth() === today.getMonth() && born.getDate() === today.getDate();
}

function daysUntilBirthday(dob: string): number {
  const born = new Date(dob);
  if (isNaN(born.getTime())) return Infinity;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const next = new Date(today.getFullYear(), born.getMonth(), born.getDate());
  if (next < today) next.setFullYear(today.getFullYear() + 1);
  return Math.round((next.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function nextBirthdayDate(dob: string): string {
  const born = new Date(dob);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const next = new Date(today.getFullYear(), born.getMonth(), born.getDate());
  if (next < today) next.setFullYear(today.getFullYear() + 1);
  return next.toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' });
}

function formatDate(val: string | null): string {
  if (!val) return '—';
  try {
    return new Date(val).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return val;
  }
}

const INITIALS_PALETTE = [
  'bg-sky-100 text-sky-700',
  'bg-violet-100 text-violet-700',
  'bg-amber-100 text-amber-700',
  'bg-emerald-100 text-emerald-700',
  'bg-rose-100 text-rose-700',
  'bg-indigo-100 text-indigo-700',
];
function initialsColor(name: string): string {
  return INITIALS_PALETTE[(name.charCodeAt(0) || 65) % INITIALS_PALETTE.length];
}

function getCatValue(cat: CatecumenoCompleto, fieldname: string): unknown {
  return (cat as unknown as Record<string, unknown>)[fieldname];
}

// ── Condições dos campos (depends_on / mandatory_depends_on / read_only_depends_on) ──
// Mesmo formato do Frappe: "eval:doc.pre_avaliacao=='Permanece'" ou só o nome de um campo
// (verdadeiro quando tem valor). Vêm do DocType, definidas pela coordenação.
function avaliarCondicao(expr: string | undefined, doc: Record<string, unknown>, seVazia: boolean): boolean {
  const e = (expr || '').trim();
  if (!e) return seVazia;
  try {
    if (e.startsWith('eval:')) {
      // eslint-disable-next-line no-new-func
      return Boolean(new Function('doc', `return (${e.slice(5)});`)(doc));
    }
    const v = doc[e];
    return v !== null && v !== undefined && v !== '' && v !== 0 && v !== '0';
  } catch {
    return seVazia;
  }
}

// Nomes do portal que no DocType são outros (presenças/faltas)
const ALIAS_DOCTYPE: Record<string, string> = { total_faltas: 'nr_de_faltas' };

function valorVazio(field: FieldConfigItem, v: unknown): boolean {
  if (field.fieldtype === 'Check') return false;
  return v === null || v === undefined || String(v).trim() === '';
}

// ── Column width mapping ──────────────────────────────────────────────────────

const COL_WIDTHS: Record<string, string> = {
  xs: '3rem',
  sm: '6rem',
  md: '10rem',
  lg: '1fr',
};

// ── Sub-components ────────────────────────────────────────────────────────────

const FRAPPE_URL = process.env.NEXT_PUBLIC_FRAPPE_URL || '';

function ProgramaButton({ programa }: { programa: { titulo?: string | null; ficheiro: string } }) {
  const url = FRAPPE_URL + programa.ficheiro;
  const label = programa.titulo || 'Programa da Fase';
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-700 bg-cream-100 hover:bg-cream-200 border border-cream-300 px-3 py-1.5 rounded-full transition-colors shrink-0"
      title={`Abrir: ${label}`}
    >
      <FileDown className="w-3.5 h-3.5 shrink-0" />
      {label}
    </a>
  );
}

// Pauta da turma (nome, nº de faltas, resultado) em PDF — formato "Pauta Catequista" no Frappe.
// Imprimir abre o PDF no browser; o ícone ao lado descarrega o ficheiro.
function PautaButton({ turma }: { turma: string }) {
  const url = `${FRAPPE_URL}/api/method/portal.api.imprimir_pauta?turma=${encodeURIComponent(turma)}`;
  return (
    <div className="inline-flex items-stretch text-xs font-semibold text-navy-700 bg-cream-100 border border-cream-300 rounded-full overflow-hidden shrink-0">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 pl-3 pr-2.5 py-1.5 hover:bg-cream-200 transition-colors"
        title="Imprimir a pauta: nome, nº de faltas e resultado"
      >
        <Printer className="w-3.5 h-3.5 shrink-0" />
        Imprimir pauta
      </a>
      <a
        href={`${url}&download=1`}
        className="inline-flex items-center px-2.5 border-l border-cream-300 hover:bg-cream-200 transition-colors"
        title="Descarregar a pauta (PDF)"
        aria-label="Descarregar a pauta (PDF)"
      >
        <FileDown className="w-3.5 h-3.5 shrink-0" />
      </a>
    </div>
  );
}

const TURMA_FIELD_ICONS: Record<string, React.ReactNode> = {
  local: <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400" />,
  dia:   <Calendar className="w-3.5 h-3.5 shrink-0 text-slate-400" />,
  hora:  <Clock className="w-3.5 h-3.5 shrink-0 text-slate-400" />,
};

function TurmaHeader({ turma, fieldConfig }: { turma: TurmaComCatecumenos; fieldConfig: FieldConfigItem[] }) {
  const headerFields = fieldConfig.filter(f => f.source === 'turma' && f.show_in_header);
  const turmaAny = turma as unknown as Record<string, unknown>;

  // Fields with known short icons render as inline chips; rest render as subtitle rows
  const chipFields = headerFields.filter(f => f.fieldname in TURMA_FIELD_ICONS);
  const subtitleFields = headerFields.filter(f => !(f.fieldname in TURMA_FIELD_ICONS));

  return (
    <div className="bg-white rounded-2xl border border-cream-200 shadow-warm-xs overflow-hidden animate-fade-up">
      <div className={`h-1.5 w-full ${phaseStripe(turma.fase)}`} />
      <div className="p-4 md:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1">
              <PhaseChip fase={turma.fase} />
              {turma.ano_lectivo && (
                <span className="text-xs text-slate-400">{turma.ano_lectivo}</span>
              )}
            </div>
            <h2 className="font-display font-bold text-navy-900 text-base md:text-lg leading-snug">
              {turma.name}
            </h2>
          </div>

          {/* Catecumenos count — hidden on mobile, visible on sm+ */}
          <div className="hidden sm:flex flex-col items-end gap-2 shrink-0">
            <div className="flex items-center gap-1.5 bg-cream-100 px-3 py-1.5 rounded-full">
              <Users className="w-3.5 h-3.5 text-slate-500" />
              <span className="text-xs font-semibold text-slate-700">
                {turma.total_catecumenos} catecúmenos
              </span>
            </div>
            {!!turma.programa && (
              <ProgramaButton programa={turma.programa as { titulo?: string | null; ficheiro: string }} />
            )}
            <PautaButton turma={turma.name} />
          </div>

          {/* Mobile: programa + pauta buttons (count hidden) */}
          <div className="sm:hidden shrink-0 flex flex-col items-end gap-2">
            {!!turma.programa && (
              <ProgramaButton programa={turma.programa as { titulo?: string | null; ficheiro: string }} />
            )}
            <PautaButton turma={turma.name} />
          </div>
        </div>

        {/* Unified info bar — catecismo + local/dia/hora all inline */}
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2.5 text-sm text-slate-500">
          {/* Subtitle fields (catecismo etc.) inline */}
          {subtitleFields.map(f => {
            const val = turmaAny[f.fieldname];
            if (!val) return null;
            return (
              <span key={f.fieldname} className="flex items-center gap-1.5 font-medium text-slate-600 truncate max-w-[200px]">
                <BookOpen className="w-3.5 h-3.5 shrink-0 text-gold-500" />
                {String(val)}
              </span>
            );
          })}

          {/* Chip fields (local, dia, hora) */}
          {chipFields.length > 0 ? chipFields.map(f => {
            const val = turmaAny[f.fieldname];
            if (!val) return null;
            return (
              <span key={f.fieldname} className="flex items-center gap-1.5">
                {TURMA_FIELD_ICONS[f.fieldname]}
                {String(val)}
              </span>
            );
          }) : (
            // Fallback when no config
            <>
              {turma.local && <span className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400" />{turma.local}</span>}
              {turma.dia   && <span className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5 shrink-0 text-slate-400" />{turma.dia}</span>}
              {turma.hora  && <span className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 shrink-0 text-slate-400" />{turma.hora}</span>}
            </>
          )}
        </div>

      </div>
    </div>
  );
}

function phaseStripe(fase: string): string {
  const map: Record<string, string> = {
    '1ª Fase':          'bg-sky-400',
    '2ª Fase':          'bg-violet-400',
    '3ª Fase':          'bg-amber-400',
    'Pré-Catecumenato': 'bg-emerald-400',
    'Catecumenato':     'bg-rose-400',
  };
  return map[fase] ?? 'bg-gold-400';
}

// ── Field rendering helpers ───────────────────────────────────────────────────

function renderCellValue(cat: CatecumenoCompleto, field: FieldConfigItem): React.ReactNode {
  const val = getCatValue(cat, field.fieldname);

  if (field.fieldname === 'name') {
    const bday = isBirthdayToday(cat.data_de_nascimento);
    const bdaySoon = !bday && isBirthdaySoon(cat.data_de_nascimento);
    return (
      <div className="flex items-center gap-1.5 min-w-0">
        {bday && (
          <span title={`Aniversário hoje! · ${nextBirthdayDate(cat.data_de_nascimento!)}`}>
            <Cake className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          </span>
        )}
        {bdaySoon && (
          <span title={`Em ${daysUntilBirthday(cat.data_de_nascimento!)} dias · ${nextBirthdayDate(cat.data_de_nascimento!)}`}>
            <Cake className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          </span>
        )}
        <span className="text-sm font-medium text-navy-900 truncate">{String(val ?? '')}</span>
      </div>
    );
  }

  if (field.fieldname === 'idade') {
    const age = calcAge(cat.data_de_nascimento, cat.idade);
    return <span className="text-sm text-slate-500">{age !== null ? age : '—'}</span>;
  }

  if (field.fieldtype === 'Date') {
    return <span className="text-sm text-slate-500">{formatDate(val as string | null)}</span>;
  }

  if (field.fieldtype === 'Check') {
    return <span className="text-sm text-slate-500">{val ? 'Sim' : 'Não'}</span>;
  }

  return (
    <span className="text-sm text-slate-500 truncate">
      {val !== null && val !== undefined && String(val) !== '' ? String(val) : '—'}
    </span>
  );
}

function MobileSubtitle({ cat, columns }: { cat: CatecumenoCompleto; columns: FieldConfigItem[] }) {
  const items = columns
    .filter(f => f.fieldname !== 'name')
    .slice(0, 3)
    .flatMap((f): React.ReactNode[] => {
      const val = getCatValue(cat, f.fieldname);
      // Skip empty, null, and numeric zero (avoids showing "0" for fields that may not exist)
      if (val === null || val === undefined || val === 0 || String(val) === '') return [];
      const text =
        f.fieldtype === 'Date'  ? formatDate(val as string | null) :
        f.fieldtype === 'Check' ? (val ? 'Sim' : null) :
        String(val);
      if (!text) return [];
      return [<span key={f.fieldname} className="text-xs text-slate-400 truncate max-w-[150px]">{text}</span>];
    });
  if (!items.length) return null;
  return <div className="flex items-center gap-3 mt-0.5 flex-wrap">{items}</div>;
}

function renderPanelValue(val: string | number | boolean | null | undefined, field: FieldConfigItem): string {
  if (field.fieldtype === 'Date') return formatDate(val as string | null);
  if (field.fieldtype === 'Check') return val ? 'Sim' : 'Não';
  if (field.fieldname === 'sexo') return val === 'M' ? 'Masculino' : val === 'F' ? 'Feminino' : (val as string) || '—';
  if (val !== null && val !== undefined && String(val) !== '') return String(val);
  return '—';
}

// ── Field input ───────────────────────────────────────────────────────────────

const inputCls = 'w-full px-3 py-2 rounded-lg border border-cream-300 bg-cream-50 text-sm text-navy-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-gold-400/50 focus:border-gold-400 transition-all';

interface FieldInputProps {
  field: FieldConfigItem;
  value: string | number;
  onChange: (v: string | number) => void;
}

// Sugestões clicáveis por cima do texto (ex.: motivos da pauta). Um clique escreve a sugestão,
// troca a que foi escolhida antes, ou junta-a com "; " ao que foi escrito à mão; ao escrever,
// ficam só as que batem com o que se escreve. O valor continua a ser texto livre.
function TextoComSugestoes({ sugestoes, value, onChange, children }: {
  sugestoes: string[];
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) {
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const v = value.trim();
  const ultimo = v === escolhida ? '' : (v.split(';').pop() ?? '').trim();
  const bate = (s: string) => !ultimo || norm(s).includes(norm(ultimo));
  const visiveis = sugestoes.some(bate) ? sugestoes.filter(bate) : sugestoes;

  const escolher = (s: string) => {
    let novo: string;
    if (!v || v === escolhida) novo = s;
    else {
      const partes = v.split(';').map(x => x.trim()).filter(Boolean);
      if (partes.some(p => norm(p) === norm(s))) novo = v;                // já lá está
      else {
        const ult = partes[partes.length - 1];
        // a última parte escrita é o começo desta sugestão ("falt" → "Falta de comparência"): completa-a
        if (ult && norm(s).includes(norm(ult)) && ult.length < s.length) partes[partes.length - 1] = s;
        else partes.push(s);
        novo = partes.join('; ');
      }
    }
    setEscolhida(novo === s ? s : null);
    onChange(novo);
  };

  return (
    <div>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {visiveis.map(s => {
          const activa = norm(s) === norm(v);
          return (
            <button
              key={s}
              type="button"
              onClick={() => escolher(s)}
              aria-pressed={activa}
              className={`px-2.5 py-1 rounded-full border text-xs transition-colors ${
                activa
                  ? 'bg-navy-900 border-navy-900 text-white'
                  : 'bg-cream-50 border-cream-300 text-slate-700 hover:border-gold-400'
              }`}
            >
              {s}
            </button>
          );
        })}
      </div>
      {children}
    </div>
  );
}

function FieldInput({ field, value, onChange }: FieldInputProps) {
  if (field.fieldtype === 'Select' && field.options) {
    const opts = field.options.split('\n').filter(Boolean);
    const labelOf = (o: string) => o === 'M' ? 'Masculino' : o === 'F' ? 'Feminino' : o;
    return (
      <select value={String(value ?? '')} onChange={e => onChange(e.target.value)} className={inputCls}>
        <option value="">—</option>
        {opts.map(o => <option key={o} value={o}>{labelOf(o)}</option>)}
      </select>
    );
  }

  if (field.fieldtype === 'Check') {
    const on = Number(value) === 1;
    const opt = (label: string, active: boolean, v: number) => (
      <button
        type="button"
        onClick={() => onChange(v)}
        aria-pressed={active}
        className={`flex-1 py-2 text-sm font-medium transition-colors ${
          active ? 'bg-navy-900 text-white' : 'bg-cream-50 text-slate-600 hover:bg-cream-100'
        }`}
      >
        {label}
      </button>
    );
    return (
      <div className="flex rounded-lg border border-cream-300 overflow-hidden divide-x divide-cream-300">
        {opt('Sim', on, 1)}
        {opt('Não', !on, 0)}
      </div>
    );
  }

  if (field.fieldtype === 'Int' || field.fieldtype === 'Float') {
    const num = typeof value === 'number' ? value : (parseInt(String(value), 10) || 0);
    return (
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onChange(Math.max(0, num - 1))}
          className="w-8 h-8 rounded-lg bg-cream-100 hover:bg-cream-200 text-navy-900 font-bold text-sm transition-colors shrink-0"
        >−</button>
        <input
          type="number"
          min={0}
          value={num}
          onChange={e => onChange(Math.max(0, parseInt(e.target.value, 10) || 0))}
          className={`flex-1 text-center ${inputCls}`}
        />
        <button
          type="button"
          onClick={() => onChange(num + 1)}
          className="w-8 h-8 rounded-lg bg-cream-100 hover:bg-cream-200 text-navy-900 font-bold text-sm transition-colors shrink-0"
        >+</button>
      </div>
    );
  }

  if (field.fieldtype === 'Date') {
    return (
      <input
        type="date"
        value={String(value ?? '')}
        onChange={e => onChange(e.target.value)}
        className={inputCls}
      />
    );
  }

  if (['Text', 'Small Text', 'Long Text'].includes(field.fieldtype)) {
    const textarea = (
      <textarea
        value={String(value ?? '')}
        onChange={e => onChange(e.target.value)}
        rows={3}
        className={`${inputCls} resize-none`}
      />
    );
    if (!field.sugestoes?.length) return textarea;
    return <TextoComSugestoes sugestoes={field.sugestoes} value={String(value ?? '')} onChange={onChange}>{textarea}</TextoComSugestoes>;
  }

  const inputType =
    field.fieldname.includes('contacto') || field.fieldname.includes('phone') || field.fieldname.includes('tel')
      ? 'tel'
      : 'text';
  return (
    <input
      type={inputType}
      value={String(value ?? '')}
      onChange={e => onChange(e.target.value)}
      className={inputCls}
    />
  );
}

// ── Side Panel ────────────────────────────────────────────────────────────────

interface SidePanelProps {
  open: boolean;
  cat: CatecumenoCompleto | null;
  turma: TurmaComCatecumenos | null;
  fieldConfig: FieldConfigItem[];
  sectionConfig: PortalSectionConfig[];
  allCatecumenos: CatecumenoCompleto[];
  catIndex: number;
  onNavigate: (cat: CatecumenoCompleto, idx: number) => void;
  onClose: () => void;
  onSaved: (updated: CatecumenoCompleto) => void;
}

function SidePanel({ open, cat, turma, fieldConfig, sectionConfig, allCatecumenos, catIndex, onNavigate, onClose, onSaved }: SidePanelProps) {
  const [form, setForm] = useState<Record<string, string | number>>({});
  const [saving,       setSaving]       = useState(false);
  const [saved,        setSaved]        = useState(false);
  const [error,        setError]        = useState('');
  const [confirmClose, setConfirmClose] = useState(false);

  // ── Pull-to-close (mobile bottom sheet) ──────────────────────────────────────
  const panelRef    = useRef<HTMLDivElement>(null);
  const pullStartY  = useRef(0);
  const pulling     = useRef(false);
  const [isPulling, setIsPulling] = useState(false);

  function startPull(clientY: number) {
    pullStartY.current = clientY;
    pulling.current    = true;
    setIsPulling(true);
  }

  useEffect(() => {
    if (!open) return;

    function onTouchMove(e: TouchEvent) {
      if (!pulling.current || !panelRef.current) return;
      const delta = e.touches[0].clientY - pullStartY.current;
      if (delta <= 0) return;
      e.preventDefault();
      panelRef.current.style.transform = `translateY(${delta}px)`;
    }

    function onTouchEnd() {
      if (!pulling.current || !panelRef.current) return;
      pulling.current = false;

      const el = panelRef.current;
      const raw = el.style.transform.match(/translateY\(([^p]+)px\)/);
      const dragY = raw ? parseFloat(raw[1]) : 0;

      if (dragY > 100) {
        // Animate to fully off-screen from current position, then close
        el.style.transition = 'transform 0.22s ease-in';
        el.style.transform  = 'translateY(110dvh)';
        setTimeout(() => {
          el.style.transition = '';
          el.style.transform  = '';
          setIsPulling(false);
          onClose();
        }, 220);
      } else {
        // Spring back
        el.style.transition = 'transform 0.35s cubic-bezier(0.32,0.72,0,1)';
        el.style.transform  = '';
        setTimeout(() => { el.style.transition = ''; }, 350);
        setIsPulling(false);
      }
    }

    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend',  onTouchEnd);
    return () => {
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend',  onTouchEnd);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Reset form when a new catecumeno is opened
  useEffect(() => {
    if (!cat) return;
    const initial: Record<string, string | number> = {};
    fieldConfig.forEach(f => {
      if (f.source === 'turma') return;
      const raw = getCatValue(cat, f.fieldname);
      if (f.fieldtype === 'Check') {
        initial[f.fieldname] = Number(raw) === 1 ? 1 : 0;
      } else if (f.fieldtype === 'Int' || f.fieldtype === 'Float') {
        initial[f.fieldname] = raw !== null && raw !== undefined ? Number(raw) : 0;
      } else {
        initial[f.fieldname] = raw !== null && raw !== undefined ? String(raw) : '';
      }
    });
    // Seed idade from live calculation if data_de_nascimento is present
    const liveAge = calcAge(cat.data_de_nascimento, cat.idade);
    if (liveAge !== null) initial['idade'] = liveAge;
    setForm(initial);
  }, [cat, fieldConfig]);

  // Reset transient UI state only when a different catecumeno is shown — re-seeding the
  // form with the saved data (same catecumeno) must not wipe the "Guardado!" feedback.
  useEffect(() => {
    setSaved(false);
    setConfirmClose(false);
    setError('');
  }, [cat?.name]);

  // Detect unsaved changes by comparing form values against the current cat snapshot
  const isDirty = useMemo(() => {
    if (!cat) return false;
    return fieldConfig.some(f => {
      if (!f.editable || f.source === 'turma') return false;
      const raw     = getCatValue(cat, f.fieldname);
      const current = form[f.fieldname];
      if (f.fieldtype === 'Check') {
        return (Number(raw) === 1 ? 1 : 0) !== (Number(current) === 1 ? 1 : 0);
      }
      if (f.fieldtype === 'Int' || f.fieldtype === 'Float') {
        return (raw !== null && raw !== undefined ? Number(raw) : 0) !==
               (current !== null && current !== undefined ? Number(current) : 0);
      }
      return (raw !== null && raw !== undefined ? String(raw) : '') !==
             (current !== null && current !== undefined ? String(current) : '');
    });
  }, [form, cat, fieldConfig]);

  // Guard close: if dirty show inline confirmation; otherwise close immediately
  function handleClose() {
    if (isDirty) { setConfirmClose(true); }
    else { onClose(); }
  }

  // Close on Escape — guarded
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmClose) { setConfirmClose(false); }
        else { handleClose(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isDirty, confirmClose]);

  const panelFields = useMemo(
    () => fieldConfig.filter(f => f.show_in_panel && f.fieldname !== 'name'),
    [fieldConfig],
  );

  // "doc" para as condições: valores gravados + os que estão a ser editados (como no formulário do Frappe)
  const docAtual = useMemo(() => {
    const d: Record<string, unknown> = { ...(cat as unknown as Record<string, unknown> || {}), ...form };
    Object.entries(ALIAS_DOCTYPE).forEach(([alias, real]) => {
      if (alias in d && !(real in d)) d[real] = d[alias];
    });
    return d;
  }, [cat, form]);
  const visivel     = (f: FieldConfigItem) => avaliarCondicao(f.depends_on, docAtual, true);
  const obrigatorio = (f: FieldConfigItem) => Boolean(f.reqd) || avaliarCondicao(f.mandatory_depends_on, docAtual, false);
  const soLeitura   = (f: FieldConfigItem) => avaliarCondicao(f.read_only_depends_on, docAtual, false);
  const podeEditar  = (f: FieldConfigItem) => f.editable && f.source !== 'turma' && !soLeitura(f);

  // Resolve value for any field, regardless of source
  function resolveValue(field: FieldConfigItem): unknown {
    if (field.source === 'turma' && turma) {
      return (turma as unknown as Record<string, unknown>)[field.fieldname];
    }
    return cat ? getCatValue(cat, field.fieldname) : undefined;
  }

  // Group by section; sectionConfig drives order, label, and icon.
  // Sections not listed in sectionConfig appear after declared ones, in discovery order.
  const sections = useMemo(() => {
    const map: Record<string, FieldConfigItem[]> = {};
    const discovered: string[] = [];
    panelFields.forEach(f => {
      const key = f.panel_section || '';
      if (!map[key]) { map[key] = []; discovered.push(key); }
      map[key].push(f);
    });

    const configMap = new Map(sectionConfig.map(s => [s.section_key, s]));
    const declared  = sectionConfig.map(s => s.section_key).filter(k => map[k]);
    const extras    = discovered.filter(k => !configMap.has(k) && map[k]);

    return [...declared, ...extras].map(key => {
      const cfg = configMap.get(key);
      return {
        key,
        title: (cfg?.label ?? key) || 'Informações',
        icon:  cfg?.icon  ?? '',
        fields: map[key],
      };
    });
  }, [panelFields, sectionConfig]);

  async function handleSave() {
    if (!cat) return;
    const emFalta = fieldConfig
      .filter(f => f.show_in_panel && podeEditar(f) && visivel(f) && obrigatorio(f) && valorVazio(f, form[f.fieldname]))
      .map(f => f.label);
    if (emFalta.length) {
      setError(`Preencha: ${emFalta.join(', ')}`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload: Record<string, string | number | null | undefined> = {
        row_name: cat.row_name,
      };
      fieldConfig.filter(f => f.editable && f.source !== 'turma').forEach(f => {
        payload[f.fieldname] = form[f.fieldname] ?? null;
      });
      // Always include computed idade when data_de_nascimento is editable
      if ('idade' in form && !('idade' in payload)) {
        payload['idade'] = form['idade'] ?? null;
      }

      await api.atualizarCatecumeno(cat.name, payload);

      // Build updated catecumeno for optimistic update
      const updated: CatecumenoCompleto = { ...cat };
      Object.entries(payload).forEach(([k, v]) => {
        if (k !== 'row_name') (updated as unknown as Record<string, unknown>)[k] = v;
      });

      onSaved(updated); // updates table data; panel stays open
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(String((e as Error).message || e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {/* Backdrop — above the mobile bottom tab bar (z-[60]) so it can't be tapped through */}
      <div
        className={`fixed inset-0 bg-navy-900/40 z-[65] transition-opacity duration-300 ${open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
        onClick={handleClose}
      />

      {/* Panel — right drawer on desktop, bottom sheet on mobile.
          z-[70] keeps the footer/Guardar button above the mobile bottom tab bar (z-[60]). */}
      <div
        ref={panelRef}
        className={[
          'fixed z-[70] bg-white shadow-2xl flex flex-col',
          // Only animate via CSS when not being dragged manually
          isPulling ? '' : 'transition-transform duration-300 ease-in-out',
          // Mobile: bottom sheet
          'inset-x-0 bottom-0 sheet-h-90 rounded-t-2xl overflow-hidden',
          // Desktop: full-height right drawer
          'md:top-0 md:bottom-0 md:right-0 md:left-auto md:h-auto md:rounded-none md:overflow-visible',
          'md:w-[42%] md:max-w-2xl',
          open
            ? 'translate-y-0 md:translate-y-0 md:translate-x-0'
            : 'translate-y-full md:translate-y-0 md:translate-x-full',
        ].join(' ')}
      >
        {cat && (
          <>
            {/* Drag handle (mobile only) — touch here to pull down and close */}
            <div
              className="md:hidden flex justify-center pt-3 pb-2 shrink-0 touch-none select-none cursor-grab active:cursor-grabbing"
              onTouchStart={e => startPull(e.touches[0].clientY)}
            >
              <div className="w-12 h-1.5 rounded-full bg-cream-300" />
            </div>

            {/* Header — two rows: [name · prev/next · close] and [chips], so
                every control stays visible on narrow phones without squeezing the name */}
            <div className="px-4 py-3 border-b border-cream-200 shrink-0 space-y-2">
              <div className="flex items-center gap-2">
                <h3 className="min-w-0 flex-1 font-display font-bold text-navy-900 text-base leading-tight flex items-center gap-2">
                  <span className="truncate">{cat.name}</span>
                  {isDirty && !saved && (
                    <span className="inline-block w-2 h-2 rounded-full bg-amber-400 shrink-0" title="Alterações não guardadas" />
                  )}
                </h3>

                {/* Mobile: prev/next navigator */}
                {allCatecumenos.length > 1 && (
                  <div className="md:hidden flex items-center gap-0.5 shrink-0 self-center">
                    <button
                      onClick={() => {
                        if (isDirty) { setError('Guarde as alterações antes de navegar.'); return; }
                        if (catIndex > 0) onNavigate(allCatecumenos[catIndex - 1], catIndex - 1);
                      }}
                      disabled={catIndex === 0}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-navy-900 hover:bg-cream-100 disabled:opacity-25 transition-colors"
                      aria-label="Anterior"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs text-slate-400 tabular-nums min-w-[2.6rem] text-center select-none">
                      {catIndex + 1}/{allCatecumenos.length}
                    </span>
                    <button
                      onClick={() => {
                        if (isDirty) { setError('Guarde as alterações antes de navegar.'); return; }
                        if (catIndex < allCatecumenos.length - 1) onNavigate(allCatecumenos[catIndex + 1], catIndex + 1);
                      }}
                      disabled={catIndex === allCatecumenos.length - 1}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-navy-900 hover:bg-cream-100 disabled:opacity-25 transition-colors"
                      aria-label="Próximo"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <button
                  onClick={handleClose}
                  className="p-1.5 -mr-1.5 rounded-lg text-slate-400 hover:text-navy-900 hover:bg-cream-100 transition-colors shrink-0"
                  aria-label="Fechar"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 overflow-hidden">
                <PhaseChip fase={cat.fase} />
                <span className={`shrink-0 whitespace-nowrap text-xs px-2 py-0.5 rounded-full font-medium ${
                  cat.status === 'Activo'
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-cream-200 text-slate-600'
                }`}>
                  {cat.status}
                </span>
              </div>
            </div>

            {/* Unsaved-changes confirmation — sticky at the top of the body so it's
                always visible regardless of scroll position or mobile viewport quirks */}
            {confirmClose && (
              <div className="sticky top-0 z-10 px-5 py-3 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center gap-2 shrink-0">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 flex-1 min-w-[10rem]">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  Tem alterações não guardadas. Deseja sair?
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => setConfirmClose(false)}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-navy-900 text-white hover:bg-navy-800 transition-colors"
                  >
                    Continuar a editar
                  </button>
                  <button
                    onClick={() => { setConfirmClose(false); onClose(); }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-rose-600 border border-rose-200 hover:bg-rose-50 transition-colors"
                  >
                    Sair
                  </button>
                </div>
              </div>
            )}

            {/* Body — scrollable */}
            <div className="overflow-y-auto flex-1 min-h-0 px-5 pt-4 pb-8 space-y-6">
              {error && (
                <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-3">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <p className="text-sm text-rose-700">{error}</p>
                </div>
              )}

              {/* Section quick-jump pills (mobile only, shown when there are 2+ sections) */}
              {sections.length > 1 && (
                <div className="md:hidden -mx-5 px-5 flex gap-2 overflow-x-auto no-scrollbar pb-1">
                  {sections.map(section => {
                    const Ic = section.icon ? SECTION_ICONS[section.icon] : null;
                    return (
                      <button
                        key={section.key}
                        onClick={() => {
                          document
                            .getElementById(`panel-section-${section.key}`)
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-cream-300 bg-cream-50 text-xs font-semibold text-slate-600 hover:bg-cream-100 active:bg-cream-200 transition-colors"
                      >
                        {Ic && <Ic className="w-3 h-3 shrink-0" />}
                        {section.title}
                      </button>
                    );
                  })}
                </div>
              )}

              {sections.map(section => {
                const IconComponent = section.icon ? SECTION_ICONS[section.icon] : null;
                const camposVisiveis = section.fields.filter(visivel);
                if (!camposVisiveis.length) return null;
                return (
                <div key={section.key} id={`panel-section-${section.key}`}>
                  <div className="flex items-center gap-1.5 mb-3">
                    {IconComponent && (
                      <IconComponent className="w-3 h-3 text-slate-400 shrink-0" />
                    )}
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                      {section.title}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {camposVisiveis.map(field => (
                      <div
                        key={field.fieldname}
                        className={field.col_span === '1' ? 'col-span-1' : 'col-span-2'}
                      >
                        <label className="block text-xs font-medium text-slate-500 mb-1">
                          {field.label}
                          {podeEditar(field) && obrigatorio(field) && <span className="text-rose-500 ml-0.5">*</span>}
                        </label>
                        {podeEditar(field) ? (
                          <FieldInput
                            field={field}
                            value={form[field.fieldname] ?? ''}
                            onChange={v => setForm(f => {
                              const next = { ...f, [field.fieldname]: v };
                              if (field.fieldname === 'data_de_nascimento' && v) {
                                const age = calcAge(String(v), null);
                                if (age !== null) next['idade'] = age;
                              }
                              return next;
                            })}
                          />
                        ) : (
                          <p className="text-sm text-navy-900 bg-cream-50 rounded-lg px-3 py-2 border border-cream-200">
                            {renderPanelValue(
                              // Show live form value for idade so auto-calc is visible immediately
                              field.fieldname === 'idade' && 'idade' in form
                                ? (form['idade'] as string | number | null)
                                : resolveValue(field) as string | number | boolean | null,
                              field,
                            )}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                );
              })}

            </div>

            {/* Footer — pinned below the scrollable body. The panel sits above the
                mobile bottom tab bar (z-[70] vs z-[60]), so this is always visible. */}
            {fieldConfig.some(f => f.editable) && (
              <div className="shrink-0 flex gap-3 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-cream-200 bg-white md:justify-end">
                <button
                  onClick={handleClose}
                  className="flex-1 md:flex-none px-4 py-2.5 rounded-lg text-sm font-medium text-slate-600 border border-cream-300 hover:bg-cream-100 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving || saved}
                  className={`flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-white text-sm font-semibold transition-all disabled:cursor-default ${
                    saved
                      ? 'bg-emerald-600'
                      : 'bg-navy-900 hover:bg-navy-800 disabled:opacity-50'
                  }`}
                >
                  {saving ? (
                    <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  ) : saved ? (
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {saving ? 'A guardar...' : saved ? 'Guardado!' : 'Guardar'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

// ── Catecumenos Table ─────────────────────────────────────────────────────────

interface TableProps {
  catecumenos: CatecumenoCompleto[];
  fieldConfig: FieldConfigItem[];
  onSelect: (cat: CatecumenoCompleto) => void;
}

function CatecumenosTable({ catecumenos, fieldConfig, onSelect }: TableProps) {
  const [query,     setQuery]     = useState('');
  const [sortField, setSortField] = useState<string | null>(null);
  const [sortDir,   setSortDir]   = useState<'asc' | 'desc'>('asc');

  const tableColumns = useMemo(
    () => fieldConfig.filter(f => f.show_in_table),
    [fieldConfig],
  );

  function toggleSort(fieldname: string) {
    if (sortField === fieldname) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(fieldname);
      setSortDir('asc');
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim();
    const base = q
      ? catecumenos.filter(c =>
          contem([c.name, ...tableColumns.map(f => getCatValue(c, f.fieldname))], q)
        )
      : catecumenos;

    if (!sortField) return base;

    const col = tableColumns.find(f => f.fieldname === sortField);
    return [...base].sort((a, b) => {
      const av = getCatValue(a, sortField);
      const bv = getCatValue(b, sortField);
      // Nulls always last regardless of direction
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;

      let cmp = 0;
      if (col && (col.fieldtype === 'Int' || col.fieldtype === 'Float')) {
        cmp = Number(av) - Number(bv);
      } else {
        // ISO dates sort correctly as strings; everything else uses locale compare
        cmp = String(av).localeCompare(String(bv), 'pt', { sensitivity: 'base' });
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [catecumenos, query, sortField, sortDir, tableColumns]);

  // Build dynamic grid template for desktop header + rows
  const gridTemplate = [
    ...tableColumns.map(f => COL_WIDTHS[f.column_width] ?? '1fr'),
    '2rem', // action chevron
  ].join(' ');

  return (
    <div className="animate-fade-up-1">
      {/* Search — sticky on mobile so it stays accessible while scrolling */}
      <div className="sticky top-14 z-20 bg-cream-50/95 backdrop-blur-sm -mx-4 px-4 pt-2 pb-2 mb-1 md:static md:bg-transparent md:backdrop-blur-none md:mx-0 md:px-0 md:pt-0 md:pb-0 md:mb-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          <input
            type="search"
            placeholder="Filtrar por nome..."
            value={query}
            onChange={e => setQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-cream-300 bg-white text-sm text-navy-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-gold-400/50 focus:border-gold-400 transition-all shadow-warm-xs"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Count */}
      <p className="text-xs text-slate-400 mb-2 px-0.5">
        {filtered.length} de {catecumenos.length} catecúmenos
      </p>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-cream-200 shadow-warm-xs overflow-hidden">
        {filtered.length === 0 ? (
          <p className="text-center text-sm text-slate-400 py-12">Nenhum resultado.</p>
        ) : (
          <>
            {/* Desktop header */}
            {tableColumns.length > 0 && (
              <div
                className="hidden md:grid gap-2 px-4 py-1.5 border-b border-cream-200 bg-cream-50"
                style={{ gridTemplateColumns: gridTemplate }}
              >
                {tableColumns.map(f => {
                  const active = sortField === f.fieldname;
                  return (
                    <button
                      key={f.fieldname}
                      onClick={() => toggleSort(f.fieldname)}
                      className={`flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest truncate py-1 transition-colors group ${
                        active ? 'text-navy-900' : 'text-slate-400 hover:text-slate-600'
                      }`}
                    >
                      <span className="truncate">{f.label}</span>
                      {active
                        ? (sortDir === 'asc'
                            ? <ArrowUp   className="w-3 h-3 shrink-0" />
                            : <ArrowDown className="w-3 h-3 shrink-0" />)
                        : <ArrowUpDown className="w-3 h-3 shrink-0 opacity-0 group-hover:opacity-50 transition-opacity" />
                      }
                    </button>
                  );
                })}
                <span />
              </div>
            )}

            {/* Rows */}
            <div className="divide-y divide-cream-200">
              {filtered.map(cat => (
                <button
                  key={cat.name}
                  onClick={() => onSelect(cat)}
                  className="w-full text-left hover:bg-cream-50 transition-colors"
                >
                  {/* Desktop row */}
                  <div
                    className="hidden md:grid gap-2 items-center px-4 py-3"
                    style={{ gridTemplateColumns: gridTemplate }}
                  >
                    {tableColumns.map(f => (
                      <div key={f.fieldname} className="min-w-0 overflow-hidden">
                        {renderCellValue(cat, f)}
                      </div>
                    ))}
                    <ChevronRight className="w-4 h-4 text-slate-300" />
                  </div>

                  {/* Mobile row */}
                  <div className="md:hidden flex items-center gap-3 px-4 py-3.5">
                    {/* Initials avatar */}
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sm font-bold ${initialsColor(cat.name)}`}>
                      {cat.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        {isBirthdayToday(cat.data_de_nascimento) && (
                          <Cake className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        )}
                        {!isBirthdayToday(cat.data_de_nascimento) && isBirthdaySoon(cat.data_de_nascimento) && (
                          <Cake className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        )}
                        <span className="text-sm font-semibold text-navy-900 truncate">{cat.name}</span>
                      </div>
                      <MobileSubtitle cat={cat} columns={tableColumns} />
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                  </div>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── Aviso Modal ───────────────────────────────────────────────────────────────

// ── "Cada login" deduplication via cookie (shared across tabs, 30-min TTL) ────
// sessionStorage would be per-tab; a cookie survives across tabs and a quick
// page reload while expiring naturally after inactivity.

const AVISO_SESSION_COOKIE = 'aviso_sessao';
const AVISO_SESSION_TTL_MIN = 30;

function readCookie(name: string): string {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : '';
}

function writeCookie(name: string, value: string, minutes: number): void {
  const expires = new Date(Date.now() + minutes * 60 * 1000).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/catequista/; SameSite=Lax`;
}

function getSessionViews(): Set<string> {
  try {
    const raw = readCookie(AVISO_SESSION_COOKIE);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch { return new Set(); }
}

function addSessionView(name: string): void {
  try {
    const views = getSessionViews();
    views.add(name);
    // Writing refreshes the TTL — clock resets from the last dismissal
    writeCookie(AVISO_SESSION_COOKIE, JSON.stringify(Array.from(views)), AVISO_SESSION_TTL_MIN);
  } catch { /* ignore */ }
}

// ── Aviso view-log retry queue (persists across page reloads) ─────────────────

const AVISO_RETRY_KEY = 'aviso_visto_retry';

function getPendingRetries(): string[] {
  try { return JSON.parse(localStorage.getItem(AVISO_RETRY_KEY) || '[]'); }
  catch { return []; }
}

function enqueueRetry(avisoName: string): void {
  try {
    const q = getPendingRetries();
    if (!q.includes(avisoName))
      localStorage.setItem(AVISO_RETRY_KEY, JSON.stringify([...q, avisoName]));
  } catch { /* storage unavailable */ }
}

function dequeueRetry(avisoName: string): void {
  try {
    localStorage.setItem(
      AVISO_RETRY_KEY,
      JSON.stringify(getPendingRetries().filter(n => n !== avisoName)),
    );
  } catch { /* ignore */ }
}

async function drainAvisoRetryQueue(): Promise<void> {
  const pending = getPendingRetries();
  if (!pending.length) return;
  for (const name of pending) {
    try {
      await api.marcarAvisoVisto(name);
      dequeueRetry(name);
    } catch { /* still offline — leave for next drain */ }
  }
}

function AvisoModal({
  avisos,
  onDismissed,
}: {
  avisos: AvisoAtivo[];
  onDismissed: (aviso: AvisoAtivo) => void;
}) {
  const [idx, setIdx] = useState(0);
  const [dismissing, setDismissing] = useState(false);

  // Filter out "Cada login" avisos already seen this session
  const queue = useMemo(() => {
    const sessionViews = getSessionViews();
    return avisos.filter(a => {
      if (a.modo_exibicao === 'Cada login' && sessionViews.has(a.name)) return false;
      return true;
    });
  }, [avisos]);

  if (queue.length === 0 || idx >= queue.length) return null;

  const aviso = queue[idx];
  const isUrgente = aviso.prioridade === 'Urgente';

  async function handleCompreendi() {
    if (dismissing) return;

    // Capture before state updates re-render
    const avisoName = aviso.name;
    const modo      = aviso.modo_exibicao;

    // Advance immediately — user intent is confirmed regardless of network
    if (modo === 'Cada login') addSessionView(avisoName);
    onDismissed(aviso);
    setIdx(i => i + 1);

    // Log server-side in the background; retry later if offline
    try {
      await api.marcarAvisoVisto(avisoName);
    } catch {
      enqueueRetry(avisoName);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-navy-900/70 backdrop-blur-sm">
      <div
        className={`relative w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-fade-up
          ${isUrgente ? 'bg-rose-50 border-2 border-rose-300' : 'bg-white border border-cream-200'}`}
      >
        {/* Priority stripe */}
        {isUrgente && <div className="h-1.5 w-full bg-rose-500" />}
        {!isUrgente && <div className="h-1.5 w-full bg-gold-400" />}

        <div className="p-6">
          {/* Counter badge when multiple */}
          {queue.length > 1 && (
            <span className="inline-block mb-3 text-xs font-semibold text-slate-400 bg-cream-100 px-2.5 py-0.5 rounded-full">
              {idx + 1} / {queue.length}
            </span>
          )}

          {isUrgente && (
            <div className="flex items-center gap-2 mb-2">
              <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
              <span className="text-xs font-bold text-rose-600 uppercase tracking-wider">Urgente</span>
            </div>
          )}

          <h2 className={`font-display font-bold text-lg mb-3 ${isUrgente ? 'text-rose-900' : 'text-navy-900'}`}>
            {aviso.titulo}
          </h2>
          <div
            className="text-sm text-slate-600 leading-relaxed aviso-richtext"
            dangerouslySetInnerHTML={{ __html: aviso.mensagem }}
          />
        </div>

        <div className="px-6 pb-6 space-y-3">
          {aviso.anexo && (
            <a
              href={aviso.anexo.startsWith('http') ? aviso.anexo : FRAPPE_URL + aviso.anexo}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex items-center justify-center gap-2 w-full py-2.5 rounded-xl
                border text-sm font-semibold transition-colors
                ${isUrgente
                  ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
            >
              <FileDown className="w-4 h-4 shrink-0" />
              {aviso.anexo_label || 'Descarregar Circular'}
            </a>
          )}
          <button
            onClick={handleCompreendi}
            disabled={dismissing}
            className={`w-full py-3 rounded-xl font-semibold text-sm transition-all
              ${isUrgente
                ? 'bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-60'
                : 'bg-navy-900 hover:bg-navy-800 text-white disabled:opacity-60'
              }`}
          >
            {dismissing ? 'A registar...' : 'Compreendi'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Birthday Panel ────────────────────────────────────────────────────────────

interface BirthdayEntry {
  name: string;
  dob: string;
  age: number | null;
  turmaName: string;
  daysUntil: number;
}

function birthdayDaysLabel(days: number): string {
  if (days === 0) return 'Hoje!';
  if (days === 1) return 'Amanhã';
  return `Em ${days} dias`;
}

function BirthdayRow({ entry, highlight }: { entry: BirthdayEntry; highlight?: boolean }) {
  const isToday = entry.daysUntil === 0;
  const turningAge = entry.age !== null
    ? (isToday ? entry.age : entry.age + 1)
    : null;

  return (
    <div className={`flex items-center gap-3 px-3.5 py-3 rounded-xl border ${
      isToday
        ? 'bg-amber-50 border-amber-200'
        : highlight
          ? 'bg-cream-50 border-cream-200'
          : 'bg-white border-cream-200'
    }`}>
      <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
        isToday ? 'bg-amber-200' : 'bg-cream-200'
      }`}>
        <Cake className={`w-4 h-4 ${isToday ? 'text-amber-600' : 'text-slate-400'}`} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-navy-900 truncate">{entry.name}</p>
        <p className="text-xs text-slate-400 truncate">{entry.turmaName}</p>
      </div>
      <div className="text-right shrink-0">
        <p className={`text-xs font-semibold ${isToday ? 'text-amber-600' : 'text-slate-600'}`}>
          {birthdayDaysLabel(entry.daysUntil)}
        </p>
        <p className="text-xs text-slate-400">
          {nextBirthdayDate(entry.dob)}{turningAge !== null ? ` · ${turningAge} anos` : ''}
        </p>
      </div>
    </div>
  );
}

function BirthdayPanel({
  open,
  onClose,
  turmas,
}: {
  open: boolean;
  onClose: () => void;
  turmas: TurmaComCatecumenos[];
}) {
  const bdPanelRef   = useRef<HTMLDivElement>(null);
  const bdPullStartY = useRef(0);
  const bdPulling    = useRef(false);
  const [bdIsPulling, setBdIsPulling] = useState(false);

  function startBdPull(clientY: number) {
    bdPullStartY.current = clientY;
    bdPulling.current    = true;
    setBdIsPulling(true);
  }

  useEffect(() => {
    if (!open) return;
    function onTouchMove(e: TouchEvent) {
      if (!bdPulling.current || !bdPanelRef.current) return;
      const delta = e.touches[0].clientY - bdPullStartY.current;
      if (delta <= 0) return;
      e.preventDefault();
      bdPanelRef.current.style.transform = `translateY(${delta}px)`;
    }
    function onTouchEnd() {
      if (!bdPulling.current || !bdPanelRef.current) return;
      bdPulling.current = false;
      const el  = bdPanelRef.current;
      const raw = el.style.transform.match(/translateY\(([^p]+)px\)/);
      const dragY = raw ? parseFloat(raw[1]) : 0;
      if (dragY > 100) {
        el.style.transition = 'transform 0.22s ease-in';
        el.style.transform  = 'translateY(110dvh)';
        setTimeout(() => { el.style.transition = ''; el.style.transform = ''; setBdIsPulling(false); onClose(); }, 220);
      } else {
        el.style.transition = 'transform 0.35s cubic-bezier(0.32,0.72,0,1)';
        el.style.transform  = '';
        setTimeout(() => { el.style.transition = ''; }, 350);
        setBdIsPulling(false);
      }
    }
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend',  onTouchEnd);
    return () => {
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend',  onTouchEnd);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const { thisWeek, thisMonth } = useMemo(() => {
    const week: BirthdayEntry[] = [];
    const month: BirthdayEntry[] = [];
    turmas.forEach(turma => {
      turma.catecumenos.forEach(cat => {
        if (!cat.data_de_nascimento) return;
        const days = daysUntilBirthday(cat.data_de_nascimento);
        const entry: BirthdayEntry = {
          name: cat.name,
          dob: cat.data_de_nascimento,
          age: calcAge(cat.data_de_nascimento, cat.idade),
          turmaName: turma.name,
          daysUntil: days,
        };
        if (days <= 7) week.push(entry);
        else if (days <= 30) month.push(entry);
      });
    });
    week.sort((a, b) => a.daysUntil - b.daysUntil);
    month.sort((a, b) => a.daysUntil - b.daysUntil);
    return { thisWeek: week, thisMonth: month };
  }, [turmas]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <>
      <div
        className={`fixed inset-0 bg-navy-900/40 z-[65] transition-opacity duration-300 ${open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
        onClick={onClose}
      />
      <div
        ref={bdPanelRef}
        className={[
          'fixed z-[70] bg-white shadow-2xl flex flex-col',
          bdIsPulling ? '' : 'transition-transform duration-300 ease-in-out',
          'inset-x-0 bottom-0 sheet-h-85 rounded-t-2xl overflow-hidden',
          'md:top-0 md:bottom-0 md:right-0 md:left-auto md:h-auto md:rounded-none md:overflow-visible',
          'md:w-[380px]',
          open
            ? 'translate-y-0 md:translate-y-0 md:translate-x-0'
            : 'translate-y-full md:translate-y-0 md:translate-x-full',
        ].join(' ')}
      >
        {/* Drag handle (mobile only) */}
        <div
          className="md:hidden flex justify-center pt-3 pb-2 shrink-0 touch-none select-none cursor-grab active:cursor-grabbing"
          onTouchStart={e => startBdPull(e.touches[0].clientY)}
        >
          <div className="w-12 h-1.5 rounded-full bg-cream-300" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-cream-200 shrink-0">
          <div className="flex items-center gap-2.5">
            <Cake className="w-5 h-5 text-amber-500" />
            <h3 className="font-display font-bold text-navy-900 text-base">Aniversariantes</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-navy-900 hover:bg-cream-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 min-h-0 px-5 py-5 space-y-6">
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">
              Esta Semana
            </p>
            {thisWeek.length === 0 ? (
              <p className="text-sm text-slate-400 italic">Nenhum aniversário esta semana.</p>
            ) : (
              <div className="space-y-2">
                {thisWeek.map(entry => (
                  <BirthdayRow key={entry.name + entry.dob} entry={entry} highlight />
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">
              Este Mês
            </p>
            {thisMonth.length === 0 ? (
              <p className="text-sm text-slate-400 italic">Nenhum outro aniversário este mês.</p>
            ) : (
              <div className="space-y-2">
                {thisMonth.map(entry => (
                  <BirthdayRow key={entry.name + entry.dob} entry={entry} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

// ── Proximos Retiros card ─────────────────────────────────────────────────────

const MONTH_SHORT = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

function RetiroCard({ retiro }: { retiro: RetiroProximo }) {
  const d = new Date(retiro.data);
  const day   = isNaN(d.getTime()) ? '—' : String(d.getDate()).padStart(2, '0');
  const month = isNaN(d.getTime()) ? '—' : MONTH_SHORT[d.getMonth()];

  return (
    <div className="flex items-start gap-3 py-3 border-b border-cream-200 last:border-0">
      {/* Date badge */}
      <div className="flex flex-col items-center justify-center bg-navy-900 text-white rounded-xl w-12 shrink-0 py-1.5">
        <span className="text-lg font-bold leading-none">{day}</span>
        <span className="text-[10px] font-semibold uppercase tracking-wide opacity-70">{month}</span>
      </div>
      {/* Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
          {retiro.fase_1 && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-violet-100 text-violet-700">
              {retiro.fase_1}
            </span>
          )}
          {retiro.fase_2 && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-violet-100 text-violet-700">
              {retiro.fase_2}
            </span>
          )}
        </div>
        <p className="text-sm font-semibold text-navy-900 truncate">{retiro.titulo}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
          {retiro.local && (
            <span className="flex items-center gap-1 text-xs text-slate-500">
              <MapPin className="w-3 h-3 shrink-0 text-slate-400" />
              {retiro.local}
            </span>
          )}
          {retiro.orador && (
            <span className="flex items-center gap-1 text-xs text-slate-500">
              <User className="w-3 h-3 shrink-0 text-slate-400" />
              {retiro.orador}
            </span>
          )}
        </div>
        {retiro.tema && (
          <p className="text-xs text-slate-400 italic mt-0.5 truncate">{retiro.tema}</p>
        )}
      </div>
    </div>
  );
}

function ProximosRetiros({ retiros }: { retiros: RetiroProximo[] }) {
  if (retiros.length === 0) return null;
  return (
    <div className="bg-white rounded-2xl border border-cream-200 shadow-warm-xs overflow-hidden mb-8 animate-fade-up">
      <div className="flex items-center gap-2.5 px-5 py-4 border-b border-cream-200">
        <Calendar className="w-4 h-4 text-navy-700 shrink-0" />
        <h2 className="font-display font-bold text-navy-900 text-sm">Próximos Retiros</h2>
        <span className="ml-auto text-xs font-semibold text-slate-400 bg-cream-100 px-2 py-0.5 rounded-full">
          {retiros.length}
        </span>
      </div>
      <div className="px-5 divide-y divide-cream-200">
        {retiros.map(r => <RetiroCard key={r.name} retiro={r} />)}
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const { loading: authLoading, auth } = useAuthGuard();
  const [turmas, setTurmas] = useState<TurmaComCatecumenos[]>([]);
  const [fieldConfig, setFieldConfig]     = useState<FieldConfigItem[]>([]);
  const [sectionConfig, setSectionConfig] = useState<PortalSectionConfig[]>([]);
  const [retiros, setRetiros] = useState<RetiroProximo[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState('');
  // Only a pointer — the catecumeno itself is always read from `turmas`, so reopening
  // the panel (or navigating prev/next) shows what was just saved, never a stale snapshot.
  const [panel, setPanel] = useState<{ turmaIdx: number; catName: string } | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closePanelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [birthdayPanelOpen, setBirthdayPanelOpen] = useState(false);
  const [avisos, setAvisos] = useState<AvisoAtivo[]>([]);

  const weekBirthdayCount = useMemo(
    () => turmas.flatMap(t => t.catecumenos).filter(c => isBirthdaySoon(c.data_de_nascimento)).length,
    [turmas],
  );

  // Drain any pending aviso-view retries once authenticated, and on tab refocus
  useEffect(() => {
    if (!auth) return;
    drainAvisoRetryQueue();
    const onVisible = () => { if (document.visibilityState === 'visible') drainAvisoRetryQueue(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [auth]);

  useEffect(() => {
    if (!auth) return;
    Promise.all([api.getMinhaTurma(), api.getFieldConfig(), api.getAvisosAtivos(), api.getProximosRetiros()])
      .then(([data, config, av, ret]) => {
        setTurmas(data);
        setFieldConfig(config.fields);
        setSectionConfig(config.sections);
        setAvisos(av);
        setRetiros(ret);
        setDataLoading(false);
      })
      .catch(e => {
        setDataError(String(e.message || e));
        setDataLoading(false);
      });
  }, [auth]);

  const openPanel = useCallback((cat: CatecumenoCompleto, turma: TurmaComCatecumenos, turmaIdx: number) => {
    // Cancel a pending clear from a just-closed panel, or it would blank this one
    if (closePanelTimer.current) clearTimeout(closePanelTimer.current);
    setPanel({ turmaIdx, catName: cat.name });
    setPanelOpen(true);
  }, []);

  const closePanel = useCallback(() => {
    setPanelOpen(false);
    // Delay clearing cat so exit animation completes
    if (closePanelTimer.current) clearTimeout(closePanelTimer.current);
    closePanelTimer.current = setTimeout(() => setPanel(null), 320);
  }, []);

  useEffect(() => () => {
    if (closePanelTimer.current) clearTimeout(closePanelTimer.current);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const panelTurma = panel ? turmas[panel.turmaIdx] ?? null : null;
  const panelCatIndex = panelTurma ? panelTurma.catecumenos.findIndex(c => c.name === panel!.catName) : -1;
  const panelCat = panelTurma && panelCatIndex >= 0 ? panelTurma.catecumenos[panelCatIndex] : null;

  const handleSaved = useCallback((updated: CatecumenoCompleto) => {
    // Optimistic update — the panel and table read from `turmas`, so both reflect it at once
    setTurmas(prev => prev.map(t => ({
      ...t,
      catecumenos: t.catecumenos.map(c => c.name === updated.name ? updated : c),
    })));

    setToast('Alterações guardadas');
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2500);

    // Then resync with the server (it may normalise values or sync shared fields)
    api.getMinhaTurma().then(setTurmas).catch(() => { /* keep optimistic data */ });
  }, []);

  const retry = useCallback(() => {
    setDataLoading(true);
    setDataError('');
    Promise.all([api.getMinhaTurma(), api.getFieldConfig(), api.getAvisosAtivos(), api.getProximosRetiros()])
      .then(([data, config, av, ret]) => { setTurmas(data); setFieldConfig(config.fields); setSectionConfig(config.sections); setAvisos(av); setRetiros(ret); })
      .catch(e => setDataError(String(e.message || e)))
      .finally(() => setDataLoading(false));
  }, []);

  if (authLoading) return <FullPageLoading />;

  return (
    <>
      {avisos.length > 0 && (
        <AvisoModal
          avisos={avisos}
          onDismissed={dismissed => setAvisos(prev => prev.filter(a => a.name !== dismissed.name))}
        />
      )}

      <Nav
        catequistaNome={auth?.catequista}
        birthdayCount={weekBirthdayCount}
        onAniversariantes={() => setBirthdayPanelOpen(true)}
      />

      <main className="max-w-5xl mx-auto px-4 py-8 pb-32 md:pb-8">
        {/* Page header */}
        <div className="mb-6 animate-fade-up">
          <h1 className="font-display font-bold text-navy-900 text-2xl">
            Olá, {auth?.catequista.split(' ')[0]} 👋
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {new Date().toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
        </div>

        {/* Upcoming retreats — only when data is loaded and there are retreats */}
        {!dataLoading && !dataError && retiros.length > 0 && (
          <ProximosRetiros retiros={retiros} />
        )}

        {dataLoading && (
          <div className="space-y-4">
            {[1, 2].map(i => (
              <div key={i} className="bg-white rounded-2xl border border-cream-200 p-5 animate-pulse">
                <div className="h-4 bg-cream-200 rounded-full w-1/4 mb-3" />
                <div className="h-3 bg-cream-200 rounded-full w-1/2" />
              </div>
            ))}
          </div>
        )}

        {!dataLoading && dataError && (
          <div className="flex items-start gap-3 bg-rose-50 border border-rose-200 rounded-2xl p-5">
            <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-rose-800">Erro ao carregar dados</p>
              <p className="text-sm text-rose-600 mt-0.5">{dataError}</p>
              <button
                onClick={retry}
                className="mt-3 text-sm font-medium text-rose-700 underline underline-offset-2"
              >
                Tentar novamente
              </button>
            </div>
          </div>
        )}

        {!dataLoading && !dataError && turmas.length === 0 && (
          <div className="text-center py-20 text-slate-400">
            <BookOpen className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="font-display font-semibold">Sem turma activa</p>
            <p className="text-sm mt-1">Não foi encontrada nenhuma turma activa para este catequista.</p>
          </div>
        )}

        {/* Turmas */}
        {!dataLoading && !dataError && turmas.map((turma, turmaIdx) => (
          <div key={turma.name} className={turmaIdx > 0 ? 'mt-10' : ''}>
            {turmas.length > 1 && (
              <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 px-0.5">
                Turma {turmaIdx + 1}
              </p>
            )}
            <TurmaHeader turma={turma} fieldConfig={fieldConfig} />
            <div className="mt-5">
              <h3 className="font-display font-bold text-navy-900 text-base mb-3 px-0.5">
                Catecúmenos
              </h3>
              <CatecumenosTable
                catecumenos={turma.catecumenos}
                fieldConfig={fieldConfig}
                onSelect={cat => openPanel(cat, turma, turmaIdx)}
              />
            </div>
          </div>
        ))}
      </main>

      {/* Birthday panel */}
      <BirthdayPanel
        open={birthdayPanelOpen}
        onClose={() => setBirthdayPanelOpen(false)}
        turmas={turmas}
      />

      {/* Side panel */}
      <SidePanel
        open={panelOpen}
        cat={panelCat}
        turma={panelTurma}
        fieldConfig={fieldConfig}
        sectionConfig={sectionConfig}
        allCatecumenos={panelTurma?.catecumenos ?? []}
        catIndex={Math.max(panelCatIndex, 0)}
        onNavigate={cat => setPanel(p => p ? { ...p, catName: cat.name } : null)}
        onClose={closePanel}
        onSaved={handleSaved}
      />

      {/* Save confirmation — above the side panel (z-[70]) and the mobile tab bar */}
      <div
        role="status"
        aria-live="polite"
        className={`fixed left-1/2 -translate-x-1/2 top-4 z-[80] flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold shadow-lg transition-all duration-300 ${
          toast ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2 pointer-events-none'
        }`}
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
        {toast || 'Alterações guardadas'}
      </div>

      <footer className="border-t border-cream-200 mt-16 py-8 text-center">
        <p className="text-xs text-slate-400">
          © {new Date().getFullYear()} {process.env.NEXT_PUBLIC_PARISH_NAME || 'PNSA'} — Portal do Catequista
        </p>
      </footer>
    </>
  );
}
