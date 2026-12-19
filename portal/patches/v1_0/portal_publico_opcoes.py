import frappe

from portal.portal_publico import ATALHOS, CAMPOS_GERAIS, CAMPOS_PAUTA, INICIO, MENU


def execute():
    """Separador "Portal Público" nas Catequese Settings: os vistos novos ficam com o valor
    por omissão (o que já existia no portal continua visível; a Pauta começa escondida).
    Pode correr de novo: só preenche os vistos que nunca foram gravados."""
    meta = frappe.get_meta("Catequese Settings")
    campos = [c for c, _ in MENU + ATALHOS + INICIO] + [c for c in CAMPOS_PAUTA + CAMPOS_GERAIS
                                                      if meta.get_field(c).fieldtype == "Check"]
    gravados = set(frappe.db.sql_list(
        "SELECT field FROM `tabSingles` WHERE doctype = 'Catequese Settings' AND field IN %s", (campos,)))
    for campo in campos:
        if campo not in gravados:
            frappe.db.set_single_value("Catequese Settings", campo, meta.get_field(campo).default or "0")
    frappe.clear_document_cache("Catequese Settings", "Catequese Settings")
