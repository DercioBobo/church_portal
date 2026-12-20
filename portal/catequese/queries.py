"""
Pesquisas dos campos de ligação (Link) no desk.

- catecumenos_livres: para juntar catecúmenos a uma turma. Só aparecem os que não estão numa turma
  activa (Activo ou Pendente, sem turma ou com turma encerrada). Os que já têm turma mudam-se
  pela Troca de Turma, não escolhendo-os noutra turma.
"""

import frappe
from frappe.desk.reportview import get_match_cond


@frappe.whitelist()
@frappe.validate_and_sanitize_search_inputs
def catecumenos_livres(doctype, txt, searchfield, start, page_len, filters):
    filters = frappe.parse_json(filters) if isinstance(filters, str) else (filters or {})
    excluir = [n for n in (filters.get("excluir") or []) if n]

    cond_excluir = ""
    valores = {"txt": f"%{txt}%", "start": int(start or 0), "page_len": int(page_len or 20),
               "fase": filters.get("fase") or ""}
    if excluir:
        cond_excluir = "AND `tabCatecumeno`.name NOT IN %(excluir)s"
        valores["excluir"] = tuple(excluir)

    # Colunas: name, título (o Catecumeno mostra o nome_completo nas ligações), depois a descrição.
    # Os da fase da turma aparecem primeiro.
    return frappe.db.sql(f"""
        SELECT `tabCatecumeno`.name, `tabCatecumeno`.nome_completo,
               CONCAT_WS(' · ', NULLIF(`tabCatecumeno`.fase, ''), `tabCatecumeno`.status,
                         IF(IFNULL(`tabCatecumeno`.turma, '') = '', 'sem turma',
                            CONCAT('turma encerrada: ', `tabCatecumeno`.turma))) AS descricao
        FROM `tabCatecumeno`
        LEFT JOIN `tabTurma` t ON t.name = `tabCatecumeno`.turma
        WHERE `tabCatecumeno`.status IN ('Activo', 'Pendente')
          AND (IFNULL(`tabCatecumeno`.turma, '') = '' OR IFNULL(t.status, '') != 'Activo')
          AND (`tabCatecumeno`.name LIKE %(txt)s OR `tabCatecumeno`.nome_completo LIKE %(txt)s)
          {cond_excluir}
          {get_match_cond("Catecumeno")}
        ORDER BY (IFNULL(`tabCatecumeno`.fase, '') = %(fase)s) DESC, `tabCatecumeno`.name
        LIMIT %(start)s, %(page_len)s
    """, valores)


def turma_activa_de(catecumeno, excepto=None):
    """Turma activa em que o catecúmeno está (ou None), ignorando `excepto`."""
    turma = frappe.db.get_value("Catecumeno", catecumeno, "turma")
    if turma and turma != excepto and frappe.db.get_value("Turma", turma, "status") == "Activo":
        return turma
    return None


@frappe.whitelist()
def turma_ocupada(catecumeno, turma=None):
    """Para o formulário da Turma: em que turma activa (outra) já está este catecúmeno."""
    frappe.has_permission("Catecumeno", "read", throw=True)
    return turma_activa_de(catecumeno, excepto=turma)
