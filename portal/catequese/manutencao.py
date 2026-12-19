"""
Verificação de ligações a catecúmenos (restos de movimentos antigos).

Dois problemas que podem ter ficado de versões antigas (Server Scripts, renomeações):
1. Ligações partidas: linhas (ex.: na lista de uma turma) com um nome de catecúmeno que já não existe
   — ex.: a turma mostra "Derrcio Bobo" mas o catecúmeno chama-se agora "Dercio Bobo". Ao clicar,
   o Frappe limpa o campo, e o catequista não vê o catecúmeno.
2. Catecúmenos fora da lista da sua turma: o catecúmeno diz "turma X", mas a lista da turma X
   (activa) não o tem.

Ver o que há (não muda nada):
    bench --site <site> execute portal.catequese.manutencao.verificar
Corrigir o que é seguro:
    bench --site <site> execute portal.catequese.manutencao.corrigir --kwargs "{'aplicar': 1}"

Só se corrige uma ligação partida quando há um único catecúmeno com nome quase igual (de preferência
na mesma turma); as outras ficam na lista para ver à mão.
"""

import difflib
import unicodedata

import frappe
from frappe.utils import now

PARECIDO = 0.85   # semelhança mínima entre nomes (0–1) para sugerir
MARGEM = 0.05     # a melhor sugestão tem de ganhar à segunda por esta margem


def _norm(s):
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return " ".join(s.lower().split())


def _campos_catecumeno():
    """(doctype, campo, é_tabela) de todos os campos Link → Catecumeno (DocType e Custom Field)."""
    campos = [(d.parent, d.fieldname) for d in frappe.get_all(
        "DocField", filters={"fieldtype": "Link", "options": "Catecumeno"}, fields=["parent", "fieldname"])]
    campos += [(d.dt, d.fieldname) for d in frappe.get_all(
        "Custom Field", filters={"fieldtype": "Link", "options": "Catecumeno"}, fields=["dt", "fieldname"])]
    res = []
    for dt, campo in sorted(set(campos)):
        meta = frappe.db.get_value("DocType", dt, ["issingle", "istable"], as_dict=True)
        if not meta or meta.issingle or not frappe.db.table_exists(dt):
            continue
        res.append((dt, campo, bool(meta.istable)))
    return res


def _sugerir(valor, turma, todos, por_turma):
    """Nome de catecúmeno mais parecido com `valor`: primeiro entre os da mesma turma, depois todos."""
    alvo = _norm(valor)
    for grupo in ([n for n in por_turma.get(turma, [])] if turma else [], todos):
        if not grupo:
            continue
        notas = sorted(((difflib.SequenceMatcher(None, alvo, _norm(n)).ratio(), n) for n in grupo), reverse=True)
        melhor = notas[0]
        segunda = notas[1][0] if len(notas) > 1 else 0
        if melhor[0] >= PARECIDO and melhor[0] - segunda >= MARGEM:
            return melhor[1], round(melhor[0], 2)
    return None, None


def ligacoes_partidas():
    todos_rows = frappe.get_all("Catecumeno", fields=["name", "turma"], limit_page_length=0)
    todos = [c.name for c in todos_rows]
    por_turma = {}
    for c in todos_rows:
        if c.turma:
            por_turma.setdefault(c.turma, []).append(c.name)

    res = []
    for dt, campo, tabela in _campos_catecumeno():
        extra = ", x.parent, x.parenttype, x.parentfield" if tabela else ""
        linhas = frappe.db.sql(f"""
            SELECT x.name, x.`{campo}` AS valor{extra}
            FROM `tab{dt}` x
            LEFT JOIN `tabCatecumeno` c ON c.name = x.`{campo}`
            WHERE IFNULL(x.`{campo}`, '') != '' AND c.name IS NULL
        """, as_dict=True)
        for l in linhas:
            turma = l.get("parent") if l.get("parenttype") == "Turma" else None
            sugestao, nota = _sugerir(l.valor, turma, todos, por_turma)
            res.append(frappe._dict({
                "doctype": dt, "campo": campo, "linha": l.name,
                "documento": l.get("parent") or l.name, "tipo_documento": l.get("parenttype") or dt,
                "parentfield": l.get("parentfield"),
                "nome_antigo": l.valor, "sugestao": sugestao, "semelhanca": nota,
            }))
    return res


def fora_da_lista():
    """Catecúmenos (Activo/Pendente) cuja turma activa não os tem na lista."""
    return frappe.db.sql("""
        SELECT c.name AS catecumeno, c.turma
        FROM `tabCatecumeno` c
        JOIN `tabTurma` t ON t.name = c.turma AND t.status = 'Activo'
        WHERE c.status IN ('Activo', 'Pendente')
          AND NOT EXISTS (
              SELECT 1 FROM `tabTurma Catecumenos` tc
              WHERE tc.parent = c.turma AND tc.parenttype = 'Turma'
                AND tc.parentfield = 'lista_catecumenos' AND tc.catecumeno = c.name)
        ORDER BY c.turma, c.name
    """, as_dict=True)


def verificar():
    """Lista os problemas (não muda nada)."""
    partidas = ligacoes_partidas()
    fora = fora_da_lista()
    print(f"\n=== Ligações partidas: {len(partidas)} ===")
    for p in partidas:
        sug = f"→ {p.sugestao} ({p.semelhanca})" if p.sugestao else "→ sem sugestão segura (ver à mão)"
        print(f"  {p.tipo_documento} {p.documento} [{p.doctype}.{p.campo}]: '{p.nome_antigo}' {sug}")
    print(f"\n=== Catecúmenos fora da lista da sua turma: {len(fora)} ===")
    for f in fora:
        print(f"  {f.catecumeno}  (turma {f.turma})")
    print()
    return {"ligacoes_partidas": len(partidas), "fora_da_lista": len(fora)}


def corrigir(aplicar=0):
    """Corrige o que é seguro. Sem aplicar=1 só mostra o que faria."""
    aplicar = int(aplicar or 0)
    turmas_tocadas = set()
    resolvidos = set()   # (turma, catecumeno) que a reparação da ligação já põe na lista
    feitas, por_ver = [], []

    for p in ligacoes_partidas():
        if p.sugestao and p.tipo_documento == "Turma":
            resolvidos.add((p.documento, p.sugestao))
        if not p.sugestao:
            por_ver.append(p)
            continue
        duplicado = p.parentfield and frappe.db.exists(p.doctype, {
            "parent": p.documento, "parentfield": p.parentfield, p.campo: p.sugestao})
        if duplicado:
            # o nome certo já está nessa lista (ex.: acrescentado à mão): a linha antiga sai
            feitas.append(f"{p.tipo_documento} {p.documento}: remover linha '{p.nome_antigo}' "
                          f"('{p.sugestao}' já lá está)")
            if aplicar:
                frappe.db.delete(p.doctype, {"name": p.linha})
        else:
            feitas.append(f"{p.tipo_documento} {p.documento}: '{p.nome_antigo}' → '{p.sugestao}'")
            if aplicar:
                frappe.db.set_value(p.doctype, p.linha, p.campo, p.sugestao, update_modified=False)
        if p.tipo_documento == "Turma":
            turmas_tocadas.add(p.documento)

    if aplicar:
        for t in turmas_tocadas:
            # quem tiver a turma aberta recebe aviso de que mudou
            frappe.db.set_value("Turma", t, "modified", now(), update_modified=False)
        frappe.db.commit()

    # Depois de reparar as ligações, quem ainda falta na lista da sua turma entra nela
    if aplicar:
        from portal.catequese.turma import adicionar_a_turma
        fora = fora_da_lista()
        por_turma = {}
        for f in fora:
            por_turma.setdefault(f.turma, []).append(frappe.get_doc("Catecumeno", f.catecumeno))
        for turma, docs in por_turma.items():
            try:
                adicionar_a_turma(turma, docs)
                feitas.extend(f"Turma {turma}: acrescentado '{d.name}'" for d in docs)
            except Exception as e:
                frappe.db.rollback()
                por_ver.extend(frappe._dict(tipo_documento="Turma", documento=turma, doctype="Turma Catecumenos",
                                            campo="catecumeno", nome_antigo=f"{d.name} (não entrou: {e})")
                               for d in docs)
            else:
                frappe.db.commit()
    else:
        feitas.extend(f"Turma {f.turma}: acrescentar '{f.catecumeno}'" for f in fora_da_lista()
                      if (f.turma, f.catecumeno) not in resolvidos)

    print(f"\n=== {'Feito' if aplicar else 'Faria (corra com aplicar=1 para aplicar)'}: {len(feitas)} ===")
    for f in feitas:
        print("  " + f)
    print(f"\n=== Para ver à mão (sem sugestão segura): {len(por_ver)} ===")
    for p in por_ver:
        print(f"  {p.tipo_documento} {p.documento} [{p.doctype}.{p.campo}]: '{p.nome_antigo}'")
    print()
    return {"corrigidas": len(feitas), "por_ver": len(por_ver), "aplicado": bool(aplicar)}
