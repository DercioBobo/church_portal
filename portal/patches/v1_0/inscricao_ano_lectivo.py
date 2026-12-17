import frappe


def execute():
    """Inscrições antigas sem "Ano lectivo": o ano da data da inscrição (se esse Ano Lectivo existir)."""
    if not frappe.db.has_column("Inscricao", "ano_lectivo"):
        return
    frappe.db.sql("""
        UPDATE `tabInscricao` i
        JOIN `tabAno Lectivo` a ON a.name = CAST(YEAR(COALESCE(i.data, i.creation)) AS CHAR)
        SET i.ano_lectivo = a.name
        WHERE IFNULL(i.ano_lectivo, '') = ''
    """)
