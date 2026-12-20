// Pesquisas: minúsculas e sem acentos, para "Gloria" encontrar "Glória".
export const norm = (s: unknown): string =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Algum dos valores contém o texto pesquisado (ignora maiúsculas e acentos)?
export const contem = (valores: unknown[], q: string): boolean => {
  const n = norm(q);
  return !n || valores.some((v) => norm(v).includes(n));
};
