'use client';

import { ChevronDown } from 'lucide-react';

// Filtro por fase: lista nativa (no telemóvel abre o seletor do sistema; não ocupa várias linhas como os chips)
export default function FaseSelect({ fases, value, onChange }: {
  fases: string[];
  value: string;              // '' = todas
  onChange: (fase: string) => void;
}) {
  return (
    <label className="relative flex items-center gap-2 text-sm text-slate-500 shrink-0">
      <span className="hidden sm:inline">Fase</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Filtrar por fase"
        className="appearance-none max-w-[55vw] sm:max-w-xs truncate pl-3 pr-8 py-2 rounded-xl border border-cream-300 bg-white text-sm font-medium text-navy-900 shadow-warm-xs focus:outline-none focus:border-navy-700"
      >
        <option value="">Todas as fases</option>
        {fases.map((f) => <option key={f} value={f}>{f}</option>)}
      </select>
      <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 pointer-events-none" />
    </label>
  );
}
