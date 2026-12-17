"""
Página Pauta: o resultado (Transita / Permanece / Desistente) que cada catequista já marcou
na sua turma, para preparar o Apuramento de Turmas.

- Esperados: linhas activas da turma (não "Inativo") de catecúmenos que não saíram
  (Inactivo/Transferido) nem terminaram (Crismado) — a não ser que já tenham resultado.
- Ficam fora as turmas da fase do Crisma (última fase: não há apuramento).
- "Apurada": a turma já entrou num Apuramento de Turmas submetido.
"""

import frappe

from portal.catequese.utils import ano_actual

FORA = ("Inactivo", "Inativo", "Transferido", "Crismado")
RESULTADOS = ("Transita", "Permanece", "Desistente")


@frappe.whitelist()
def get_dados(ano=None):
    frappe.has_permission("Turma", "read", throw=True)
    return dados(ano)


@frappe.whitelist()
def exportar_xlsx(linhas, nome="pauta"):
    """Devolve as linhas que a página mostra (a 1ª é o cabeçalho) como ficheiro Excel (.xlsx)."""
    import json
    import re

    from frappe.utils.xlsxutils import make_xlsx

    frappe.has_permission("Turma", "read", throw=True)
    dados = json.loads(linhas) if isinstance(linhas, str) else linhas
    nome = re.sub(r"[^\w\-]+", "-", str(nome or "pauta")).strip("-") or "pauta"
    xlsx = make_xlsx(dados, "Pauta")
    frappe.response["filename"] = f"{nome}.xlsx"
    frappe.response["filecontent"] = xlsx.getvalue()
    frappe.response["type"] = "binary"


TIMBRE = "PNSA Assuncao Only"


@frappe.whitelist()
def get_timbre():
    """O HTML do papel timbrado das folhas impressas: o "PNSA Assuncao Only" ou, se não existir, o timbre padrão."""
    frappe.has_permission("Turma", "read", throw=True)
    nome = frappe.db.get_value("Letter Head", TIMBRE) or frappe.db.get_value("Letter Head", {"is_default": 1})
    if not nome:
        return None
    content = frappe.db.get_value("Letter Head", nome, "content") or ""
    # O timbre pode ter Jinja ({% set primary = ... %}), como nos formatos de impressão
    try:
        return frappe.render_template(content, {"doc": frappe._dict(), "letter_head": nome})
    except Exception:
        return content


def dados(ano=None):
    """Os dados da página, sem verificar permissões (usado também pela pauta pública do portal)."""
    ano = ano or ano_actual()

    fases_crisma = frappe.get_all("Fase", filters={"fase_de_sacramento": 1, "sacramento": "Crisma"}, pluck="name")
    turmas = frappe.get_all("Turma", filters={"ano_lectivo": ano, "fase": ["not in", fases_crisma or [""]]},
                            fields=["name", "fase", "catequista", "catequista_adj", "contacto", "contacto_adj", "status",
                                    "local", "dia", "hora"],
                            order_by="fase asc, name asc", limit_page_length=0)
    # Para a folha da vitrine: para onde vai quem transita (e quem permanece)
    seguinte = {f.name: f for f in frappe.get_all(
        "Fase", fields=["name", "fase_seguinte_transita", "fase_seguinte_permanece"], limit_page_length=0)}
    for t in turmas:
        f = seguinte.get(t.fase) or {}
        t.fase_transita = f.get("fase_seguinte_transita")
        t.fase_permanece = f.get("fase_seguinte_permanece") or t.fase
    linhas = frappe.db.sql("""
        SELECT tc.name AS linha, tc.parent AS turma, tc.catecumeno, tc.estado, tc.pre_avaliacao, tc.renovacao,
               tc.motivo_permanencia, tc.motivo_desistencia,
               tc.modified AS alterado_em, c.status, c.encarregado, c.contacto
        FROM `tabTurma Catecumenos` tc
        JOIN `tabTurma` t ON t.name = tc.parent AND t.ano_lectivo = %s
        LEFT JOIN `tabCatecumeno` c ON c.name = tc.catecumeno
        WHERE tc.parenttype = 'Turma' AND tc.parentfield = 'lista_catecumenos' AND tc.catecumeno IS NOT NULL
        ORDER BY tc.catecumeno
    """, ano, as_dict=True)
    apuradas = dict(frappe.db.sql("""
        SELECT apt.turma, ap.name FROM `tabApuramento Turmas Table` apt
        JOIN `tabApuramento de Turmas` ap ON ap.name = apt.parent
        WHERE ap.docstatus = 1 AND apt.incluir = 1 AND ap.ano_lectivo_actual = %s
    """, ano))
    ordem = dict(frappe.get_all("Fase", fields=["name", "ordem"], as_list=True))

    por_turma = {t.name: dict(t, apuramento=apuradas.get(t.name), esperados=0, avaliados=0,
                              Transita=0, Permanece=0, Desistente=0, ultima=None)
                 for t in turmas}
    avaliados, por_avaliar = [], []
    for l in linhas:
        t = por_turma.get(l.turma)
        if not t:
            continue
        resultado = l.pre_avaliacao if l.pre_avaliacao in RESULTADOS else ""
        if not resultado and (l.estado == "Inativo" or (l.status or "") in FORA):
            continue
        l.catequista = t["catequista"]
        l.fase = t["fase"]
        t["esperados"] += 1
        if resultado:
            t["avaliados"] += 1
            t[resultado] += 1
            if not t["ultima"] or l.alterado_em > t["ultima"]:
                t["ultima"] = l.alterado_em
            avaliados.append(l)
        else:
            por_avaliar.append(l)

    lista = [t for t in por_turma.values() if t["esperados"]]
    for t in lista:
        t["falta"] = t["esperados"] - t["avaliados"]
    lista.sort(key=lambda t: (ordem.get(t["fase"]) or 999, t["fase"] or "", t["name"]))

    soma = lambda k: sum(t[k] for t in lista)  # noqa: E731
    return {
        "ano": ano,
        "anos": frappe.get_all("Ano Lectivo", pluck="name", order_by="name desc"),
        "fases": list(dict.fromkeys(t["fase"] for t in lista if t["fase"])),
        "totais": {
            "esperados": soma("esperados"), "avaliados": soma("avaliados"),
            "transita": soma("Transita"), "permanece": soma("Permanece"), "desistente": soma("Desistente"),
            "turmas": len(lista), "turmas_completas": sum(1 for t in lista if not t["falta"]),
            "turmas_por_comecar": sum(1 for t in lista if not t["avaliados"]),
        },
        "turmas": lista,
        "avaliados": avaliados,
        "por_avaliar": por_avaliar,
    }
