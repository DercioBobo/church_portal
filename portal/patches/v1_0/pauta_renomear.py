"""
"Pré-avaliações" passou a chamar-se "Pauta":
- a página /app/pre-avaliacoes passou a /app/pauta: apaga o registo antigo;
- o Portal do Catequista guarda o rótulo de cada campo: o da pré-avaliação passa a "Pauta"
  (só se ainda tiver um dos nomes antigos; um rótulo escolhido pela coordenação fica).
"""

import frappe

ROTULOS_ANTIGOS = ("Pre Avaliacao", "Pré Avaliação", "Pré-avaliação", "Pré-Avaliação", "Pre-avaliacao", "Pré-avaliacao")


def execute():
    if frappe.db.exists("Page", "pre-avaliacoes"):
        frappe.delete_doc("Page", "pre-avaliacoes", force=True, ignore_permissions=True)

    if frappe.db.table_exists("Catequista Portal Field"):
        frappe.db.sql("""
            UPDATE `tabCatequista Portal Field` SET label = 'Pauta'
            WHERE fieldname = 'pre_avaliacao' AND label IN %s
        """, (ROTULOS_ANTIGOS,))
