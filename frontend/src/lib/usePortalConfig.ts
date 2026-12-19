'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { PortalConfig } from '@/types/catequese';

// O que o portal mostrava antes de haver configuração (enquanto a configuração carrega ou se falhar)
export const CONFIG_PADRAO: PortalConfig = {
  menu: ['/catecumenos', '/turmas', '/pesquisa', '/aniversarios'],
  atalhos: ['/turmas', '/pesquisa', '/aniversarios'],
  inicio: ['aniversarios', 'catecumenos'],
  pauta: false,
  aniversarios: true,
};

const CHAVE = 'portal-config';
let pedido: Promise<PortalConfig> | null = null;  // um só pedido por página (Nav + página inicial)

function guardada(): PortalConfig | null {
  try {
    const v = sessionStorage.getItem(CHAVE);
    return v ? (JSON.parse(v) as PortalConfig) : null;
  } catch {
    return null;
  }
}

/** Configuração do portal (Catequese Settings → Portal Público). Usa a cópia da sessão enquanto actualiza. */
export function usePortalConfig(): { config: PortalConfig; carregada: boolean } {
  const [config, setConfig] = useState<PortalConfig>(CONFIG_PADRAO);
  const [carregada, setCarregada] = useState(false);

  useEffect(() => {
    const anterior = guardada();
    if (anterior) { setConfig(anterior); setCarregada(true); }
    pedido = pedido || api.getConfig();
    pedido
      .then((c) => {
        if (!c) return;
        setConfig(c);
        try { sessionStorage.setItem(CHAVE, JSON.stringify(c)); } catch { /* sem sessionStorage */ }
      })
      .catch(() => { /* fica a anterior ou a padrão */ })
      .finally(() => setCarregada(true));
  }, []);

  return { config, carregada };
}
