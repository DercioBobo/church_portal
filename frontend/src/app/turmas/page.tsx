'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { Turma } from '@/types/catequese';
import TurmaCard from '@/components/TurmaCard';
import FaseSelect from '@/components/FaseSelect';
import Loading, { CardSkeleton } from '@/components/Loading';

export default function TurmasPage() {
  const [turmas, setTurmas] = useState<Turma[]>([]);
  const [loading, setLoading] = useState(true);
  const [faseFilter, setFaseFilter] = useState('');

  useEffect(() => {
    api.getTurmas()
      .then(setTurmas)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const fases = Array.from(new Set(turmas.map((t) => t.fase).filter(Boolean))).sort();
  const filtered = !faseFilter ? turmas : turmas.filter((t) => t.fase === faseFilter);

  return (
    <div className="animate-fade-up">
      {/* Header + filtro por fase */}
      <div className="mb-5 sm:mb-7 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold text-navy-900">Turmas</h1>
          <p className="text-slate-500 text-sm mt-1">
            {loading ? 'Todas as turmas activas de catequese' : `${filtered.length} turma${filtered.length === 1 ? '' : 's'} activa${filtered.length === 1 ? '' : 's'}`}
          </p>
        </div>
        {!loading && fases.length > 1 && (
          <FaseSelect fases={fases} value={faseFilter} onChange={setFaseFilter} />
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[...Array(6)].map((_, i) => <CardSkeleton key={i} />)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-20">
          <p className="text-slate-400 font-display italic">Nenhuma turma encontrada.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((t) => (
            <TurmaCard key={t.name} turma={t} />
          ))}
        </div>
      )}
    </div>
  );
}
