import frappe


def execute():
    """Inscrições antigas sem "Ano lectivo": o ano da data da inscrição (se esse Ano Lectivo existir).

    Um ano de cada vez, com o valor como parâmetro: um JOIN entre o ano calculado e
    `tabAno Lectivo`.name falha quando as colunas têm collations diferentes
    (utf8mb4_unicode_ci vs utf8mb4_general_ci)."""
    if not frappe.db.has_column("Inscricao", "ano_lectivo"):
        return
    for ano in frappe.get_all("Ano Lectivo", pluck="name"):
        if not str(ano).isdigit():
            continue
        frappe.db.sql("""
            UPDATE `tabInscricao`
            SET ano_lectivo = %(ano)s
            WHERE IFNULL(ano_lectivo, '') = ''
              AND YEAR(COALESCE(`data`, creation)) = %(n)s
        """, {"ano": ano, "n": int(ano)})
